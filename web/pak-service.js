// SF2HDweb Fase 3 — servizio pak: apertura selettiva (solo head/indice),
// range-read per texture, decode raw/LZ4/QOI/DELTA con CRC, cache LRU a
// budget e prefetch per-combattimento. Vive nel Web Worker
// (web/pak-worker.js); qui e' puro e testabile in Node con un reader
// iniettato: readRange(path, off, len) -> Promise<Uint8Array>,
// fileSize(path) -> Promise<number>.
import { PakArchive } from './pak.js';
import { TextureCache } from './texture-cache.js';

export const CHARACTERS = ['ryu', 'ken', 'honda', 'chunli', 'blanka', 'zangief',
  'guile', 'dhalsim', 'balrog', 'vega', 'sagat', 'bison'];
export const STAGES = 15; // escenario-0 .. escenario-14

// I pak di un combattimento: siempre (HUD/ritratti) + 2 personaggi + stage.
// alt=true aggiunge le palette alternative quando esistono nel pacchetto.
export function combatPaks(p1, p2, stage, { alt = false } = {}) {
  const out = ['paks/siempre.sf2hdpak'];
  for (const c of [p1, p2]) {
    if (!CHARACTERS.includes(c)) throw new Error('personaggio ignoto: ' + c);
    if (!out.includes(`paks/${c}.sf2hdpak`)) out.push(`paks/${c}.sf2hdpak`);
    if (alt) out.push(`paks/${c}-alt.sf2hdpak`);
  }
  if (!Number.isInteger(stage) || stage < 0 || stage >= STAGES)
    throw new Error('stage fuori range: ' + stage);
  out.push(`paks/escenario-${stage}.sf2hdpak`);
  return out;
}

export class PakService {
  constructor({ readRange, fileSize, budgetBytes = 256 * 1024 * 1024,
                now = () => performance.now() }) {
    this.readRange = readRange; this.fileSize = fileSize; this.now = now;
    this.paks = new Map(); // path -> PakArchive (solo indice in memoria)
    this.cache = new TextureCache(budgetBytes);
    this.inflight = new Map(); // key -> Promise (dedupe decode concorrenti)
    this.stats = { opens: 0, decodes: 0, decodeMs: 0, rangeReads: 0,
                   rangeBytes: 0, deltaDecodes: 0, prefetchRuns: 0 };
  }
  async _range(path, off, len) {
    this.stats.rangeReads++; this.stats.rangeBytes += len;
    return this.readRange(path, off, len);
  }
  async open(path) {
    const hit = this.paks.get(path);
    if (hit) return hit;
    const size = await this.fileSize(path);
    const head64 = await this._range(path, 0, 64);
    const dv = new DataView(head64.buffer, head64.byteOffset, head64.byteLength);
    if (String.fromCharCode(...head64.slice(0, 8)) !== 'SF2HDPAK')
      throw new Error('non SF2HDPAK: ' + path);
    const headLen = Math.max(dv.getUint32(20, true) + dv.getUint32(24, true),
                             dv.getUint32(28, true) + dv.getUint32(32, true));
    const head = await this._range(path, 0, headLen);
    const pak = new PakArchive({ head, fileSize: size,
      readRange: (off, len) => this._range(path, off, len) });
    this.paks.set(path, pak); this.stats.opens++;
    return pak;
  }
  async index(path) {
    const pak = await this.open(path);
    return pak.entries.map(e => ({ name: e.name, w: e.w, h: e.h, codec: e.codec,
      flags: e.flags, base: e.base, stored: e.stored, raw: e.raw, crc: e.crc }));
  }
  async decode(path, name, { pinned = false } = {}) {
    const key = path + ':' + name;
    const cached = this.cache.get(key);
    if (cached) { if (pinned) this.cache.pin(key); return cached; }
    if (this.inflight.has(key)) return this.inflight.get(key);
    const job = (async () => {
      const pak = await this.open(path);
      const e = pak.byName.get(name);
      if (!e) throw new Error('texture assente: ' + key);
      const t0 = this.now();
      let tex;
      if (e.flags & 2) { // DELTA: serve la base, decodificata (e cachata) prima
        if (!e.base) throw new Error('DELTA senza nome base: ' + key);
        const base = await this.decode(path, e.base, { pinned });
        tex = await pak.decode(e, base.argb);
        this.stats.deltaDecodes++;
      } else tex = await pak.decode(e);
      this.stats.decodes++; this.stats.decodeMs += this.now() - t0;
      const value = { path, name, w: tex.w, h: tex.h, argb: tex.argb };
      this.cache.put(key, value, tex.argb.length, pinned);
      return value;
    })();
    this.inflight.set(key, job);
    try { return await job; } finally { this.inflight.delete(key); }
  }
  // Prefetch combattimento: apre gli indici, pinna il set, decodifica in
  // anticipo con concorrenza limitata. limitPerPak=0 = tutte le texture;
  // con budget piccolo la cache rifiuta l'eccesso senza esplodere.
  async prefetchCombat(p1, p2, stage, { alt = false, concurrency = 4,
                                         limitPerPak = 0, onProgress = null } = {}) {
    const paths = combatPaks(p1, p2, stage, { alt });
    const present = [], missing = [];
    for (const p of paths) {
      try { await this.open(p); present.push(p); }
      catch (e) { if (p.includes('-alt')) missing.push(p); else throw e; }
    }
    this.cache.pinPrefixes(present.map(p => p + ':'));
    const jobs = [];
    for (const p of present) {
      const entries = this.paks.get(p).entries;
      const take = limitPerPak ? entries.slice(0, limitPerPak) : entries;
      for (const e of take) jobs.push([p, e.name]);
    }
    let done = 0, failed = 0, cursor = 0;
    const worker = async () => {
      while (cursor < jobs.length) {
        const [p, name] = jobs[cursor++];
        try { await this.decode(p, name, { pinned: true }); }
        catch { failed++; }
        done++;
        if (onProgress && (done % 25 === 0 || done === jobs.length))
          onProgress({ done, total: jobs.length, failed });
      }
    };
    const t0 = this.now();
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    this.stats.prefetchRuns++;
    return { paks: present, missing, textures: jobs.length, failed,
             ms: this.now() - t0, cache: this.cache.snapshot() };
  }
  snapshot() {
    return { openPaks: [...this.paks.keys()], cache: this.cache.snapshot(),
             ...this.stats,
             avgDecodeMs: this.stats.decodes
               ? this.stats.decodeMs / this.stats.decodes : 0 };
  }
}
