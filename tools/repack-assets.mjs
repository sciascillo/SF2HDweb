#!/usr/bin/env node
// SF2HDweb Fase 3 — pipeline di ricompilazione asset LOCALE.
// Legge pak dell'utente, deduplica le texture identiche (SHA-256 dei
// pixel), genera mipmaps, ricodifica QOI lossless e scrive un contenitore
// .s2rp con catalogo binario compatto (S2JB). L'output contiene asset
// dell'utente: resta locale, mai versionato (vedi .gitignore).
//
// KTX2/Basis: in questo ambiente non ci sono toktx/basisu; il contenitore
// dichiara codec 'qoi-rgba8' e lascia il campo gpuFormat per un futuro
// passaggio BC7/ETC1S senza cambiare il catalogo. Vedi docs/FASE3.md.
//
// Uso: node tools/repack-assets.mjs <out.s2rp> <pak.sf2hdpak> [altri pak...]
//      node tools/repack-assets.mjs --json <out.s2jb> <file.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { PakArchive, qoiEncode } from '../web/pak.js';
import { encodeJsonBin, decodeJsonBin } from '../web/jsonbin.js';

export const sha256 = u8 => createHash('sha256').update(u8).digest('hex');

// Mipmap box 2x2 con media premoltiplicata (niente aloni dai pixel
// trasparenti). Ritorna [{w,h,argb}] dal livello 1 fino a 1x1 o maxLevels.
export function mipChain(argb, w, h, maxLevels = 6) {
  const levels = [];
  let cw = w, ch = h, cur = argb;
  while ((cw > 1 || ch > 1) && levels.length < maxLevels) {
    const nw = Math.max(1, cw >> 1), nh = Math.max(1, ch >> 1);
    const out = new Uint8Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let b = 0, g = 0, r = 0, a = 0, n = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const sx = Math.min(cw - 1, x * 2 + dx), sy = Math.min(ch - 1, y * 2 + dy);
        const i = (sy * cw + sx) * 4, alpha = cur[i + 3];
        b += cur[i] * alpha; g += cur[i + 1] * alpha; r += cur[i + 2] * alpha;
        a += alpha; n++;
      }
      const o = (y * nw + x) * 4;
      out[o + 3] = Math.round(a / n);
      if (a > 0) { out[o] = Math.round(b / a); out[o + 1] = Math.round(g / a);
                   out[o + 2] = Math.round(r / a); }
    }
    levels.push({ w: nw, h: nh, argb: out });
    cw = nw; ch = nh; cur = out;
  }
  return levels;
}

// Shelf packing per texture piccole (atlante): ritorna piazzamenti e
// occupazione. Deterministico: ordina per altezza decrescente.
export function shelfPack(rects, atlasW = 2048, atlasH = 2048, pad = 2) {
  const sorted = [...rects].sort((a, b) => b.h - a.h || b.w - a.w);
  const placed = [], unplaced = [];
  let x = 0, y = 0, shelfH = 0, used = 0;
  for (const r of sorted) {
    if (r.w + pad > atlasW || r.h + pad > atlasH) { unplaced.push(r); continue; }
    if (x + r.w + pad > atlasW) { x = 0; y += shelfH + pad; shelfH = 0; }
    if (y + r.h + pad > atlasH) { unplaced.push(r); continue; }
    placed.push({ ...r, x, y });
    x += r.w + pad; shelfH = Math.max(shelfH, r.h); used += r.w * r.h;
  }
  return { placed, unplaced, occupancy: used / (atlasW * atlasH) };
}

// Decodifica tutti i pak, deduplica, costruisce catalogo + blob QOI.
// DELTA: la base deve stare nello stesso pak (come nel formato originale).
export async function repack(pakPaths, { mips = true } = {}) {
  const entries = [], canonical = new Map(), blobs = [];
  let blobBytes = 0, rawBytes = 0, storedBytes = 0, delta = 0;
  for (const path of pakPaths) {
    const pak = new PakArchive(new Uint8Array(readFileSync(path)));
    const pakName = path.split('/').pop();
    for (const e of pak.entries) {
      let tex;
      if (e.flags & 2) {
        const base = await pak.decode(e.base);
        tex = await pak.decode(e, base.argb); delta++;
      } else tex = await pak.decode(e);
      rawBytes += tex.argb.length; storedBytes += e.stored;
      const hash = sha256(tex.argb);
      let canon = canonical.get(hash);
      if (canon === undefined) {
        canon = entries.length;
        const levels = [{ w: tex.w, h: tex.h, argb: tex.argb },
                        ...(mips ? mipChain(tex.argb, tex.w, tex.h) : [])];
        const levelMeta = levels.map(l => {
          const qoi = qoiEncode(l.argb, l.w, l.h);
          const meta = { w: l.w, h: l.h, off: blobBytes, len: qoi.length };
          blobs.push(qoi); blobBytes += qoi.length;
          return meta;
        });
        canonical.set(hash, canon);
        entries.push({ name: e.name, pak: pakName, w: tex.w, h: tex.h,
          codec: e.codec, flags: e.flags, crc: e.crc, sha256: hash,
          canonical: canon, levels: levelMeta });
      } else {
        entries.push({ name: e.name, pak: pakName, w: tex.w, h: tex.h,
          codec: e.codec, flags: e.flags, crc: e.crc, sha256: hash,
          canonical: canon, levels: [] });
      }
    }
  }
  const small = entries.filter((e, i) => e.canonical === i
    && e.w <= 256 && e.h <= 256).map(e => ({ name: e.name, w: e.w, h: e.h }));
  const atlas = shelfPack(small);
  const catalog = { format: 'sf2hdweb-repack', version: 1, codec: 'qoi-rgba8',
    gpuFormat: null, // futuro: 'bc7' | 'etc1s' via KTX2/Basis
    entries, atlas: { w: 2048, h: 2048, placed: atlas.placed,
                      unplaced: atlas.unplaced.length,
                      occupancy: atlas.occupancy } };
  const catalogBin = encodeJsonBin(catalog);
  const head = new Uint8Array(16);
  head.set([0x53, 0x32, 0x52, 0x50], 0); // S2RP
  const dv = new DataView(head.buffer);
  dv.setUint32(4, 1, true); dv.setUint32(8, catalogBin.length, true);
  dv.setUint32(12, blobBytes, true);
  const out = new Uint8Array(16 + catalogBin.length + blobBytes);
  out.set(head, 0); out.set(catalogBin, 16);
  let o = 16 + catalogBin.length;
  for (const b of blobs) { out.set(b, o); o += b.length; }
  const stats = { textures: entries.length, unique: canonical.size,
    duplicates: entries.length - canonical.size, delta,
    rawBytes, storedBytes, blobBytes, catalogBytes: catalogBin.length,
    totalBytes: out.length, atlasOccupancy: atlas.occupancy,
    atlasPlaced: atlas.placed.length };
  return { out, catalog, stats };
}

export function readRepack(u8) {
  if (String.fromCharCode(...u8.slice(0, 4)) !== 'S2RP')
    throw new Error('repack: magic');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const catLen = dv.getUint32(8, true);
  const catalog = decodeJsonBin(u8.subarray(16, 16 + catLen));
  return { catalog, blobBase: 16 + catLen };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [a, b, ...rest] = process.argv.slice(2);
  if (a === '--json') {
    const json = readFileSync(b.replace(/\.s2jb$/, '.json'), 'utf8');
    const bin = encodeJsonBin(JSON.parse(json));
    writeFileSync(b, bin);
    console.log(JSON.stringify({ jsonBytes: json.length, binBytes: bin.length,
      ratio: +(bin.length / json.length).toFixed(3) }));
  } else if (a && b) {
    const { out, stats } = await repack([b, ...rest]);
    writeFileSync(a, out);
    console.log(JSON.stringify(stats, null, 1));
  } else {
    console.error('uso: repack-assets.mjs <out.s2rp> <pak...> | --json <out.s2jb>');
    process.exit(2);
  }
}
