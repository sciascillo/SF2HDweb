// SF2HDweb Fase 3 — Web Worker pak: decode fuori dal main thread.
// Legge i pak da OPFS con range-read (solo head + blocchi texture);
// se il backend e' IndexedDB il client passa i Blob con 'provide'.
import { PakService } from './pak-service.js';

const blobs = new Map(); // path -> Blob fornito dal client (fallback IDB)
let opfsRoot = null;
async function opfsFile(path) {
  if (!opfsRoot) {
    if (!navigator.storage?.getDirectory) return null;
    opfsRoot = await navigator.storage.getDirectory();
  }
  try {
    let dir = await opfsRoot.getDirectoryHandle('sf2hdweb');
    const parts = path.split('/');
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    return await (await dir.getFileHandle(parts.pop())).getFile();
  } catch { return null; }
}
async function fileFor(path) {
  if (blobs.has(path)) return blobs.get(path);
  const f = await opfsFile(path);
  if (!f) { const e = new Error('pak non in OPFS: ' + path); e.code = 'NEED_BLOB'; throw e; }
  blobs.set(path, f);
  return f;
}

let service = null;
function svc(budgetBytes) {
  if (!service) service = new PakService({
    budgetBytes: budgetBytes || 256 * 1024 * 1024,
    fileSize: async p => (await fileFor(p)).size,
    readRange: async (p, off, len) =>
      new Uint8Array(await (await fileFor(p)).slice(off, off + len).arrayBuffer()),
  });
  return service;
}

self.onmessage = async ev => {
  const { id, op, args = {} } = ev.data;
  const reply = (result, transfer = []) =>
    self.postMessage({ id, ok: true, result }, transfer);
  try {
    if (op === 'init') reply(svc(args.budgetBytes).snapshot());
    else if (op === 'provide') { blobs.set(args.path, args.blob); reply({ path: args.path }); }
    else if (op === 'index') reply(await svc().index(args.path));
    else if (op === 'decode') {
      const t = await svc().decode(args.path, args.name, { pinned: !!args.pinned });
      // copia: l'originale resta in cache nel worker
      const copy = t.argb.slice();
      reply({ path: t.path, name: t.name, w: t.w, h: t.h, argb: copy }, [copy.buffer]);
    } else if (op === 'prefetchCombat') {
      const r = await svc().prefetchCombat(args.p1, args.p2, args.stage, {
        alt: !!args.alt, concurrency: args.concurrency || 4,
        limitPerPak: args.limitPerPak || 0,
        onProgress: p => self.postMessage({ id, progress: p }),
      });
      reply(r);
    } else if (op === 'stats') reply(svc().snapshot());
    else throw new Error('op ignota: ' + op);
  } catch (e) {
    self.postMessage({ id, ok: false, error: e.message, code: e.code || null });
  }
};
