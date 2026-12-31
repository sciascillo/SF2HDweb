// SF2HDweb Fase 2 — lettore SF2HDPAK v1 in JS (formato: sf2pak.h del core).
// Pak importati dall'utente in locale: indice letto subito, texture
// decodificate selettivamente su richiesta (raw/LZ4 blocco/QOI, DELTA su
// base, CRC32 verificato). Nessun upload, nessun asset nel repo.
export function crc32(u8) {
  let table = crc32.t;
  if (!table) { table = crc32.t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) { let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      table[i] = c >>> 0; } }
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = table[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function lz4Decode(src, dn) {
  const dst = new Uint8Array(dn); let ip = 0, op = 0;
  while (ip < src.length) {
    const tok = src[ip++]; let lit = tok >> 4;
    if (lit === 15) { let s; do { if (ip >= src.length) throw new Error('lz4 troncato'); s = src[ip++]; lit += s; } while (s === 255); }
    if (ip + lit > src.length || op + lit > dn) throw new Error('lz4 fuori range');
    dst.set(src.subarray(ip, ip + lit), op); ip += lit; op += lit;
    if (ip >= src.length) break;
    if (ip + 2 > src.length) throw new Error('lz4 troncato');
    const off = src[ip] | (src[ip + 1] << 8); ip += 2;
    if (!off || off > op) throw new Error('lz4 offset invalido');
    let ml = tok & 15;
    if (ml === 15) { let s; do { if (ip >= src.length) throw new Error('lz4 troncato'); s = src[ip++]; ml += s; } while (s === 255); }
    ml += 4; if (op + ml > dn) throw new Error('lz4 fuori range');
    for (let k = 0; k < ml; k++) { dst[op] = dst[op - off]; op++; }
  }
  if (op !== dn) throw new Error('lz4 dimensione errata');
  return dst;
}
export function qoiDecode(d, w, h) { // -> byte BGRA (uint32 ARGB little-endian)
  if (d.length < 22 || String.fromCharCode(...d.slice(0, 4)) !== 'qoif') throw new Error('qoi magic');
  const qw = (d[4] << 24) | (d[5] << 16) | (d[6] << 8) | d[7];
  const qh = (d[8] << 24) | (d[9] << 16) | (d[10] << 8) | d[11];
  if (qw !== w || qh !== h) throw new Error('qoi dimensioni');
  const out = new Uint8Array(w * h * 4), idx = new Uint32Array(64);
  let r = 0, g = 0, b = 0, a = 255, p = 14; const end = d.length - 8; let run = 0;
  for (let i = 0; i < w * h; i++) {
    if (run) run--;
    else {
      if (p >= end) throw new Error('qoi troncato');
      const b1 = d[p++];
      if (b1 === 0xfe) { r = d[p]; g = d[p + 1]; b = d[p + 2]; p += 3; }
      else if (b1 === 0xff) { r = d[p]; g = d[p + 1]; b = d[p + 2]; a = d[p + 3]; p += 4; }
      else switch (b1 >> 6) {
        case 0: { const c = idx[b1]; a = c >>> 24; r = (c >> 16) & 255; g = (c >> 8) & 255; b = c & 255; break; }
        case 1: r = (r + ((b1 >> 4) & 3) - 2) & 255; g = (g + ((b1 >> 2) & 3) - 2) & 255; b = (b + (b1 & 3) - 2) & 255; break;
        case 2: { const b2 = d[p++], vg = (b1 & 0x3f) - 32;
          r = (r + vg - 8 + ((b2 >> 4) & 15)) & 255; g = (g + vg) & 255; b = (b + vg - 8 + (b2 & 15)) & 255; break; }
        default: run = b1 & 0x3f;
      }
      idx[(r * 3 + g * 5 + b * 7 + a * 11) & 63] = ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
    }
    out[i * 4] = b; out[i * 4 + 1] = g; out[i * 4 + 2] = r; out[i * 4 + 3] = a;
  }
  return out;
}

export class PakArchive {
  // bytes: Uint8Array intero oppure {head, fileSize, readRange(off,len)}
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : null;
    this.readRange = this.bytes ? null : bytes.readRange;
    const head = this.bytes || bytes.head;
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const u32 = o => dv.getUint32(o, true), u16 = o => dv.getUint16(o, true);
    if (String.fromCharCode(...head.slice(0, 8)) !== 'SF2HDPAK') throw new Error('non SF2HDPAK');
    if (u16(8) !== 1 || u16(10) !== 64) throw new Error('versione pak non supportata');
    const count = u32(16), io = u32(20), is = u32(24), no = u32(28), ns = u32(32);
    this.dataOff = Number(dv.getBigUint64(36, true));
    this.fileSize = Number(dv.getBigUint64(44, true));
    if (is !== count * 48 || io + is > head.length || no + ns > head.length)
      throw new Error('indice pak fuori dal buffer: serve head piu grande');
    if (crc32(head.subarray(io, io + is)) !== u32(52)) throw new Error('indice pak corrotto (CRC)');
    const dec = new TextDecoder(); this.entries = []; this.byName = new Map();
    for (let i = 0; i < count; i++) { const a = io + i * 48;
      const nameOff = u32(a), nameLen = u16(a + 4), baseOff = u32(a + 16), baseLen = u16(a + 20);
      const e = { name: dec.decode(head.subarray(no + nameOff, no + nameOff + nameLen)),
        base: baseLen ? dec.decode(head.subarray(no + baseOff, no + baseOff + baseLen)) : '',
        codec: u16(a + 6), w: u16(a + 8), h: u16(a + 10), flags: u32(a + 12),
        off: Number(dv.getBigUint64(a + 24, true)), stored: u32(a + 32), raw: u32(a + 36), crc: u32(a + 40) };
      if (!e.w || !e.h || e.raw !== e.w * e.h * 4 || this.dataOff + e.off + e.stored > this.fileSize)
        throw new Error('entry pak invalida: ' + e.name);
      this.entries.push(e); this.byName.set(e.name, e);
    }
  }
  async _block(e) {
    const at = this.dataOff + e.off;
    if (this.bytes) return this.bytes.subarray(at, at + e.stored);
    return this.readRange(at, e.stored); // range-read selettivo (File.slice/OPFS)
  }
  async decode(name, baseArgb = null) {
    const e = typeof name === 'string' ? this.byName.get(name) : name;
    if (!e) throw new Error('texture assente nel pak: ' + name);
    const src = await this._block(e);
    let argb;
    if (e.codec === 0) { if (e.stored !== e.raw) throw new Error('raw size'); argb = src.slice(); }
    else if (e.codec === 1) argb = lz4Decode(src, e.raw);
    else if (e.codec === 2) argb = qoiDecode(src, e.w, e.h);
    else throw new Error('codec pak ' + e.codec);
    if (e.flags & 2) { // DELTA palette alternativa: base + differenza mod 256
      if (!baseArgb || baseArgb.length !== argb.length) throw new Error('DELTA senza base: ' + e.name);
      for (let i = 0; i < argb.length; i++) argb[i] = (argb[i] + baseArgb[i]) & 255;
    }
    if (crc32(argb) !== e.crc) throw new Error('CRC texture errato: ' + e.name);
    return { w: e.w, h: e.h, argb, name: e.name };
  }
}
// Da File utente: legge solo head (indice+nomi), poi range per texture.
export async function pakFromFile(file) {
  const head64 = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const dv = new DataView(head64.buffer);
  const io = dv.getUint32(20, true), is = dv.getUint32(24, true);
  const no = dv.getUint32(28, true), ns = dv.getUint32(32, true);
  const headLen = Math.max(io + is, no + ns);
  const head = new Uint8Array(await file.slice(0, headLen).arrayBuffer());
  return new PakArchive({ head, fileSize: file.size,
    readRange: async (off, len) => new Uint8Array(await file.slice(off, off + len).arrayBuffer()) });
}

// Encoder QOI lossless (pipeline Fase 3): ingresso byte BGRA come il pak.
// Solo op RGB/RGBA/RUN/INDEX: semplice, deterministico, verificato dal
// roundtrip col decoder qui sopra.
export function qoiEncode(bgra, w, h) {
  if (bgra.length !== w * h * 4) throw new Error('qoiEncode: dimensione');
  const out = [0x71, 0x6f, 0x69, 0x66,
    (w >>> 24) & 255, (w >>> 16) & 255, (w >>> 8) & 255, w & 255,
    (h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255, 4, 0];
  const idx = new Uint32Array(64);
  let pr = 0, pg = 0, pb = 0, pa = 255, run = 0;
  const px = w * h;
  for (let i = 0; i < px; i++) {
    const b = bgra[i * 4], g = bgra[i * 4 + 1], r = bgra[i * 4 + 2], a = bgra[i * 4 + 3];
    if (r === pr && g === pg && b === pb && a === pa) {
      run++;
      if (run === 62 || i === px - 1) { out.push(0xc0 | (run - 1)); run = 0; }
      continue;
    }
    if (run) { out.push(0xc0 | (run - 1)); run = 0; }
    const packed = ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
    const slot = (r * 3 + g * 5 + b * 7 + a * 11) & 63;
    if (idx[slot] === packed) out.push(slot);
    else {
      idx[slot] = packed;
      if (a === pa) out.push(0xfe, r, g, b);
      else out.push(0xff, r, g, b, a);
    }
    pr = r; pg = g; pb = b; pa = a;
  }
  out.push(0, 0, 0, 0, 0, 0, 0, 1);
  return new Uint8Array(out);
}
