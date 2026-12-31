// Costruttore SF2HDPAK sintetico per test/bench Fase 3: nessuna texture
// vera, pixel generati deterministicamente. Codec raw/LZ4/QOI/DELTA.
import { crc32, qoiEncode } from '../web/pak.js';

export function pattern(w, h, seed = 1) {
  const a = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    a[i] = (x * 3 + seed * 17) & 255;              // B
    a[i + 1] = (y * 5 + seed * 31) & 255;          // G
    a[i + 2] = ((x ^ y) + seed * 7) & 255;         // R
    a[i + 3] = (x + y) % 11 === 0 ? 0 : 255;       // A con buchi
  }
  return a;
}
// LZ4 blocco, sole literal (valido, non compresso): basta a verificare il
// decoder; la compressione vera la fa il pacchetto originale.
export function lz4Literal(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const n = Math.min(src.length - i, 0xfffff);
    if (n < 15) out.push(n << 4);
    else { out.push(0xf0); let r = n - 15;
      while (r >= 255) { out.push(255); r -= 255; } out.push(r); }
    for (let k = 0; k < n; k++) out.push(src[i + k]);
    i += n;
  }
  return new Uint8Array(out);
}

// entries: [{name,w,h,codec,argb,base?,baseArgb?}] codec 0 raw 1 lz4 2 qoi;
// con base = DELTA (flags 2, stored = differenza mod 256, codec raw).
export function buildPak(entries) {
  const prepared = entries.map(e => {
    let stored, flags = 0;
    if (e.base) {
      flags = 2;
      stored = e.argb.map((v, i) => (v - e.baseArgb[i]) & 255);
    } else if (e.codec === 1) stored = lz4Literal(e.argb);
    else if (e.codec === 2) stored = qoiEncode(e.argb, e.w, e.h);
    else stored = e.argb.slice();
    return { ...e, stored, flags, crc: crc32(e.argb) };
  });
  const enc = new TextEncoder();
  const names = []; let namesLen = 0;
  const nameRef = s => { const b = enc.encode(s);
    const ref = { off: namesLen, len: b.length }; names.push(b); namesLen += b.length;
    return ref; };
  for (const e of prepared) { e.nameRef = nameRef(e.name);
    e.baseRef = e.base ? nameRef(e.base) : { off: 0, len: 0 }; }
  const io = 64, is = prepared.length * 48, no = io + is, ns = namesLen;
  const dataOff = no + ns;
  let dataLen = 0;
  for (const e of prepared) { e.off = dataLen; dataLen += e.stored.length; }
  const out = new Uint8Array(dataOff + dataLen);
  const dv = new DataView(out.buffer);
  out.set(enc.encode('SF2HDPAK'), 0);
  dv.setUint16(8, 1, true); dv.setUint16(10, 64, true);
  dv.setUint32(16, prepared.length, true);
  dv.setUint32(20, io, true); dv.setUint32(24, is, true);
  dv.setUint32(28, no, true); dv.setUint32(32, ns, true);
  dv.setBigUint64(36, BigInt(dataOff), true);
  dv.setBigUint64(44, BigInt(out.length), true);
  prepared.forEach((e, i) => {
    const a = io + i * 48;
    dv.setUint32(a, e.nameRef.off, true);
    dv.setUint16(a + 4, e.nameRef.len, true);
    dv.setUint16(a + 6, e.base ? 0 : e.codec, true);
    dv.setUint16(a + 8, e.w, true); dv.setUint16(a + 10, e.h, true);
    dv.setUint32(a + 12, e.flags, true);
    dv.setUint32(a + 16, e.baseRef.off, true);
    dv.setUint16(a + 20, e.baseRef.len, true);
    dv.setBigUint64(a + 24, BigInt(e.off), true);
    dv.setUint32(a + 32, e.stored.length, true);
    dv.setUint32(a + 36, e.w * e.h * 4, true);
    dv.setUint32(a + 40, e.crc, true);
    out.set(e.stored, dataOff + e.off);
  });
  let o = no;
  for (const b of names) { out.set(b, o); o += b.length; }
  dv.setUint32(52, crc32(out.subarray(io, io + is)), true);
  return out;
}
