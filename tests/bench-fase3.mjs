// Bench Fase 3 sintetico (Node): tempi decode per codec, prefetch
// combattimento, cache, draw call, jsonbin, repack. Numeri di questa
// macchina, texture generate: servono come regressione, non come promessa
// sul pacchetto vero. Uso: node tests/bench-fase3.mjs
import { PakArchive } from '../web/pak.js';
import { PakService, combatPaks } from '../web/pak-service.js';
import { countDrawCalls } from '../web/renderer.js';
import { encodeJsonBin } from '../web/jsonbin.js';
import { buildPak, pattern } from './synthetic-pak.mjs';

const mbps = (bytes, ms) => (bytes / 1048576 / (ms / 1000)).toFixed(1);
const out = {};

// Decode per codec: 40 texture 256x256 (~10 MB pixel) per codec.
for (const [codec, label] of [[0, 'raw'], [1, 'lz4'], [2, 'qoi']]) {
  const entries = Array.from({ length: 40 }, (_, i) => ({
    name: 't' + i, w: 256, h: 256, codec, argb: pattern(256, 256, i + 1) }));
  const pak = new PakArchive(buildPak(entries));
  const t0 = performance.now();
  let bytes = 0;
  for (const e of pak.entries) bytes += (await pak.decode(e)).argb.length;
  const ms = performance.now() - t0;
  out['decode_' + label] = { textures: 40, pixelMB: +(bytes / 1048576).toFixed(1),
    ms: +ms.toFixed(1), MBps: +mbps(bytes, ms) };
}
// DELTA su base QOI.
{
  const base = pattern(256, 256, 1);
  const entries = [{ name: 'base', w: 256, h: 256, codec: 2, argb: base },
    ...Array.from({ length: 39 }, (_, i) => ({ name: 'alt' + i, w: 256, h: 256,
      base: 'base', baseArgb: base, argb: pattern(256, 256, i + 2) }))];
  const pak = new PakArchive(buildPak(entries));
  const t0 = performance.now();
  const b = await pak.decode('base');
  let bytes = 0;
  for (const e of pak.entries.slice(1)) bytes += (await pak.decode(e, b.argb)).argb.length;
  const ms = performance.now() - t0;
  out.decode_delta = { textures: 39, pixelMB: +(bytes / 1048576).toFixed(1),
    ms: +ms.toFixed(1), MBps: +mbps(bytes, ms) };
}
// Prefetch combattimento sintetico: 4 pak x 60 texture 128x128.
{
  const store = new Map();
  for (const p of combatPaks('ryu', 'ken', 0))
    store.set(p, buildPak(Array.from({ length: 60 }, (_, i) => ({
      name: 'tex-' + i, w: 128, h: 128, codec: 2,
      argb: pattern(128, 128, p.length + i) }))));
  const svc = new PakService({
    fileSize: async p => store.get(p).length,
    readRange: async (p, off, len) => store.get(p).slice(off, off + len) });
  const pre = await svc.prefetchCombat('ryu', 'ken', 0, { concurrency: 4 });
  out.prefetch_combat = { paks: pre.paks.length, textures: pre.textures,
    ms: +pre.ms.toFixed(1), cacheMB: +(pre.cache.bytes / 1048576).toFixed(1),
    rangeReads: svc.stats.rangeReads,
    rangeMB: +(svc.stats.rangeBytes / 1048576).toFixed(2) };
  const t0 = performance.now();
  for (let i = 0; i < 60; i++) await svc.decode('paks/ryu.sf2hdpak', 'tex-' + i);
  out.cache_hit_60 = { ms: +(performance.now() - t0).toFixed(2) };
}
// Draw call: lista sintetica 600 IMAGE (texture alternate a blocchi) + HUD.
{
  const cmds = [];
  for (let i = 0; i < 600; i++) cmds.push({ kind: 0, how: 0,
    tex: { id: 1 + ((i / 10) | 0) % 6, gen: 1 }, base: { id: 0, gen: 0 },
    map: { id: 0, gen: 0 }, aux: false, rects: 1 });
  for (let i = 0; i < 20; i++) cmds.push({ kind: 1, how: 0, rects: 0,
    tex: { id: 0, gen: 0 }, base: { id: 0, gen: 0 }, map: { id: 0, gen: 0 } });
  const list = { cmds, passes: 1, pass: [{ first: 0, count: cmds.length }] };
  const t0 = performance.now();
  let r;
  for (let i = 0; i < 1000; i++) r = countDrawCalls(list);
  out.draw_calls = { cmds: cmds.length, ...r,
    groupMsPerFrame: +((performance.now() - t0) / 1000).toFixed(3) };
}
// JSON binario su pack.json sintetico.
{
  const sample = { poses: Array.from({ length: 500 }, (_, i) => ({
    name: 'pose-' + (i % 40), texture: 'ryu-stand-' + (i % 9),
    x: i - 250, y: i * 3, flip: i % 2 === 0, w: 256, h: 256 })) };
  const json = JSON.stringify(sample);
  const t0 = performance.now();
  const bin = encodeJsonBin(sample);
  out.jsonbin = { jsonBytes: json.length, binBytes: bin.length,
    ratio: +(bin.length / json.length).toFixed(3),
    encodeMs: +(performance.now() - t0).toFixed(1) };
}
out.memory = { rssMB: +(process.memoryUsage().rss / 1048576).toFixed(1),
               heapMB: +(process.memoryUsage().heapUsed / 1048576).toFixed(1) };
console.log(JSON.stringify(out, null, 1));
