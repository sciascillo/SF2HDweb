// SF2HDweb Fase 4 — decoder DDS DXT1/DXT5 puro, per gli asset importati
// localmente dall'utente (seleccion/colmena.dds, globo/*.dds). Nessun asset
// nel repo: qui c'e' solo il formato. Testato con DDS sintetici.
const rgb565 = v => [((v >> 11) & 31) * 255 / 31 | 0, ((v >> 5) & 63) * 255 / 63 | 0, (v & 31) * 255 / 31 | 0];
function colorBlock(dv, o, out, w, h, bx, by, alphas, dxt1) {
  const c0 = dv.getUint16(o, true), c1 = dv.getUint16(o + 2, true), bits = dv.getUint32(o + 4, true);
  const a = rgb565(c0), b = rgb565(c1); let pal;
  if (c0 > c1 || !dxt1) pal = [a, b, a.map((v,i)=>(2*v+b[i])/3|0), a.map((v,i)=>(v+2*b[i])/3|0)];
  else pal = [a, b, a.map((v,i)=>(v+b[i])/2|0), [0,0,0]];
  for (let i = 0; i < 16; i++) {
    const x = bx + (i & 3), y = by + (i >> 2); if (x >= w || y >= h) continue;
    const idx = (bits >> (2 * i)) & 3, p = (y * w + x) * 4, c = pal[idx];
    out[p] = c[0]; out[p+1] = c[1]; out[p+2] = c[2];
    out[p+3] = alphas ? alphas[i] : (dxt1 && c0 <= c1 && idx === 3 ? 0 : 255);
  }
}
export function decodeDDS(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length < 128 || String.fromCharCode(...u8.slice(0,4)) !== 'DDS ')
    throw new Error('non DDS');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const h = dv.getUint32(12, true), w = dv.getUint32(16, true);
  const fourcc = String.fromCharCode(...u8.slice(84, 88));
  if (!w || !h || w > 8192 || h > 8192) throw new Error('DDS dimensioni ' + w + 'x' + h);
  const out = new Uint8ClampedArray(w * h * 4);
  if (fourcc === 'DXT1' || fourcc === 'DXT5') {
    const block = fourcc === 'DXT1' ? 8 : 16; let o = 128;
    for (let by = 0; by < h; by += 4) for (let bx = 0; bx < w; bx += 4, o += block) {
      if (o + block > u8.length) throw new Error('DDS troncato');
      let alphas = null;
      if (fourcc === 'DXT5') {
        const a0 = u8[o], a1 = u8[o+1];
        const pal = [a0, a1];
        if (a0 > a1) for (let i = 1; i <= 6; i++) pal.push(((7-i)*a0 + i*a1) / 7 | 0);
        else { for (let i = 1; i <= 4; i++) pal.push(((5-i)*a0 + i*a1) / 5 | 0); pal.push(0, 255); }
        let bits = 0n; for (let i = 0; i < 6; i++) bits |= BigInt(u8[o+2+i]) << BigInt(8*i);
        alphas = Array.from({length:16}, (_,i) => pal[Number((bits >> BigInt(3*i)) & 7n)]);
      }
      colorBlock(dv, o + (fourcc === 'DXT5' ? 8 : 0), out, w, h, bx, by, alphas, fourcc === 'DXT1');
    }
    return { w, h, rgba: out, format: fourcc };
  }
  // RGBA/BGRA non compresso (maschere pixel format)
  const bpp = dv.getUint32(88, true);
  if (bpp !== 32) throw new Error('DDS formato non supportato: ' + fourcc + '/' + bpp);
  const rm = dv.getUint32(92, true);
  for (let i = 0; i < w * h; i++) {
    const s = 128 + i * 4; if (s + 4 > u8.length) throw new Error('DDS troncato');
    const bgra = rm === 0x00ff0000;
    out[i*4] = u8[s + (bgra ? 2 : 0)]; out[i*4+1] = u8[s+1];
    out[i*4+2] = u8[s + (bgra ? 0 : 2)]; out[i*4+3] = u8[s+3];
  }
  return { w, h, rgba: out, format: 'RGBA32' };
}
