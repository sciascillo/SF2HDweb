// SF2HDweb Fase 3 — lettore ZIP minimale per l'import locale del
// pacchetto (store + deflate via DecompressionStream). Guardie: path
// traversal, entry cifrate, tetto dimensione decompressa e rapporto di
// compressione (decompression bomb), CRC32 verificato per entry.
import { crc32 } from './pak.js';
import { normalizePath } from './storage.js';

const EOCD = 0x06054b50, CEN = 0x02014b50, LOC = 0x04034b50;

export async function listZip(file, { maxTotal = 4 * 1024 ** 3,
                                       maxRatio = 200 } = {}) {
  const tailLen = Math.min(file.size, 65557);
  const tail = new Uint8Array(
    await file.slice(file.size - tailLen).arrayBuffer());
  const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--)
    if (dv.getUint32(i, true) === EOCD) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip: fine archivio non trovata');
  const count = dv.getUint16(eocd + 10, true);
  const cenOff = dv.getUint32(eocd + 16, true);
  const cenSize = dv.getUint32(eocd + 12, true);
  if (count === 0xffff || cenOff === 0xffffffff)
    throw new Error('zip64 non supportato in import');
  const cen = new Uint8Array(
    await file.slice(cenOff, cenOff + cenSize).arrayBuffer());
  const cd = new DataView(cen.buffer, cen.byteOffset, cen.byteLength);
  const dec = new TextDecoder();
  const entries = []; let total = 0, o = 0;
  for (let i = 0; i < count; i++) {
    if (cd.getUint32(o, true) !== CEN) throw new Error('zip: directory corrotta');
    const flags = cd.getUint16(o + 8, true);
    const method = cd.getUint16(o + 10, true);
    const crc = cd.getUint32(o + 16, true);
    const comp = cd.getUint32(o + 20, true);
    const raw = cd.getUint32(o + 24, true);
    const nameLen = cd.getUint16(o + 28, true);
    const extraLen = cd.getUint16(o + 30, true);
    const commentLen = cd.getUint16(o + 32, true);
    const localOff = cd.getUint32(o + 42, true);
    const name = dec.decode(cen.subarray(o + 46, o + 46 + nameLen));
    o += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (flags & 1) throw new Error('zip: entry cifrata ' + name);
    if (method !== 0 && method !== 8)
      throw new Error('zip: metodo ' + method + ' non supportato (' + name + ')');
    normalizePath(name); // lancia su ../
    total += raw;
    if (total > maxTotal) throw new Error('zip: decompresso oltre il tetto');
    if (raw > 1024 * 1024 && comp > 0 && raw / comp > maxRatio)
      throw new Error('zip: rapporto sospetto (bomb?) ' + name);
    entries.push({ name, method, crc, comp, raw, localOff });
  }
  return { entries, totalBytes: total };
}

export async function readZipEntry(file, e) {
  const head = new Uint8Array(
    await file.slice(e.localOff, e.localOff + 30).arrayBuffer());
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (dv.getUint32(0, true) !== LOC) throw new Error('zip: header locale ' + e.name);
  const dataOff = e.localOff + 30 + dv.getUint16(26, true) + dv.getUint16(28, true);
  const comp = file.slice(dataOff, dataOff + e.comp);
  let blob;
  if (e.method === 0) blob = comp;
  else {
    if (typeof DecompressionStream === 'undefined')
      throw new Error('DecompressionStream non disponibile in questo browser');
    blob = await new Response(
      comp.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  }
  if (blob.size !== e.raw) throw new Error('zip: dimensione errata ' + e.name);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (crc32(bytes) !== e.crc) throw new Error('zip: CRC errato ' + e.name);
  return new Blob([bytes]);
}
