// Test Fase 3, tutto sintetico: niente ROM, niente asset veri.
// Uso: node tests/test-fase3.mjs
import { createHash } from 'node:crypto';
import { PakArchive, qoiEncode, qoiDecode } from '../web/pak.js';
import { PakService, combatPaks } from '../web/pak-service.js';
import { TextureCache } from '../web/texture-cache.js';
import { encodeJsonBin, decodeJsonBin } from '../web/jsonbin.js';
import { normalizePath, packagePath, buildManifest, validateManifest }
  from '../web/storage.js';
import { listZip, readZipEntry } from '../web/zip.js';
import { mipChain, shelfPack, repack, readRepack }
  from '../tools/repack-assets.mjs';
import { buildPak, pattern } from './synthetic-pak.mjs';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if (!c) fail++; };
const eq = (a, b) => Buffer.from(a).equals(Buffer.from(b));

// --- pak sintetico: raw/LZ4/QOI/DELTA + CRC + golden hash ---------------
const base = pattern(64, 48, 1), alt = pattern(64, 48, 2);
const pakBytes = buildPak([
  { name: 'raw-tex', w: 32, h: 32, codec: 0, argb: pattern(32, 32, 3) },
  { name: 'lz4-tex', w: 48, h: 32, codec: 1, argb: pattern(48, 32, 4) },
  { name: 'qoi-tex', w: 64, h: 48, codec: 2, argb: base },
  { name: 'qoi-tex-alt', w: 64, h: 48, base: 'qoi-tex', baseArgb: base, argb: alt },
  { name: 'dup-tex', w: 32, h: 32, codec: 2, argb: pattern(32, 32, 3) },
]);
const pak = new PakArchive(pakBytes);
ok(pak.entries.length === 5, 'pak sintetico: 5 entry, indice CRC ok');
for (const e of pak.entries) {
  const t = e.flags & 2
    ? await pak.decode(e, (await pak.decode(e.base)).argb)
    : await pak.decode(e);
  ok(t.argb.length === e.raw, `decode codec=${e.codec} flags=${e.flags} ${e.name} CRC ok`);
}
const deltaTex = await pak.decode('qoi-tex-alt', (await pak.decode('qoi-tex')).argb);
ok(eq(deltaTex.argb, alt), 'DELTA sintetico: pixel esatti della palette alternativa');
const golden = createHash('sha256');
for (const e of pak.entries)
  golden.update(e.flags & 2 ? deltaTex.argb : (await pak.decode(e)).argb);
console.log('golden sha256 texture sintetiche:', golden.digest('hex'));

// QOI encoder roundtrip su pattern con alpha
ok(eq(qoiDecode(qoiEncode(alt, 64, 48), 64, 48), alt), 'qoiEncode roundtrip lossless');

// --- PakService: range-read selettivo, cache, prefetch combattimento -----
const store = new Map();
const mkPak = seed => buildPak(Array.from({ length: 6 }, (_, i) => ({
  name: 'tex-' + i, w: 64, h: 64, codec: 2, argb: pattern(64, 64, seed + i) })));
for (const p of combatPaks('ryu', 'ken', 0)) store.set(p, mkPak(p.length));
store.set('paks/ryu-alt.sf2hdpak', mkPak(99));
let rangeCalls = [];
const svc = new PakService({
  budgetBytes: 64 * 64 * 4 * 10, // spazio per 10 texture
  fileSize: async p => { if (!store.has(p)) throw new Error('assente ' + p);
    return store.get(p).length; },
  readRange: async (p, off, len) => { rangeCalls.push([p, off, len]);
    return store.get(p).slice(off, off + len); },
});
const idx = await svc.index('paks/ryu.sf2hdpak');
ok(idx.length === 6 && rangeCalls.every(([, , len]) => len < store.get('paks/ryu.sf2hdpak').length),
   'open selettivo: solo head/indice, mai il pak intero');
const t1 = await svc.decode('paks/ryu.sf2hdpak', 'tex-0', { pinned: true });
const readsAfterFirst = svc.stats.rangeReads;
const t2 = await svc.decode('paks/ryu.sf2hdpak', 'tex-0');
ok(eq(t1.argb, t2.argb) && svc.stats.rangeReads === readsAfterFirst,
   'cache hit: seconda decode senza range-read');
const pre = await svc.prefetchCombat('ryu', 'ken', 0, { concurrency: 3 });
ok(pre.paks.length === 4 && pre.textures === 24 && pre.failed === 0,
   `prefetch combattimento: ${pre.paks.length} pak, ${pre.textures} texture, ${pre.ms.toFixed(1)} ms`);
ok(pre.cache.bytes <= pre.cache.budget,
   `budget cache rispettato: ${pre.cache.bytes}/${pre.cache.budget} byte, sfratti=${pre.cache.evictions}`);
const preAlt = await svc.prefetchCombat('ryu', 'ken', 0, { alt: true, limitPerPak: 1 });
ok(preAlt.missing.includes('paks/ken-alt.sf2hdpak'),
   'prefetch alt: pak -alt assente tollerato e riportato');
ok(combatPaks('ryu', 'ryu', 14).length === 3, 'mirror match: personaggio non duplicato');

// --- TextureCache: LRU, pin, rifiuto oltre budget ------------------------
const c = new TextureCache(100);
c.put('a', 1, 40); c.put('b', 2, 40, true); c.get('a'); c.put('c', 3, 40);
ok(c.has('a') && c.has('b') && !c.has('c') || c.has('c') && c.has('b'),
   'cache: pin mai sfrattato');
ok(!c.put('huge', 9, 101) && c.snapshot().rejected >= 1,
   'cache: texture oltre budget rifiutata');
c.pinPrefixes(['b']);
ok(c.snapshot().pinned === 1, 'pinPrefixes per cambio combattimento');

// --- JSON binario ---------------------------------------------------------
const sample = { poses: Array.from({ length: 200 }, (_, i) => ({
  name: 'pose-' + (i % 20), texture: 'ryu-stand', x: i - 100, y: i * 2,
  flip: i % 2 === 0, scale: 0.25, note: null })) };
const bin = encodeJsonBin(sample);
ok(JSON.stringify(decodeJsonBin(bin)) === JSON.stringify(sample),
   'jsonbin roundtrip esatto');
ok(bin.length < JSON.stringify(sample).length / 2,
   `jsonbin compatto: ${bin.length} vs ${JSON.stringify(sample).length} byte JSON`);

// --- storage: path, manifest ---------------------------------------------
ok(packagePath('SF2HD/sf2hd/paks/ryu.sf2hdpak') === 'sf2hd/paks/ryu.sf2hdpak'
   && packagePath('paks/ken.sf2hdpak') === 'sf2hd/paks/ken.sf2hdpak'
   && packagePath('SF2HD/fcadefbneo.exe') === null,
   'packagePath: normalizza radice, scarta exe');
let traversal = false;
try { normalizePath('../fuori'); } catch { traversal = true; }
ok(traversal, 'normalizePath: traversal rifiutato');
const man = buildManifest([
  { path: 'sf2hd/sf2hd.ini', size: 10 },
  { path: 'sf2hd/paks/siempre.sf2hdpak', size: 100 },
  { path: 'sf2hd/paks/ryu.sf2hdpak', size: 50 }]);
const v = validateManifest(man);
ok(v.ok && v.paks === 2 && v.totalBytes === 160, 'manifest: valido, conteggi giusti');

// --- zip sintetico (store + deflate) con CRC ------------------------------
const { execFileSync } = await import('node:child_process');
const dir = mkdtempSync(join(tmpdir(), 'sf2zip-'));
execFileSync('python3', ['-c', `
import zipfile
z = zipfile.ZipFile('${dir}/pkg.zip', 'w', zipfile.ZIP_DEFLATED)
z.writestr('SF2HD/sf2hd/sf2hd.ini', '[x]\\n' * 50)
z.writestr('SF2HD/sf2hd/paks/ryu.sf2hdpak', bytes(range(256)) * 40)
z.writestr('SF2HD/fcadefbneo.exe', b'MZ' * 100)
z.close()`]);
const { readFileSync } = await import('node:fs');
const zipFile = new Blob([readFileSync(join(dir, 'pkg.zip'))]);
const { entries } = await listZip(zipFile);
ok(entries.length === 3, 'zip: directory letta');
const ini = entries.find(e => e.name.endsWith('sf2hd.ini'));
const iniBlob = await readZipEntry(zipFile, ini);
ok(iniBlob.size === ini.raw && (await iniBlob.text()).startsWith('[x]'),
   'zip: deflate + CRC verificati');

// --- repack: dedupe, mip, atlante, catalogo -------------------------------
const pakPath = join(dir, 'synth.sf2hdpak');
writeFileSync(pakPath, pakBytes);
const { out, catalog, stats } = await repack([pakPath]);
ok(stats.textures === 5 && stats.unique === 4 && stats.duplicates === 1,
   `repack dedupe: ${stats.textures} texture, ${stats.unique} uniche`);
ok(stats.delta === 1, 'repack: DELTA risolta in pixel pieni');
const back = readRepack(out);
ok(back.catalog.entries.length === 5
   && back.catalog.entries[4].canonical === 0,
   'catalogo binario riletto: duplicata punta alla canonica');
const mips = mipChain(base, 64, 48);
ok(mips.length >= 5 && mips[0].w === 32 && mips[0].h === 24,
   'mipChain: livelli dimezzati fino a 1x1');
const atlas = shelfPack(Array.from({ length: 40 }, (_, i) =>
  ({ name: 's' + i, w: 128, h: 128 })));
ok(atlas.placed.length === 40 && atlas.occupancy > 0.1,
   `shelfPack: 40 texture 128x128, occupazione ${(atlas.occupancy * 100).toFixed(1)}%`);

console.log(fail ? `FALLITI ${fail}` : 'TUTTI OK');
process.exit(fail ? 1 : 0);
