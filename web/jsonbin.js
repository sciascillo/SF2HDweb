// SF2HDweb Fase 3 — JSON binario compatto (S2JB v1) per i pack.json e i
// cataloghi: stringhe internate una volta, interi varint zigzag, float64
// solo quando serve. Lossless per JSON valido (null/bool/numero/stringa/
// array/oggetto). I 781 JSON del pacchetto (~70 MB) sono in gran parte
// chiavi ripetute: l'interning e' la leva principale.
const MAGIC = [0x53, 0x32, 0x4a, 0x42]; // S2JB
const T = { NULL: 0, FALSE: 1, TRUE: 2, INT: 3, FLOAT: 4, STR: 5, ARR: 6, OBJ: 7 };

class Writer {
  constructor() { this.out = []; }
  byte(b) { this.out.push(b & 255); }
  bytes(u8) { for (const b of u8) this.out.push(b); }
  varint(n) { // unsigned, fino a 2^53
    while (n >= 128) { this.out.push((n % 128) | 128); n = Math.floor(n / 128); }
    this.out.push(n);
  }
  zigzag(n) { this.varint(n < 0 ? -n * 2 - 1 : n * 2); }
  finish() { return new Uint8Array(this.out); }
}

export function encodeJsonBin(value) {
  const strings = [], sidx = new Map();
  const intern = s => {
    let i = sidx.get(s);
    if (i === undefined) { i = strings.length; strings.push(s); sidx.set(s, i); }
    return i;
  };
  const collect = v => {
    if (typeof v === 'string') intern(v);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) { intern(k); collect(x); }
  };
  collect(value);
  const w = new Writer();
  w.bytes(MAGIC); w.byte(1);
  const enc = new TextEncoder();
  w.varint(strings.length);
  for (const s of strings) { const b = enc.encode(s); w.varint(b.length); w.bytes(b); }
  const write = v => {
    if (v === null) w.byte(T.NULL);
    else if (v === false) w.byte(T.FALSE);
    else if (v === true) w.byte(T.TRUE);
    else if (typeof v === 'number') {
      if (Number.isInteger(v) && Math.abs(v) < 2 ** 52) { w.byte(T.INT); w.zigzag(v); }
      else { w.byte(T.FLOAT); const b = new Uint8Array(8);
        new DataView(b.buffer).setFloat64(0, v, true); w.bytes(b); }
    } else if (typeof v === 'string') { w.byte(T.STR); w.varint(sidx.get(v)); }
    else if (Array.isArray(v)) { w.byte(T.ARR); w.varint(v.length); v.forEach(write); }
    else if (typeof v === 'object') {
      const es = Object.entries(v); w.byte(T.OBJ); w.varint(es.length);
      for (const [k, x] of es) { w.varint(sidx.get(k)); write(x); }
    } else throw new Error('jsonbin: tipo non JSON: ' + typeof v);
  };
  write(value);
  return w.finish();
}

export function decodeJsonBin(u8) {
  if (u8.length < 5 || MAGIC.some((b, i) => u8[i] !== b)) throw new Error('jsonbin: magic');
  if (u8[4] !== 1) throw new Error('jsonbin: versione ' + u8[4]);
  let o = 5;
  const varint = () => {
    let n = 0, mul = 1;
    for (;;) { if (o >= u8.length) throw new Error('jsonbin: troncato');
      const b = u8[o++]; n += (b & 127) * mul;
      if (!(b & 128)) return n; mul *= 128;
      if (mul > 2 ** 56) throw new Error('jsonbin: varint troppo lungo'); }
  };
  const dec = new TextDecoder(), strings = [];
  const ns = varint();
  for (let i = 0; i < ns; i++) { const l = varint();
    strings.push(dec.decode(u8.subarray(o, o + l))); o += l; }
  const read = () => {
    if (o >= u8.length) throw new Error('jsonbin: troncato');
    const t = u8[o++];
    switch (t) {
      case T.NULL: return null;
      case T.FALSE: return false;
      case T.TRUE: return true;
      case T.INT: { const z = varint(); return z % 2 ? -(z + 1) / 2 : z / 2; }
      case T.FLOAT: { const v = new DataView(u8.buffer, u8.byteOffset + o, 8)
        .getFloat64(0, true); o += 8; return v; }
      case T.STR: return strings[varint()];
      case T.ARR: { const n = varint(), a = new Array(n);
        for (let i = 0; i < n; i++) a[i] = read(); return a; }
      case T.OBJ: { const n = varint(), obj = {};
        for (let i = 0; i < n; i++) obj[strings[varint()]] = read(); return obj; }
      default: throw new Error('jsonbin: tag ' + t);
    }
  };
  const v = read();
  if (o !== u8.length) throw new Error('jsonbin: byte extra');
  return v;
}
