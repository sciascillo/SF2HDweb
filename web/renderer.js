// SF2HDweb Fase 2 — esecutore frame_cmds/gpu_list (formato v1, vedi
// src/glue/frame_bridge.h). WebGPU/WGSL con quad instanziati raggruppati per
// texture consecutiva (ordine pittore preservato), canvas HD 1536x896,
// texture store LRU per store id+gen, livelli CPS1/desat/zone/flip in shader,
// normal map + materiale per luce direzionale base, fallback Canvas2D con
// la stessa lista. Nessun asset incorporato: le texture arrivano dallo
// snapshot store WASM o dai pak importati dall'utente (web/pak.js).
export const HD_W = 1536, HD_H = 896;
export const CMD = { IMAGE: 0, NATIVE: 1, SHADE: 2 };
export const FLAG = { flipX: 1, flipY: 2, opaque: 4, scaled: 8, levels: 16, aux: 32, keep: 64, soft: 128, div: 256, s3: 512 };

export function parseList(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u32 = o => dv.getUint32(o, true);
  if (u8.byteLength < 48 || u32(0) !== 0x4c573253) throw new Error('lista: magic errato');
  const ver = u32(4), ncmd = u32(8), nrect = u32(12), npix = u32(16), nalpha = u32(20);
  const passes = u32(24), behind = u32(28) !== 0, hasLevels = u32(32) !== 0;
  if (ver !== 1) throw new Error('lista: versione ' + ver);
  let o = 48; const pass = [];
  for (let i = 0; i < 2; i++) { pass.push({ first: u32(o), count: u32(o + 4), clear: u32(o + 8),
    alpha: u32(o + 12) !== 0, aux: u32(o + 16) !== 0, hud: u32(o + 20) !== 0 }); o += 24; }
  const levels = hasLevels ? u8.slice(o, o + 256) : null; if (hasLevels) o += 256;
  const cmds = [];
  for (let i = 0; i < ncmd; i++, o += 96) {
    const f = u32(o + 8), col = u32(o + 12), mat = u32(o + 16);
    const ref = k => ({ id: u32(o + k), gen: u32(o + k + 4) });
    cmds.push({ kind: u32(o), how: u32(o + 4), flags: f,
      flipX: !!(f & 1), flipY: !!(f & 2), opaque: !!(f & 4), scaled: !!(f & 8),
      levels: !!(f & 16), aux: !!(f & 32), keep: !!(f & 64), soft: !!(f & 128),
      desat: col & 255, level: (col >> 8) & 255, zone: (col >> 16) & 0xffff,
      mat: mat & 255, step: (mat >> 8) & 255,
      tex: ref(20), base: ref(28), table: ref(36), map: ref(44),
      first: u32(o + 52), rects: u32(o + 56),
      x: dv.getInt32(o + 60, true), y: dv.getInt32(o + 64, true),
      w: dv.getInt32(o + 68, true), h: dv.getInt32(o + 72, true),
      data: u32(o + 76), rgb: u32(o + 80), tw: dv.getInt32(o + 84, true), th: dv.getInt32(o + 88, true) });
  }
  const rects = [];
  for (let i = 0; i < nrect; i++, o += 16) { const s = k => dv.getInt16(o + k, true);
    rects.push({ dx: s(0), dy: s(2), dw: s(4), dh: s(6), sx: s(8), sy: s(10), sw: s(12), sh: s(14) }); }
  const pixels = new Uint32Array(u8.buffer, u8.byteOffset + o, npix); o += npix * 4;
  const alpha = u8.slice(o, o + nalpha);
  return { cmds, rects, pixels, alpha, pass, passes, behind, levels };
}

export function parseStore(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u32 = o => dv.getUint32(o, true);
  if (u32(0) !== 0x53573253) throw new Error('store: magic errato');
  const items = [], n = u32(8), epoch = u32(12), frameRefs = u32(16), gaps = u32(20) !== 0;
  let o = 24; const dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const id = u32(o), gen = u32(o + 4), w = u32(o + 8), h = u32(o + 12), nl = u32(o + 16), pb = u32(o + 20); o += 24;
    const name = dec.decode(u8.slice(o, o + nl)); o += nl; while (o & 3) o++;
    items.push({ id, gen, w, h, name, argb: u8.slice(o, o + pb) }); o += pb;
  }
  const frame = [];
  for (let i = 0; i < frameRefs; i++, o += 8) frame.push({ id: u32(o), gen: u32(o + 4) });
  return { items, epoch, frame, gaps };
}

export function argbToRgba(argb) { // byte BGRA -> RGBA
  const out = new Uint8Array(argb.length);
  for (let i = 0; i < argb.length; i += 4) { out[i] = argb[i + 2]; out[i + 1] = argb[i + 1]; out[i + 2] = argb[i]; out[i + 3] = argb[i + 3]; }
  return out;
}
export const refKey = r => r.id + ':' + r.gen;
// Fase 4: conti colore ESATTI dell'originale (sf2hd_paint_gpu.h finish/rows):
// livello CPS1 v*(15+2*level)/45 intero, poi tabella livelli, poi zona/256;
// desat intero con luminanza (77,150,29)/256.
export function colorRowValue(v, level=15, levels=null, zone=256) {
  let q = level !== 15 ? Math.floor(v * (15 + 2*level) / 45) : v;
  if (levels) q = levels[q];
  if (zone < 256) q = (q * zone) >> 8;
  return q & 255;
}
export function desatPixel(r,g,b,desat) {
  if (!desat) return [r,g,b];
  const l = Math.floor((r*77 + g*150 + b*29 + 128) / 256);
  const f = c => Math.floor((c*(255-desat) + l*desat + 127) / 255);
  return [f(r),f(g),f(b)];
}
// Tint esatto IMG_TINT: guida (tex) + base normale + tabelle 1024x128,
// stessi interi di tint_ps/tint_texture. Input/output ARGB (byte BGRA).
export function tintPixels(guide, gw, gh, base, bw, bh, table, tw, th) {
  const px=(buf,w,x,y)=>{const i=(Math.min(y,1e9)*w+x)*4;return [buf[i+2],buf[i+1],buf[i],buf[i+3]];};
  const cell=(x,y)=>{const i=(y*tw+x)*4;return [table[i+2],table[i+1],table[i]];};
  const blue=(x,y,f)=>cell(x,y).map((v,i)=>Math.floor((v*(128-f)+cell(x+1,y)[i]*f+0.5)/8));
  const mixf=(a,b,f)=>a.map((v,i)=>v+Math.floor(((b[i]-v)*f+0.5)/128));
  const out=new Uint8Array(base.length);
  for(let y=0;y<bh;y++)for(let x=0;x<bw;x++){
    const c=px(base,bw,x,y), o=(y*bw+x)*4;
    if(!c[3]){continue;}
    const q=c.slice(0,3).map(v=>Math.floor((v*3968+127.5)/255));
    const ii=q.map(v=>Math.min(Math.floor((v+0.5)/128),30)), f=q.map((v,k)=>v-ii[k]*128);
    const gx=Math.floor(x/4), gy=Math.floor(y/4), mx=2*(x-4*gx)+1, my=2*(y-4*gy)+1;
    const g=(dx,dy)=>{const gg=px(guide,gw,Math.min(gx+dx,gw-1),Math.min(gy+dy,gh-1));return [gg[2],gg[1],gg[0],gg[3]];};
    const w=[0,1,2,3].map(k=>((g(0,0)[k]*(8-mx)+g(1,0)[k]*mx)*(8-my)+(g(0,1)[k]*(8-mx)+g(1,1)[k]*mx)*my));
    const X=32*ii[1]+ii[2]; let sum=[0,0,0];
    for(let z=0;z<4;z++){const Y=32*z+ii[0];
      const v=mixf(mixf(blue(X,Y,f[2]),blue(X+32,Y,f[2]),f[1]),mixf(blue(X,Y+1,f[2]),blue(X+32,Y+1,f[2]),f[1]),f[0]);
      const a=Math.floor((w[z]+0.5)/64), b=w[z]-64*a;
      sum=sum.map((sv,i)=>sv+Math.floor((v[i]*a+Math.floor((v[i]*b+0.5)/64)+0.5)/64));}
    const rgb=sum.map(v=>Math.min(255,Math.floor(((v+32)*1028+0.5)/65536)));
    out[o]=rgb[2];out[o+1]=rgb[1];out[o+2]=rgb[0];out[o+3]=c[3];
  }
  return out;
}
// Aux: valore materiale/normale per pixel (semantica mark_ps) e UV riflesso.
export function auxValue(mapPx, mat, flipX=false, s3=false) {
  if (!mapPx) return [128,128,179,mat];
  const m = s3 && mapPx[2] < 64 ? 7 : mat;
  return [flipX ? 255-mapPx[0] : mapPx[0], mapPx[1], mapPx[3], m];
}
export const reflectionUV = (x,y,floorY=700) => [x/HD_W, Math.max(0,Math.min(1,(2*floorY-y)/HD_H))];


const WGSL = /* wgsl */`
struct Inst { dst: vec4f, src: vec4f, par: vec4f, misc: vec4f };
@group(0) @binding(0) var<storage, read> insts: array<Inst>;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var nmap: texture_2d<f32>;
@group(0) @binding(3) var lut: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var auxTex: texture_2d<f32>;
@group(0) @binding(6) var behindTex: texture_2d<f32>;
@group(0) @binding(7) var<uniform> lights: vec4f; // x=luci y=riflessi z=floorY w=auxPass
struct VSOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f,
  @location(1) par: vec4f, @location(2) misc: vec4f, @location(3) src: vec4f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VSOut {
  let inst = insts[ii];
  let corner = vec2f(f32(vi & 1u), f32((vi >> 1u) & 1u));
  let px = inst.dst.xy + corner * inst.dst.zw;
  var o: VSOut;
  o.pos = vec4f(px.x / ${HD_W}.0 * 2.0 - 1.0, 1.0 - px.y / ${HD_H}.0 * 2.0, 0.0, 1.0);
  var t = corner;
  if ((i32(inst.par.w + 0.5) & 1) != 0) { t.x = 1.0 - t.x; }  // flip_x (par.w = bit flip)
  o.uv = t; o.par = inst.par; o.misc = inst.misc; o.src = inst.src;
  return o;
}
@fragment fn fs(in: VSOut) -> @location(0) vec4f {
  // par: desat/255, level/15, zone/256, flipbits ; misc: opaque, scaled, levels, auxLight
  // src: sx, sy, sw, sh in texel; uv locale 0..1 (flip gia' applicato in vs per x, qui y)
  var t = in.uv;
  let flips = i32(in.par.w + 0.5);
  if ((flips & 2) != 0) { t.y = 1.0 - t.y; }
  let dims = vec2f(textureDimensions(tex));
  var texel = in.src.xy + t * in.src.zw;
  if (in.misc.y < 0.5) { texel = floor(texel) + 0.5; }  // non scaled: texel esatti, niente filtro
  var c = textureSample(tex, samp, texel / dims);
  if (in.misc.x > 0.5) { c.a = step(0.003, c.a); }     // opaque: silueta
  let gray = dot(c.rgb, vec3f(0.299, 0.587, 0.114));
  c = vec4f(mix(c.rgb, vec3f(gray), in.par.x), c.a);    // desat
  c = vec4f(c.rgb * in.par.y, c.a);                     // livello CPS1
  if (in.misc.z > 0.5) {                                // tabella livelli fondo
    let l = textureSample(lut, samp, vec2f((c.r * 255.0 + 0.5) / 256.0, 0.5)).r;
    let g = textureSample(lut, samp, vec2f((c.g * 255.0 + 0.5) / 256.0, 0.5)).r;
    let b = textureSample(lut, samp, vec2f((c.b * 255.0 + 0.5) / 256.0, 0.5)).r;
    c = vec4f(l, g, b, c.a);
  }
  c = vec4f(c.rgb * in.par.z, c.a);                     // zona ombra
  if (lights.w > 0.5) { // pass aux: normale+materiale (misc.w=mat/255, par.z=aux on)
    if (in.misc.w < 0.001 && in.par.z < 0.5) { return vec4f(0.0); }
    let nd = vec2f(textureDimensions(nmap));
    let n = textureSample(nmap, samp, texel / nd);
    return vec4f(n.r, n.g, n.a, in.misc.w) * c.a;
  }
  if (lights.x > 0.5) { // luci: aux (normali/materiali) + direzionale + punto
    let fc = vec2f(in.pos.xy) / vec2f(${HD_W}.0, ${HD_H}.0);
    let aux = textureSample(auxTex, samp, fc);
    var n = vec3f(aux.r * 2.0 - 1.0, aux.g * 2.0 - 1.0, aux.b * 2.0 - 1.0);
    if (length(n) < 0.05) { n = vec3f(0.0, 0.0, 1.0); }
    n = normalize(n);
    let dirL = normalize(vec3f(-0.4, -0.6, 0.75));
    let diff = clamp(dot(n, dirL), 0.0, 1.0);
    let lp = vec3f(0.5, 0.25, 0.55);
    let toL = lp - vec3f(fc, 0.0);
    let att = 1.0 / (1.0 + 6.0 * dot(toL.xy, toL.xy));
    let pdiff = clamp(dot(n, normalize(toL)), 0.0, 1.0) * att;
    let spec = pow(clamp(dot(reflect(-dirL, n), vec3f(0.0,0.0,1.0)), 0.0, 1.0), 24.0)
               * step(0.01, aux.a) * 0.35;
    c = vec4f(c.rgb * (0.52 + 0.62 * diff + 0.55 * pdiff) + vec3f(spec), c.a);
    if (lights.y > 0.5 && in.pos.y > lights.z) { // riflesso planare da behind
      let ruv = vec2f(fc.x, clamp((2.0 * lights.z - in.pos.y) / ${HD_H}.0, 0.0, 1.0));
      let refl = textureSample(behindTex, samp, ruv).rgb;
      let fres = clamp((in.pos.y - lights.z) / 220.0, 0.0, 1.0) * 0.28;
      c = vec4f(mix(c.rgb, refl, fres * step(0.01, aux.a)), c.a);
    }
  }
  return vec4f(c.rgb * c.a, c.a);                       // premultiplicato
}`;

export class TextureStore {
  constructor(device, budgetBytes = 512 * 1024 * 1024) {
    this.device = device; this.map = new Map(); this.bytes = 0; this.budget = budgetBytes;
    this.missing = 0; this.uploads = 0;
    const px = new Uint8Array([255,0,255,255, 0,0,0,255, 0,0,0,255, 255,0,255,255]);
    this.placeholder = this._upload(2, 2, px);
    const white = new Uint8Array([128,128,255,255]);
    this.flatNormal = this._upload(1, 1, white);
  }
  _upload(w, h, rgba) {
    const tex = this.device.createTexture({ size: [w, h], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: tex }, rgba, { bytesPerRow: w * 4 }, [w, h]);
    return { tex, view: tex.createView(), w, h, bytes: w * h * 4, last: performance.now() };
  }
  put(ref, w, h, argb) {
    const key = refKey(ref), old = this.map.get(key);
    if (old) { this.bytes -= old.bytes; old.tex.destroy(); }
    const e = this._upload(w, h, argbToRgba(argb)); e.argb = argb;
    this.map.set(key, e); this.bytes += e.bytes; this.uploads++;
    while (this.bytes > this.budget && this.map.size > 1) {  // LRU
      let lk = null, lt = Infinity;
      for (const [k, v] of this.map) if (k !== key && v.last < lt) { lt = v.last; lk = k; }
      if (!lk) break; const v = this.map.get(lk); this.bytes -= v.bytes; v.tex.destroy(); this.map.delete(lk);
    }
    return e;
  }
  get(ref) {
    const e = this.map.get(refKey(ref));
    if (!e) { this.missing++; return null; }
    e.last = performance.now(); return e;
  }
  syncStore(parsed) { // snapshot store WASM: carica solo id/gen nuovi
    let added = 0;
    for (const it of parsed.items) if (!this.map.has(refKey(it))) { this.put(it, it.w, it.h, it.argb); added++; }
    return added;
  }
}

export class WebGPURenderer {
  constructor(canvas) { this.canvas = canvas; this.ready = false; this.stats = { draws: 0, instances: 0, frames: 0 }; }
  async init() {
    if (!navigator.gpu) throw new Error('WebGPU non disponibile');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('nessun adapter WebGPU');
    this.device = await adapter.requestDevice();
    this.ctx = this.canvas.getContext('webgpu');
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.canvas.width = HD_W; this.canvas.height = HD_H;
    this.ctx.configure({ device: this.device, format: this.format, alphaMode: 'premultiplied' });
    this.store = new TextureStore(this.device);
    this.sampler = this.device.createSampler({ magFilter: 'nearest', minFilter: 'nearest' });
    this.module = this.device.createShaderModule({ code: WGSL });
    const info = await this.module.getCompilationInfo();
    const errs = info.messages.filter(m => m.type === 'error');
    if (errs.length) throw new Error('WGSL: ' + errs.map(m => m.message).join('; '));
    this.layout = this.device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 7, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
    this.pipeline = this.device.createRenderPipeline({
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
      vertex: { module: this.module, entryPoint: 'vs' },
      fragment: { module: this.module, entryPoint: 'fs', targets: [{ format: this.format,
        blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
                 alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] },
      primitive: { topology: 'triangle-strip' } });
    this.instCap = 4096;
    this.instBuf = this.device.createBuffer({ size: this.instCap * 64,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.lutTex = this.store._upload(256, 1, new Uint8Array(256 * 4).map((_, i) => i % 4 === 3 ? 255 : (i >> 2)));
    this.scratch = null; this.tintCache = new Map();
    const mkTarget = () => { const tex = this.device.createTexture({ size:[HD_W,HD_H],
      format:this.format, usage: GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST });
      return { tex, view: tex.createView(), w:HD_W, h:HD_H }; };
    this.auxTarget = mkTarget(); this.behindTarget = mkTarget();
    this.lightBuf = this.device.createBuffer({ size:16, usage: GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST });
    this.ready = true;
    return this;
  }
  _patchTexture(w, h, rgba) { // NATIVE/SHADE: pool per-frame (le writeTexture
    // sono in coda prima del submit: una scratch sola verrebbe sovrascritta)
    this._patchPool = this._patchPool || []; this._patchIdx = this._patchIdx || 0;
    let e = this._patchPool[this._patchIdx];
    if (!e || e.w < w || e.h < h) {
      if (e) e.tex.destroy();
      e = this.store._upload(Math.max(w, 64), Math.max(h, 64),
        new Uint8Array(Math.max(w, 64) * Math.max(h, 64) * 4));
      this._patchPool[this._patchIdx] = e;
    }
    this._patchIdx++;
    this.device.queue.writeTexture({ texture: e.tex }, rgba, { bytesPerRow: w * 4 }, [w, h]);
    return e;
  }
  _tinted(c) { // IMG_TINT esatto con cache (guida,base,tabelle)
    const key = [c.tex,c.base,c.table].map(refKey).join('|');
    if (this.tintCache.has(key)) return this.tintCache.get(key);
    const g=this.store.get(c.tex), b=this.store.get(c.base), t=this.store.get(c.table);
    if (!g?.argb || !b?.argb || !t?.argb) return null;
    const argb = tintPixels(g.argb,g.w,g.h,b.argb,b.w,b.h,t.argb,t.w,t.h);
    const e=this.store._upload(b.w,b.h,argbToRgba(argb)); e.argb=argb;
    if (this.tintCache.size>24){const k=this.tintCache.keys().next().value;
      this.tintCache.get(k).tex.destroy(); this.tintCache.delete(k);}
    this.tintCache.set(key,e); return e;
  }
  render(list, opts = {}) {
    if (!this.ready) throw new Error('renderer non pronto');
    this._patchIdx = 0;
    if (list.levels) { const rgba = new Uint8Array(256 * 4);
      for (let i = 0; i < 256; i++) { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = list.levels[i]; rgba[i * 4 + 3] = 255; }
      this.device.queue.writeTexture({ texture: this.lutTex.tex }, rgba, { bytesPerRow: 1024 }, [256, 1]); }
    // Espandi in istanze, raggruppa per (texture,normal) consecutiva.
    const groups = []; let inst = [];
    const flush = (texEntry, mapEntry) => { if (inst.length) { groups.push({ texEntry, mapEntry, data: inst, keep: curKeep }); inst = []; } };
    let curTex = null, curMap = null, curKeep = false;
    const push = (texEntry, mapEntry, arr, keep = false) => {
      if (texEntry !== curTex || mapEntry !== curMap || keep !== curKeep) { flush(curTex, curMap); curTex = texEntry; curMap = mapEntry; curKeep = keep; }
      inst.push(...arr);
    };
    for (let p = 0; p < list.passes; p++) {
      const pass = list.pass[p];
      for (let i = pass.first; i < pass.first + pass.count; i++) {
        const c = list.cmds[i];
        if (c.kind === CMD.IMAGE) {
          // IMG_TINT: guida+base+tabelle; approssimazione dichiarata: base
          // con desat/livello (la semantica esatta guida->tabelle e' Fase 4).
          const entry = (c.how === 1 ? this._tinted(c) : null) || this.store.get(c.tex) || this.store.placeholder;
          const mapEntry = (c.aux && c.map.id && this.store.get(c.map)) || this.store.flatNormal;
          const flips = (c.flipX ? 1 : 0) | (c.flipY ? 2 : 0);
          for (let r = 0; r < c.rects; r++) { const q = list.rects[c.first + r];
            push(entry, mapEntry, [q.dx, q.dy, q.dw, q.dh, q.sx, q.sy, q.sw, q.sh,
              c.desat / 255, c.level / 15, Math.min(c.zone, 256) / 256, flips,
              c.opaque ? 1 : 0, c.scaled ? 1 : 0, c.levels ? 1 : 0,
              c.aux ? (c.mat + 1) / 256 : 0], !!c.keep); }
        } else if (c.kind === CMD.NATIVE) {
          const rgba = new Uint8Array(c.w * c.h * 4);
          for (let k = 0; k < c.w * c.h; k++) { const px = list.pixels[c.data + k];
            rgba[k * 4] = (px >> 16) & 255; rgba[k * 4 + 1] = (px >> 8) & 255;
            rgba[k * 4 + 2] = px & 255; rgba[k * 4 + 3] = (px >> 24) & 255; }
          const entry = this._patchTexture(c.w, c.h, rgba);
          push(entry, this.store.flatNormal, [c.x * 4, c.y * 4, c.w * 4, c.h * 4,
            0, 0, c.w, c.h, 0, 1, 1, 0, 0, 1, 0, 0]);
          flush(curTex, curMap); curTex = curMap = null; // scratch: subito, non riusabile
        } else if (c.kind === CMD.SHADE) {
          const rgba = new Uint8Array(c.w * c.h * 4);
          const R = (c.rgb >> 16) & 255, G = (c.rgb >> 8) & 255, B = c.rgb & 255;
          for (let k = 0; k < c.w * c.h; k++) { rgba[k * 4] = R; rgba[k * 4 + 1] = G;
            rgba[k * 4 + 2] = B; rgba[k * 4 + 3] = list.alpha[c.data + k]; }
          const entry = this._patchTexture(c.w, c.h, rgba);
          push(entry, this.store.flatNormal, [c.x, c.y, c.w, c.h, 0, 0, c.w, c.h, 0, 1, 1, 0, 0, 1, 0, 0]);
          flush(curTex, curMap); curTex = curMap = null;
        }
      }
    }
    flush(curTex, curMap);
    const total = groups.reduce((a, g) => a + g.data.length / 16, 0);
    if (total > this.instCap) { this.instBuf.destroy(); this.instCap = total * 2;
      this.instBuf = this.device.createBuffer({ size: this.instCap * 64,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); }
    const clear = list.passes ? list.pass[0].clear : 0xff000000;
    const lightsOn = opts.lights !== false && list.pass.some(p=>p.aux);
    const reflOn = opts.reflections !== false && list.behind;
    const floorY = opts.floorY ?? 700;
    this.device.queue.writeBuffer(this.lightBuf, 0,
      new Float32Array([lightsOn?1:0, reflOn?1:0, floorY, 0]));
    if (!this.auxLightBuf) this.auxLightBuf = this.device.createBuffer(
      { size:16, usage: GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(this.auxLightBuf, 0, new Float32Array([0,0,floorY,1]));
    const enc = this.device.createCommandEncoder();
    let draws = 0, offset = 0;
    const drawGroups = (view, clearValue, filter, lightBuf, auxView, behindView) => {
      const rp = enc.beginRenderPass({ colorAttachments: [{ view, clearValue,
        loadOp:'clear', storeOp:'store' }] });
      rp.setPipeline(this.pipeline); let off = 0, n = 0;
      for (const g of groups) {
        const data = new Float32Array(g.data);
        this.device.queue.writeBuffer(this.instBuf, off * 64, data);
        if (filter(g)) {
          const bg = this.device.createBindGroup({ layout: this.layout, entries: [
            { binding:0, resource:{ buffer:this.instBuf } },
            { binding:1, resource:g.texEntry.view }, { binding:2, resource:g.mapEntry.view },
            { binding:3, resource:this.lutTex.view }, { binding:4, resource:this.sampler },
            { binding:5, resource:auxView }, { binding:6, resource:behindView },
            { binding:7, resource:{ buffer:lightBuf } }] });
          rp.setBindGroup(0, bg); rp.draw(4, data.length/16, 0, off); n++;
        }
        off += data.length / 16;
      }
      rp.end(); return n;
    };
    const flat = this.store.flatNormal.view;
    if (lightsOn) draws += drawGroups(this.auxTarget.view, {r:0,g:0,b:0,a:0},
      () => true, this.auxLightBuf, flat, flat); // pass aux normali/materiali
    if (reflOn) draws += drawGroups(this.behindTarget.view,
      {r:((clear>>16)&255)/255,g:((clear>>8)&255)/255,b:(clear&255)/255,a:1},
      g => !g.keep, this.auxLightBuf, flat, flat); // behind: scena senza keep
    draws += drawGroups(this.ctx.getCurrentTexture().createView(),
      {r:((clear>>16)&255)/255,g:((clear>>8)&255)/255,b:(clear&255)/255,
       a:((clear>>24)&255)/255}, () => true, this.lightBuf,
      this.auxTarget.view, this.behindTarget.view);
    this.device.queue.submit([enc.finish()]);
    this.stats.auxPass = lightsOn; this.stats.behindPass = reflOn;
    this.stats.draws = draws; this.stats.instances = total; this.stats.frames++;
    return this.stats;
  }
}

// Fallback Canvas2D: stessa lista, approssimazioni dichiarate (filter CSS).
export class Canvas2DRenderer {
  constructor(canvas) { this.canvas = canvas; canvas.width = HD_W; canvas.height = HD_H;
    this.ctx = canvas.getContext('2d'); this.images = new Map(); this.stats = { draws: 0, instances: 0, frames: 0 }; }
  put(ref, w, h, argb) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(argbToRgba(argb)), w, h), 0, 0);
    this.images.set(refKey(ref), c);
    (this.argb ||= new Map()).set(refKey(ref), {argb,w,h});
  }
  syncStore(parsed) { let n = 0; for (const it of parsed.items)
    if (!this.images.has(refKey(it))) { this.put(it, it.w, it.h, it.argb); n++; } return n; }
  render(list) {
    const ctx = this.ctx; let draws = 0;
    const clear = list.passes ? list.pass[0].clear : 0xff000000;
    ctx.fillStyle = `rgb(${(clear >> 16) & 255},${(clear >> 8) & 255},${clear & 255})`;
    ctx.fillRect(0, 0, HD_W, HD_H); ctx.imageSmoothingEnabled = false;
    for (let p = 0; p < list.passes; p++) { const pass = list.pass[p];
      for (let i = pass.first; i < pass.first + pass.count; i++) { const c = list.cmds[i];
        if (c.kind === CMD.IMAGE) {
          let img = this.images.get(refKey(c.tex));
          if (c.how === 1 && this.argb) { const g=this.argb.get(refKey(c.tex)),
            b=this.argb.get(refKey(c.base)), t=this.argb.get(refKey(c.table));
            if (g&&b&&t) { const key=[c.tex,c.base,c.table].map(refKey).join('|');
              if (!this.images.has(key)) { const cv=document.createElement('canvas');
                cv.width=b.w; cv.height=b.h;
                cv.getContext('2d').putImageData(new ImageData(
                  new Uint8ClampedArray(argbToRgba(tintPixels(g.argb,g.w,g.h,b.argb,b.w,b.h,t.argb,t.w,t.h))),b.w,b.h),0,0);
                this.images.set(key,cv); }
              img = this.images.get(key); } }
          if (!img) continue;
          ctx.filter = `brightness(${c.level / 15}) saturate(${1 - c.desat / 255})`;
          for (let r = 0; r < c.rects; r++) { const q = list.rects[c.first + r];
            ctx.save(); ctx.translate(q.dx + (c.flipX ? q.dw : 0), q.dy + (c.flipY ? q.dh : 0));
            ctx.scale(c.flipX ? -1 : 1, c.flipY ? -1 : 1);
            ctx.drawImage(img, q.sx, q.sy, q.sw, q.sh, 0, 0, q.dw, q.dh); ctx.restore(); draws++; }
          ctx.filter = 'none';
        } else if (c.kind === CMD.NATIVE) {
          const off = document.createElement('canvas'); off.width = c.w; off.height = c.h;
          const rgba = new Uint8ClampedArray(c.w * c.h * 4);
          for (let k = 0; k < c.w * c.h; k++) { const px = list.pixels[c.data + k];
            rgba[k * 4] = (px >> 16) & 255; rgba[k * 4 + 1] = (px >> 8) & 255;
            rgba[k * 4 + 2] = px & 255; rgba[k * 4 + 3] = (px >> 24) & 255; }
          off.getContext('2d').putImageData(new ImageData(rgba, c.w, c.h), 0, 0);
          ctx.drawImage(off, c.x * 4, c.y * 4, c.w * 4, c.h * 4); draws++;
        } else if (c.kind === CMD.SHADE) {
          ctx.fillStyle = `rgb(${(c.rgb >> 16) & 255},${(c.rgb >> 8) & 255},${c.rgb & 255})`;
          for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
            const a = list.alpha[c.data + y * c.w + x]; if (!a) continue;
            ctx.globalAlpha = a / 255; ctx.fillRect(c.x + x, c.y + y, 1, 1); }
          ctx.globalAlpha = 1; draws++;
        } } }
    this.stats = { draws, instances: draws, frames: this.stats.frames + 1 };
    return this.stats;
  }
}

// Conteggio draw call senza GPU (bench/test Fase 3): stessa regola di
// raggruppamento del renderer WebGPU — IMAGE consecutive con stessa
// texture+normal map in una draw, NATIVE/SHADE sempre separate.
export function countDrawCalls(list) {
  let draws = 0, instances = 0, cur = null;
  for (let p = 0; p < list.passes; p++) {
    const pass = list.pass[p];
    for (let i = pass.first; i < pass.first + pass.count; i++) {
      const c = list.cmds[i];
      if (c.kind === CMD.IMAGE) {
        const ref = c.how === 1 && c.base.id ? c.base : c.tex;
        const key = refKey(ref) + '|' + (c.aux && c.map.id ? refKey(c.map) : '-');
        if (key !== cur) { draws++; cur = key; }
        instances += c.rects;
      } else { draws++; instances++; cur = null; }
    }
  }
  return { draws, instances };
}
