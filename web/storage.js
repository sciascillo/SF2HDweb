// SF2HDweb Fase 3 — import persistente locale del pacchetto SF2HD.
// OPFS primario, IndexedDB di ripiego. Niente upload: i file dell'utente
// restano nel suo browser. Manifest con path/dimensione/SHA-256 per
// verificare l'import a ogni avvio senza rileggere tutto il pacchetto.

export function normalizePath(p) {
  const parts = String(p).replace(/\\/g, '/').split('/')
    .filter(x => x && x !== '.');
  if (parts.some(x => x === '..')) throw new Error('path traversal rifiutato: ' + p);
  return parts.join('/');
}

// Radice del pacchetto: accetta SF2HD/sf2hd/..., sf2hd/... o direttamente
// paks/... e normalizza tutto sotto "sf2hd/".
export function packagePath(p) {
  const n = normalizePath(p);
  const i = n.indexOf('sf2hd/');
  if (i >= 0) return n.slice(i);
  if (/^(paks|guias|seleccion|versus|globo|musica|lanzador)\//.test(n) || n === 'sf2hd.ini' || n === 'catalog-v20.bin')
    return 'sf2hd/' + n;
  return null; // non e' parte del pacchetto HD: si scarta in import
}
export const isPackageFile = p => packagePath(p) !== null;

export function buildManifest(files, importedAt = new Date().toISOString()) {
  // files: [{path, size, sha256}]
  const list = files.map(f => ({ path: normalizePath(f.path), size: f.size,
                                 sha256: f.sha256 || null }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return { format: 'sf2hdweb-manifest', version: 1, importedAt,
           files: list, totalBytes: list.reduce((a, f) => a + f.size, 0),
           paks: list.filter(f => f.path.endsWith('.sf2hdpak')).length };
}
export function validateManifest(m) {
  if (!m || m.format !== 'sf2hdweb-manifest' || m.version !== 1)
    throw new Error('manifest non valido');
  if (!Array.isArray(m.files) || !m.files.length) throw new Error('manifest vuoto');
  const seen = new Set();
  for (const f of m.files) {
    if (normalizePath(f.path) !== f.path || seen.has(f.path))
      throw new Error('manifest: path duplicato o sporco ' + f.path);
    if (!Number.isFinite(f.size) || f.size < 0) throw new Error('manifest: size ' + f.path);
    seen.add(f.path);
  }
  const need = ['sf2hd/sf2hd.ini', 'sf2hd/paks/siempre.sf2hdpak'];
  const missing = need.filter(p => !seen.has(p));
  return { ok: missing.length === 0, missing, files: m.files.length,
           totalBytes: m.totalBytes, paks: m.paks };
}

export async function sha256Hex(blob) {
  const buf = await blob.arrayBuffer();
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// --- backend OPFS -------------------------------------------------------
class OpfsStore {
  constructor(root) { this.kind = 'OPFS'; this.root = root; }
  static async open() {
    if (!navigator.storage?.getDirectory) return null;
    try { return new OpfsStore(await navigator.storage.getDirectory()); }
    catch { return null; }
  }
  async _dir(path, create = false) {
    let dir = await this.root.getDirectoryHandle('sf2hdweb', { create });
    const parts = path.split('/').slice(0, -1);
    for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
    return dir;
  }
  async put(path, blob) {
    const dir = await this._dir(path, true);
    const fh = await dir.getFileHandle(path.split('/').pop(), { create: true });
    const w = await fh.createWritable();
    await w.write(blob); await w.close();
  }
  async get(path) {
    try {
      const dir = await this._dir(path);
      return await (await dir.getFileHandle(path.split('/').pop())).getFile();
    } catch { return null; }
  }
  async range(path, off, len) {
    const f = await this.get(path);
    if (!f) throw new Error('assente in OPFS: ' + path);
    return new Uint8Array(await f.slice(off, off + len).arrayBuffer());
  }
  async size(path) { const f = await this.get(path); if (!f) throw new Error('assente: ' + path); return f.size; }
  async clear() { try { await this.root.removeEntry('sf2hdweb', { recursive: true }); } catch {} }
}

// --- backend IndexedDB --------------------------------------------------
class IdbStore {
  constructor(db) { this.kind = 'IndexedDB'; this.db = db; }
  static open() {
    return new Promise(resolve => {
      if (!globalThis.indexedDB) return resolve(null);
      const req = indexedDB.open('sf2hdweb', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('files');
      req.onsuccess = () => resolve(new IdbStore(req.result));
      req.onerror = () => resolve(null);
    });
  }
  _tx(mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('files', mode);
      const req = fn(tx.objectStore('files'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  put(path, blob) { return this._tx('readwrite', s => s.put(blob, path)); }
  async get(path) { return (await this._tx('readonly', s => s.get(path))) || null; }
  async range(path, off, len) {
    const f = await this.get(path);
    if (!f) throw new Error('assente in IndexedDB: ' + path);
    return new Uint8Array(await f.slice(off, off + len).arrayBuffer());
  }
  async size(path) { const f = await this.get(path); if (!f) throw new Error('assente: ' + path); return f.size; }
  clear() { return this._tx('readwrite', s => s.clear()); }
}

export class PackageStore {
  constructor(backend) { this.backend = backend; this.kind = backend.kind; }
  static async open() {
    const backend = (await OpfsStore.open()) || (await IdbStore.open());
    if (!backend) throw new Error('ne OPFS ne IndexedDB disponibili');
    return new PackageStore(backend);
  }
  async persist() { // chiede storage durevole (best effort, puo' dire no;
    // timeout: in alcuni ambienti headless la promise non si risolve)
    try { return await Promise.race([navigator.storage?.persist?.() ?? false,
      new Promise(r => setTimeout(() => r(false), 2000))]); }
    catch { return false; }
  }
  async quota() {
    try { const e = await Promise.race([navigator.storage?.estimate?.(),
      new Promise(r => setTimeout(() => r(null), 2000))]);
      return e ? { usage: e.usage ?? null, quota: e.quota ?? null } : null;
    } catch { return null; }
  }
  // Importa [{path, blob}] gia' filtrati/normalizzati; hash opzionale
  // (costoso su 1,65 GB: default solo dimensione, hash su richiesta).
  async importFiles(items, { hash = false, onProgress = null } = {}) {
    const files = []; let bytes = 0;
    for (const { path, blob } of items) {
      const p = normalizePath(path);
      await this.backend.put(p, blob);
      files.push({ path: p, size: blob.size,
                   sha256: hash ? await sha256Hex(blob) : null });
      bytes += blob.size;
      if (onProgress) onProgress({ files: files.length, bytes, path: p });
    }
    const manifest = buildManifest(files);
    await this.backend.put('manifest.json',
      new Blob([JSON.stringify(manifest)], { type: 'application/json' }));
    return manifest;
  }
  async manifest() {
    const f = await this.backend.get('manifest.json');
    if (!f) return null;
    try { return JSON.parse(await f.text()); } catch { return null; }
  }
  // Verifica leggera: manifest coerente + esistenza/dimensione di ogni
  // file; hash completo solo se richiesto e presente nel manifest.
  async verify({ hash = false } = {}) {
    const m = await this.manifest();
    if (!m) return { ok: false, reason: 'nessun manifest' };
    const v = validateManifest(m);
    const bad = [];
    for (const f of m.files) {
      const blob = await this.backend.get(f.path);
      if (!blob || blob.size !== f.size) { bad.push(f.path); continue; }
      if (hash && f.sha256 && (await sha256Hex(blob)) !== f.sha256) bad.push(f.path);
    }
    return { ok: v.ok && bad.length === 0, missing: v.missing, bad,
             files: v.files, totalBytes: v.totalBytes, paks: v.paks,
             importedAt: m.importedAt };
  }
  get(path) { return this.backend.get(normalizePath(path)); }
  range(path, off, len) { return this.backend.range(normalizePath(path), off, len); }
  size(path) { return this.backend.size(normalizePath(path)); }
  clear() { return this.backend.clear(); }
}
