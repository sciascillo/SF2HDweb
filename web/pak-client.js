// SF2HDweb Fase 3 — client main-thread del worker pak, con cache locale
// a budget per le texture gia' trasferite (evita di richiederle al worker)
// e fallback: se il worker non parte, PakService gira sul main thread
// (stesso codice, solo piu' lento: mai un percorso diverso da testare).
import { PakService, combatPaks } from './pak-service.js';
import { TextureCache } from './texture-cache.js';

export class PakClient {
  constructor(store, { budgetBytes = 256 * 1024 * 1024 } = {}) {
    this.store = store;
    this.cache = new TextureCache(budgetBytes);
    this.worker = null; this.local = null;
    this.seq = 0; this.pending = new Map();
    try {
      this.worker = new Worker(new URL('./pak-worker.js', import.meta.url),
                               { type: 'module' });
      this.worker.onmessage = ev => {
        const { id, ok, result, error, code, progress } = ev.data;
        const p = this.pending.get(id);
        if (!p) return;
        if (progress) { p.onProgress?.(progress); return; }
        this.pending.delete(id);
        ok ? p.resolve(result) : p.reject(Object.assign(new Error(error), { code }));
      };
      this.worker.onerror = () => { this.worker = null; };
    } catch { this.worker = null; }
  }
  get mode() { return this.worker ? 'worker' : 'main-thread (fallback)'; }
  _call(op, args = {}, onProgress = null) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      this.worker.postMessage({ id, op, args });
    });
  }
  _local() {
    if (!this.local) this.local = new PakService({
      fileSize: p => this.store.size(p),
      readRange: (p, off, len) => this.store.range(p, off, len),
    });
    return this.local;
  }
  // Se il worker non ha il pak in OPFS (backend IndexedDB), glielo passa.
  async _withBlob(path, fn) {
    try { return await fn(); }
    catch (e) {
      if (e.code !== 'NEED_BLOB') throw e;
      const blob = await this.store.get(path);
      if (!blob) throw new Error('pak assente nello storage: ' + path);
      await this._call('provide', { path, blob });
      return fn();
    }
  }
  async index(path) {
    if (!this.worker) return this._local().index(path);
    return this._withBlob(path, () => this._call('index', { path }));
  }
  async decode(path, name, { pinned = false } = {}) {
    const key = path + ':' + name;
    const hit = this.cache.get(key);
    if (hit) { if (pinned) this.cache.pin(key); return hit; }
    const tex = this.worker
      ? await this._withBlob(path, () => this._call('decode', { path, name, pinned }))
      : await this._local().decode(path, name, { pinned });
    this.cache.put(key, tex, tex.argb.length, pinned);
    return tex;
  }
  async prefetchCombat(p1, p2, stage, opts = {}) {
    const paths = combatPaks(p1, p2, stage, { alt: !!opts.alt });
    this.cache.pinPrefixes(paths.map(p => p + ':'));
    if (!this.worker)
      return { mode: this.mode, ...(await this._local().prefetchCombat(p1, p2, stage, opts)) };
    // assicura i Blob al worker prima del prefetch (backend IDB)
    for (const p of paths) await this._withBlob(p, () => this._call('index', { path: p }))
      .catch(e => { if (!p.includes('-alt')) throw e; });
    const r = await this._call('prefetchCombat', { p1, p2, stage, ...opts },
                               opts.onProgress || null);
    return { mode: this.mode, ...r };
  }
  async stats() {
    const worker = this.worker ? await this._call('stats') : this._local().snapshot();
    return { mode: this.mode, clientCache: this.cache.snapshot(), service: worker };
  }
}
