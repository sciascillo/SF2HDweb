// SF2HDweb Fase 6 — netcode rollback deterministico (stile GGPO), puro e
// testabile in Node. Nessun server: il trasporto e' iniettato (WebRTC
// DataChannel in webrtc.js, mock nei test). Solo input e checksum viaggiano
// in rete: ROM/asset restano locali a ciascun utente.
export const FRAME_MS = 1000 / 60;
export function fnv1a(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
export const checksumState = state =>
  fnv1a(state instanceof Uint8Array ? state : new TextEncoder().encode(JSON.stringify(state)));
export const recommendedDelay = (pingMs, jitterMs = 0) =>
  Math.max(0, Math.min(8, Math.ceil(((pingMs / 2) + jitterMs) / FRAME_MS)));
export const b64encode = bytes => {
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const b64decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// Adapter richiesto: save()->stato serializzabile (Uint8Array consigliato),
// load(stato,{final}), step(p1,p2). Opzionali: checksum(), musicSave(),
// musicLoad(statoMusica) — lo stato musica entra nello snapshot rollback.
export class RollbackSession {
  constructor({ adapter, localPlayer = 0, inputDelay = 2, maxRollback = 16,
                redundancy = 8, send = () => {}, onDesync = () => {},
                onConfirmed = () => {}, log = () => {} } = {}) {
    Object.assign(this, { adapter, localPlayer, inputDelay, maxRollback,
      redundancy, send, onDesync, onConfirmed, log });
    this.frame = 0;                 // prossimo frame da simulare
    this.local = new Map();         // frame -> bitmask locale (gia' ritardato)
    this.remote = new Map();        // frame -> bitmask remoto confermato
    this.usedRemote = new Map();    // frame -> bitmask usato in simulazione
    this.predicted = new Set();     // frame simulati con predizione
    this.snapshots = new Map();     // frame -> stato PRIMA del frame
    this.checksums = new Map();     // frame -> checksum DOPO il frame
    this.remoteChecksums = new Map();
    this.confirmed = -1;            // ultimo frame con input remoto vero
    this.lastRemote = 0;
    this.desynced = false;
    this.stats = { rollbacks: 0, rollbackFrames: 0, maxRollbackSeen: 0,
                   predictedFrames: 0, desyncs: 0, resyncs: 0, packets: 0 };
    for (let f = 0; f < inputDelay; f++) this.local.set(f, 0);
  }
  _snapshot() {
    return { state: this.adapter.save(),
             music: this.adapter.musicSave ? this.adapter.musicSave() : null };
  }
  _restore(snap, final) {
    this.adapter.load(snap.state, { final });
    if (snap.music && this.adapter.musicLoad) this.adapter.musicLoad(snap.music);
  }
  _stepFrame(f) {
    this.snapshots.set(f, this._snapshot());
    const mine = this.local.get(f) ?? 0;
    let theirs = this.remote.get(f);
    if (theirs === undefined) {
      theirs = this.lastRemote; this.predicted.add(f); this.stats.predictedFrames++;
    } else { this.predicted.delete(f); this.lastRemote = theirs; }
    this.usedRemote.set(f, theirs);
    if (this.localPlayer === 0) this.adapter.step(mine, theirs);
    else this.adapter.step(theirs, mine);
    this.checksums.set(f, this.adapter.checksum
      ? this.adapter.checksum() >>> 0 : checksumState(this.adapter.save()));
    this._checkDesync(f);
  }
  _checkDesync(f) {
    if (this.predicted.has(f) || !this.remoteChecksums.has(f)) return;
    if (this.remoteChecksums.get(f) !== this.checksums.get(f) && !this.desynced) {
      this.desynced = true; this.stats.desyncs++;
      this.log(`netcode: DESYNC al frame ${f}`);
      this.onDesync(f);
    }
  }
  _prune() {
    const keepFrom = Math.min(this.confirmed, this.frame - this.maxRollback - 2);
    for (const m of [this.snapshots, this.checksums, this.usedRemote])
      for (const f of m.keys()) if (f < keepFrom) m.delete(f);
    for (const f of this.predicted) if (f < keepFrom) this.predicted.delete(f);
  }
  // Un tick di gioco: registra l'input locale (effettivo tra inputDelay
  // frame), lo invia con ridondanza, simula un frame (predicendo se serve).
  advance(localBits) {
    const sched = this.frame + this.inputDelay;
    this.local.set(sched, localBits & 0xfff);
    const inputs = [];
    for (let f = Math.max(0, sched - this.redundancy + 1); f <= sched; f++)
      if (this.local.has(f)) inputs.push([f, this.local.get(f)]);
    this.send({ t: 'in', inputs,
      sum: this.confirmed >= 0 ? [this.confirmed, this.checksums.get(this.confirmed)] : null });
    this.stats.packets++;
    this._stepFrame(this.frame);
    this.frame++;
    this._updateConfirmed();
    this._prune();
    return this.frame - 1;
  }
  _updateConfirmed() {
    while (this.remote.has(this.confirmed + 1) && this.confirmed + 1 < this.frame) {
      this.confirmed++;
      const f = this.confirmed;
      const mine = this.local.get(f) ?? 0, theirs = this.remote.get(f);
      this.onConfirmed(f, this.localPlayer === 0 ? mine : theirs,
                       this.localPlayer === 0 ? theirs : mine,
                       this.checksums.get(f));
      this._checkDesync(f);
    }
  }
  receive(packet) {
    if (!packet || packet.t !== 'in') return;
    let earliestDiff = Infinity;
    for (const [f, bits] of packet.inputs || []) {
      if (this.remote.has(f)) continue;
      this.remote.set(f, bits & 0xfff);
      if (f < this.frame && this.predicted.has(f) && this.usedRemote.get(f) !== bits)
        earliestDiff = Math.min(earliestDiff, f);
    }
    if (packet.sum) {
      this.remoteChecksums.set(packet.sum[0], packet.sum[1] >>> 0);
      this._checkDesync(packet.sum[0]);
    }
    if (earliestDiff !== Infinity) this._rollback(earliestDiff);
    this._updateConfirmed();
  }
  _rollback(from) {
    const depth = this.frame - from;
    if (depth > this.maxRollback || !this.snapshots.has(from)) {
      if (!this.desynced) { this.desynced = true; this.stats.desyncs++;
        this.log(`netcode: rollback impossibile (${depth} frame), serve resync`);
        this.onDesync(from); }
      return false;
    }
    this.stats.rollbacks++; this.stats.rollbackFrames += depth;
    this.stats.maxRollbackSeen = Math.max(this.stats.maxRollbackSeen, depth);
    this._restore(this.snapshots.get(from), false);
    // lastRemote va ricalcolato: ultimo input vero prima di `from`
    this.lastRemote = 0;
    for (let f = from - 1; f >= 0; f--)
      if (this.remote.has(f)) { this.lastRemote = this.remote.get(f); break; }
    for (let f = from; f < this.frame; f++) this._stepFrame(f);
    return true;
  }
  // Resync: l'host invia stato confermato; il guest lo applica e riparte.
  makeResync() {
    const f = Math.max(0, this.confirmed + 1);
    const snap = this.snapshots.get(f) || this._snapshot();
    return { t: 'resync', frame: f,
      state: snap.state instanceof Uint8Array ? b64encode(snap.state) : snap.state,
      stateIsBytes: snap.state instanceof Uint8Array, music: snap.music };
  }
  applyResync(msg) {
    const state = msg.stateIsBytes ? b64decode(msg.state) : msg.state;
    this._restore({ state, music: msg.music }, true);
    this.frame = msg.frame; this.confirmed = msg.frame - 1;
    this.local.clear(); this.remote.clear(); this.usedRemote.clear();
    this.predicted.clear(); this.snapshots.clear(); this.checksums.clear();
    this.remoteChecksums.clear(); this.lastRemote = 0; this.desynced = false;
    for (let f = 0; f < this.inputDelay; f++) this.local.set(this.frame + f, 0);
    this.stats.resyncs++;
    this.log(`netcode: resync applicato, ripartenza frame ${this.frame}`);
  }
}
// Spettatore: applica solo coppie di input confermate, con ritardo fisso.
// Senza server: l'host gli inoltra le coppie via secondo DataChannel.
export class SpectatorSession {
  constructor({ adapter, delayFrames = 120, log = () => {} } = {}) {
    Object.assign(this, { adapter, delayFrames, log });
    this.frame = 0; this.buffer = new Map(); this.started = false;
  }
  receive(msg) {
    if (msg?.t === 'spec') this.buffer.set(msg.frame, [msg.p1, msg.p2]);
    if (msg?.t === 'resync') { // stato iniziale dall'host
      const state = msg.stateIsBytes ? b64decode(msg.state) : msg.state;
      this.adapter.load(state, { final: true });
      if (msg.music && this.adapter.musicLoad) this.adapter.musicLoad(msg.music);
      this.frame = msg.frame; this.buffer.clear(); this.started = true;
    }
  }
  advance() { // true se ha simulato un frame
    if (!this.started) return false;
    const newest = this.buffer.size ? Math.max(...this.buffer.keys()) : -1;
    if (newest - this.frame < this.delayFrames) return false;
    const pair = this.buffer.get(this.frame);
    if (!pair) return false;
    this.adapter.step(pair[0], pair[1]);
    this.buffer.delete(this.frame); this.frame++;
    return true;
  }
}
// Trasporto mock deterministico per i test: latenza in frame, jitter, loss.
export function mockPair({ latency = 4, jitter = 0, loss = 0, seed = 1 } = {}) {
  let s = seed >>> 0;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const queues = [[], []]; let tick = 0;
  const ends = [0, 1].map(i => ({
    onMessage: null,
    send(msg) {
      if (rnd() < loss) return;
      const at = tick + latency + Math.floor(rnd() * (jitter + 1));
      queues[1 - i].push({ at, msg: JSON.parse(JSON.stringify(msg)) });
    },
  }));
  return { ends, pump() { tick++;
    for (let i = 0; i < 2; i++) {
      const due = queues[i].filter(q => q.at <= tick);
      queues[i] = queues[i].filter(q => q.at > tick);
      for (const q of due) ends[i].onMessage?.(q.msg);
    } } };
}
