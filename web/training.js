// SF2HDweb Fase 5 — training mode: sandbox Lua WASM, hitbox, frame data,
// input display, dummy, registrazione/riproduzione, combo trial.
// Tutto originale e locale: nessuno script/asset Capcom nel repo; gli script
// Lua dell'utente (dal suo pacchetto importato) girano nella sandbox.
export const ACTIONS = ['up','down','left','right','lp','mp','hp','lk','mk','hk','start','coin'];
export const BIT = Object.fromEntries(ACTIONS.map((a, i) => [a, 1 << i]));
export const TRAINING_KEY = 'sf2hdweb-training-v1';
export const DUMMY_MODES = ['off','stand','crouch','jump','block','block-low','walk-forward','walk-back'];

/* ---------------- memoria emulata controllata ----------------
 * Regioni con base/size/writable; letture big-endian (68k). Scritture solo
 * in regioni writable e, se presenti, dentro gli intervalli allowWrite. */
export class MemoryBus {
  constructor(regions = []) { this.regions = regions; this.denied = 0; }
  addRegion(name, base, data, { writable = false, allowWrite = null } = {}) {
    const r = { name, base, data: data instanceof Uint8Array ? data : new Uint8Array(data),
                writable, allowWrite };
    this.regions.push(r); return r;
  }
  region(addr, size) {
    return this.regions.find(r => addr >= r.base && addr + size <= r.base + r.data.length) || null;
  }
  read(addr, size) { // -1 = negato (contratto host sandbox)
    const r = this.region(addr, size);
    if (!r) { this.denied++; return -1; }
    let v = 0; const o = addr - r.base;
    for (let i = 0; i < size; i++) v = (v << 8) | r.data[o + i];
    return v >>> 0;
  }
  write(addr, size, val) { // 0 ok, -1 negato
    const r = this.region(addr, size);
    if (!r || !r.writable) { this.denied++; return -1; }
    if (r.allowWrite && !r.allowWrite.some(([a, b]) => addr >= a && addr + size <= b)) {
      this.denied++; return -1;
    }
    const o = addr - r.base;
    for (let i = size - 1; i >= 0; i--) { r.data[o + i] = val & 0xFF; val >>= 8; }
    return 0;
  }
}
/* Layout sintetico CPS1-like per test/demo senza ROM vera. Gli indirizzi
 * veri sf2ce si collegano quando il glue espone la RAM (vedi FASE5.md). */
export function syntheticBus() {
  const bus = new MemoryBus();
  bus.addRegion('rom', 0x000000, new Uint8Array(0x10000));
  bus.addRegion('workram', 0xFF0000, new Uint8Array(0x10000), { writable: true });
  return bus;
}

/* ---------------- sandbox Lua WASM ---------------- */
export class LuaSandbox {
  constructor({ bus, onGui = () => {}, onLog = () => {}, getInput = () => 0,
                getFrame = () => 0 } = {}) {
    this.bus = bus || syntheticBus();
    this.onGui = onGui; this.onLog = onLog;
    this.getInput = getInput; this.getFrame = getFrame;
    this.exports = null; this.guiQueue = [];
  }
  async init(wasmSource, budget = 2000000) {
    const bytes = wasmSource instanceof Uint8Array ? wasmSource
      : new Uint8Array(await (await fetch(wasmSource)).arrayBuffer());
    const self = this;
    const imports = { env: {
      host_mem_read: (addr, size) => self.bus.read(addr >>> 0, size),
      host_mem_write: (addr, size, val) => self.bus.write(addr >>> 0, size, val >>> 0),
      host_gui: (kind, x1, y1, x2, y2, color, textPtr, textLen) => {
        const text = textLen > 0 ? self.readStr(textPtr, textLen) : '';
        const cmd = { kind: ['box','line','text'][kind] || 'box',
                      x1, y1, x2, y2, color: color >>> 0, text };
        self.guiQueue.push(cmd); self.onGui(cmd);
      },
      host_log: (ptr, len) => self.onLog(self.readStr(ptr, len)),
      host_input: player => self.getInput(player) | 0,
      host_frame: () => self.getFrame() | 0,
      __syscall_dup3: () => -1, // niente fd nella sandbox
    } };
    // Emscripten standalone puo' chiedere wasi_snapshot_preview1: stub minimi.
    imports.wasi_snapshot_preview1 = new Proxy({}, { get: () => () => 0 });
    const { instance } = await WebAssembly.instantiate(bytes, imports);
    this.exports = instance.exports;
    this.memory = instance.exports.memory;
    if (this.exports._initialize) this.exports._initialize();
    const rc = this.exports.sandbox_init(budget);
    if (rc !== 0) throw new Error('sandbox_init: ' + this.error());
    return this;
  }
  readStr(ptr, len) {
    return new TextDecoder().decode(new Uint8Array(this.memory.buffer, ptr, len));
  }
  error() {
    const ptr = this.exports.sandbox_error();
    const buf = new Uint8Array(this.memory.buffer);
    let end = ptr; while (buf[end]) end++;
    return this.readStr(ptr, end - ptr);
  }
  load(source) {
    const bytes = new TextEncoder().encode(source);
    const ptr = this.exports.sandbox_alloc(bytes.length);
    new Uint8Array(this.memory.buffer).set(bytes, ptr);
    const rc = this.exports.sandbox_load(ptr, bytes.length);
    this.exports.sandbox_free(ptr);
    if (rc !== 0) throw new Error('Lua: ' + this.error());
    return true;
  }
  frame() { // 0 ok, 1 nessun callback
    this.guiQueue.length = 0;
    const rc = this.exports.sandbox_frame();
    if (rc < 0) throw new Error('Lua onframe: ' + this.error());
    return rc;
  }
  reset() { this.exports?.sandbox_reset(); }
}
export const SAMPLE_SCRIPT = `-- Script training originale SF2HDweb (esempio sandbox)
local frame = 0
training.onframe(function()
  frame = frame + 1
  local hp = memory.readword(0xFF1000)
  gui.box(20, 20, 20 + math.floor(hp / 4), 28, "green")
  gui.text(20, 34, "HP " .. hp .. " frame " .. emu.framecount(), "white")
end)
print("sample training caricato")`;

/* ---------------- hitbox ----------------
 * Box in coordinate native 384x224: {x,y,w,h,type} type push|hurt|hit|throw.
 * Sorgente: dati sintetici o letti da RAM via descrittore (offset relativi
 * alla struct giocatore) quando il glue espone la RAM vera. */
export const HITBOX_COLORS = { push: '#ffd23f', hurt: '#3fa7ff', hit: '#ff4040', throw: '#c05cff' };
export function readHitboxes(bus, desc) {
  // desc: {base, count, stride, fields:{x,y,w,h,type} offset+size}
  const out = [];
  for (let i = 0; i < desc.count; i++) {
    const b = desc.base + i * desc.stride, box = {};
    for (const [k, f] of Object.entries(desc.fields)) {
      let v = bus.read(b + f.off, f.size || 2);
      if (v < 0) return out;
      if (f.signed && v >= (1 << ((f.size || 2) * 8 - 1))) v -= 1 << ((f.size || 2) * 8);
      box[k] = v;
    }
    if (box.w > 0 && box.h > 0)
      out.push({ ...box, type: ['push','hurt','hit','throw'][box.type] || 'hurt' });
  }
  return out;
}
export function drawHitboxes(ctx, boxes, scale = 4) {
  for (const b of boxes) {
    ctx.strokeStyle = HITBOX_COLORS[b.type] || '#fff';
    ctx.fillStyle = (HITBOX_COLORS[b.type] || '#fff') + '33';
    ctx.lineWidth = 2;
    ctx.fillRect(b.x * scale, b.y * scale, b.w * scale, b.h * scale);
    ctx.strokeRect(b.x * scale, b.y * scale, b.w * scale, b.h * scale);
  }
  return boxes.length;
}
export function drawGuiQueue(ctx, queue, scale = 4) {
  for (const c of queue) {
    const col = '#' + (c.color >>> 8).toString(16).padStart(6, '0');
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2;
    if (c.kind === 'box') ctx.strokeRect(c.x1 * scale, c.y1 * scale,
                                         (c.x2 - c.x1) * scale, (c.y2 - c.y1) * scale);
    else if (c.kind === 'line') { ctx.beginPath(); ctx.moveTo(c.x1 * scale, c.y1 * scale);
      ctx.lineTo(c.x2 * scale, c.y2 * scale); ctx.stroke(); }
    else { ctx.font = `${12 * scale / 2}px monospace`;
      ctx.fillText(c.text, c.x1 * scale, c.y1 * scale); }
  }
  return queue.length;
}

/* ---------------- frame data + input display ----------------
 * Osserva (stato, input) per frame: startup = frame dal tasto al primo
 * frame attivo, active, recovery fino a ritorno idle; advantage stimato
 * dai frame di stun rimanenti quando forniti. */
export class FrameDataTracker {
  constructor() { this.reset(); }
  reset() { this.frame = 0; this.prevButtons = 0; this.move = null; this.last = null; }
  observe({ buttons = 0, state = 'idle', stun = 0 } = {}) {
    this.frame++;
    const pressed = buttons & ~this.prevButtons & 0x3F0; // solo pugni/calci
    if (pressed && !this.move)
      this.move = { button: ACTIONS[Math.log2(pressed & -pressed)],
                    start: this.frame, activeStart: 0, activeEnd: 0 };
    if (this.move) {
      if (state === 'active' && !this.move.activeStart) this.move.activeStart = this.frame;
      if (state === 'active') this.move.activeEnd = this.frame;
      if (state === 'idle' && this.frame > this.move.start) {
        const m = this.move;
        this.last = { button: m.button,
          startup: m.activeStart ? m.activeStart - m.start : null,
          active: m.activeStart ? m.activeEnd - m.activeStart + 1 : 0,
          recovery: m.activeEnd ? this.frame - m.activeEnd - 1 : this.frame - m.start,
          total: this.frame - m.start, advantage: stun };
        this.move = null;
      }
    }
    this.prevButtons = buttons;
    return this.last;
  }
}
export class InputDisplay {
  constructor(max = 30) { this.max = max; this.rows = []; this.prev = 0; }
  push(bits, frame) {
    const pressed = bits & ~this.prev;
    this.prev = bits;
    if (!pressed) return null;
    const dirs = ['up','down','left','right'].filter(a => bits & BIT[a]);
    const btns = ACTIONS.slice(4, 10).filter(a => pressed & BIT[a]);
    const row = { frame, dirs, btns,
      label: [...dirs.map(d => d[0].toUpperCase()), ...btns.map(b => b.toUpperCase())].join('+') };
    this.rows.unshift(row);
    if (this.rows.length > this.max) this.rows.pop();
    return row;
  }
  draw(ctx, x = 16, y = 760, scale = 1) {
    ctx.font = `${22 * scale}px monospace`; ctx.fillStyle = '#fff';
    this.rows.slice(0, 12).forEach((r, i) =>
      ctx.fillText(`${r.frame} ${r.label}`, x, y - i * 26 * scale));
    return this.rows.length;
  }
}

/* ---------------- dummy ---------------- */
export class Dummy {
  constructor(mode = 'stand') { this.mode = DUMMY_MODES.includes(mode) ? mode : 'stand';
    this.frame = 0; }
  setMode(mode) { if (DUMMY_MODES.includes(mode)) this.mode = mode; return this.mode; }
  /* facing: +1 dummy guarda a destra (avanti = right), -1 a sinistra.
   * attackerState: 'idle'|'attack' per la parata reattiva. */
  input({ facing = 1, attackerState = 'idle' } = {}) {
    this.frame++;
    const fwd = facing > 0 ? BIT.right : BIT.left;
    const back = facing > 0 ? BIT.left : BIT.right;
    switch (this.mode) {
      case 'off': return null; // lascia il controllo umano
      case 'stand': return 0;
      case 'crouch': return BIT.down;
      case 'jump': return this.frame % 60 === 1 ? BIT.up : 0;
      case 'block': return attackerState === 'attack' ? back : 0;
      case 'block-low': return attackerState === 'attack' ? back | BIT.down : BIT.down;
      case 'walk-forward': return fwd;
      case 'walk-back': return back;
      default: return 0;
    }
  }
}

/* ---------------- registrazione / riproduzione ----------------
 * Formato JSON esportabile: RLE per giocatore + hash FNV-1a deterministico
 * sulla sequenza espansa (verifica integrita'/determinismo). */
export function fnv1a(bytes) {
  let h = 0x811c9dc5;
  for (const b of bytes) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
export class Recorder {
  constructor() { this.frames = []; this.recording = false; this.playing = null; this.pos = 0; }
  start() { this.frames = []; this.recording = true; this.playing = null; }
  stop() { this.recording = false; return this.export(); }
  capture(p1, p2) { if (this.recording) this.frames.push([p1 & 0xFFF, p2 & 0xFFF]); }
  export() {
    const rle = [];
    for (const f of this.frames) {
      const last = rle[rle.length - 1];
      if (last && last[0] === f[0] && last[1] === f[1]) last[2]++;
      else rle.push([f[0], f[1], 1]);
    }
    return { format: 'sf2hdweb-recording-v1', frames: this.frames.length,
             hash: this.hash(), rle };
  }
  hash(frames = this.frames) {
    const bytes = [];
    for (const [a, b] of frames) bytes.push(a & 0xFF, a >> 8, b & 0xFF, b >> 8);
    return fnv1a(bytes);
  }
  load(data) {
    if (data?.format !== 'sf2hdweb-recording-v1') throw new Error('formato registrazione ignoto');
    const frames = [];
    for (const [a, b, n] of data.rle) for (let i = 0; i < n; i++) frames.push([a, b]);
    if (frames.length !== data.frames || this.hash(frames) !== data.hash)
      throw new Error('registrazione corrotta: hash non coincide');
    this.playing = frames; this.pos = 0;
    return frames.length;
  }
  next() { // [p1,p2] o null a fine riproduzione
    if (!this.playing || this.pos >= this.playing.length) return null;
    return this.playing[this.pos++];
  }
  get playingActive() { return !!this.playing && this.pos < this.playing.length; }
}

/* ---------------- combo trial ----------------
 * Sequenza di passi: {input: bitmask richiesta (subset), within: frame max
 * dal passo precedente}. Avanza quando l'input contiene i bit richiesti. */
export class ComboTrial {
  constructor(steps, name = 'trial') {
    this.name = name; this.steps = steps; this.reset();
  }
  reset() { this.step = 0; this.frame = 0; this.lastStepFrame = 0;
    this.state = 'running'; this.log = []; }
  observe(bits) {
    if (this.state !== 'running') return this.state;
    this.frame++;
    const cur = this.steps[this.step];
    if (!cur) { this.state = 'done'; return this.state; }
    if (cur.within && this.frame - this.lastStepFrame > cur.within) {
      this.state = 'failed'; return this.state;
    }
    if ((bits & cur.input) === cur.input) {
      this.log.push({ step: this.step, frame: this.frame });
      this.step++; this.lastStepFrame = this.frame;
      if (this.step >= this.steps.length) this.state = 'done';
    }
    return this.state;
  }
}
export const SAMPLE_TRIAL = new ComboTrial([
  { input: BIT.down, within: 0 },
  { input: BIT.down | BIT.right, within: 12 },
  { input: BIT.right | BIT.lp, within: 12 },
], 'trial campione: giu, giu-avanti, avanti+pugno');

/* ---------------- impostazioni training persistenti ---------------- */
export const DEFAULT_TRAINING = Object.freeze({
  enabled: false, hitboxes: true, inputDisplay: true, frameData: true,
  dummy: 'stand', dummyFacing: 1, infiniteHealth: false, infiniteTime: false,
  scriptName: '', trialName: '',
});
export function normalizeTraining(raw = {}) {
  const out = { ...DEFAULT_TRAINING, ...(raw || {}) };
  for (const k of ['enabled','hitboxes','inputDisplay','frameData','infiniteHealth','infiniteTime'])
    out[k] = !!out[k];
  out.dummy = DUMMY_MODES.includes(out.dummy) ? out.dummy : 'stand';
  out.dummyFacing = out.dummyFacing < 0 ? -1 : 1;
  out.scriptName = String(out.scriptName || '').slice(0, 120);
  out.trialName = String(out.trialName || '').slice(0, 120);
  return out;
}
export class TrainingStore {
  constructor(storage = globalThis.localStorage) {
    this.storage = storage; this.listeners = new Set();
    try { this.value = normalizeTraining(JSON.parse(storage?.getItem(TRAINING_KEY) || '{}')); }
    catch { this.value = normalizeTraining(); }
  }
  save(patch = {}) {
    this.value = normalizeTraining({ ...this.value, ...patch });
    try { this.storage?.setItem(TRAINING_KEY, JSON.stringify(this.value)); } catch {}
    for (const fn of this.listeners) fn(this.value);
    return this.value;
  }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
}

/* ---------------- orchestratore per-frame ----------------
 * Collega dummy/recorder/trial/frame-data/input-display/sandbox al loop:
 * transform(p1,p2,ctx) -> [p1,p2] effettivi; overlay(ctx2d) disegna. */
export class TrainingSession {
  constructor({ store = new TrainingStore(), sandbox = null, hitboxSource = null } = {}) {
    this.store = store; this.sandbox = sandbox; this.hitboxSource = hitboxSource;
    this.dummy = new Dummy(store.value.dummy);
    this.recorder = new Recorder();
    this.trial = null;
    this.frameData = new FrameDataTracker();
    this.inputDisplay = new InputDisplay();
    this.frame = 0; this.lastHitboxes = [];
    store.onChange(v => this.dummy.setMode(v.dummy));
  }
  get enabled() { return this.store.value.enabled; }
  transform(p1, p2, { attackerState = 'idle', state = 'idle', stun = 0 } = {}) {
    if (!this.enabled) return [p1, p2];
    this.frame++;
    let out1 = p1, out2 = p2;
    const played = this.recorder.playingActive ? this.recorder.next() : null;
    if (played) [out1, out2] = played;
    else {
      const d = this.dummy.input({ facing: this.store.value.dummyFacing, attackerState });
      if (d !== null) out2 = d;
    }
    this.recorder.capture(out1, out2);
    this.trial?.observe(out1);
    this.frameData.observe({ buttons: out1, state, stun });
    this.inputDisplay.push(out1, this.frame);
    if (this.sandbox) { try { this.sandbox.frame(); } catch (e) { this.sandboxError = e.message; } }
    if (this.hitboxSource) this.lastHitboxes = this.hitboxSource() || [];
    return [out1, out2];
  }
  overlay(ctx, scale = 4) {
    if (!this.enabled) return 0;
    const v = this.store.value; let drawn = 0;
    if (v.hitboxes) drawn += drawHitboxes(ctx, this.lastHitboxes, scale);
    if (this.sandbox) drawn += drawGuiQueue(ctx, this.sandbox.guiQueue, scale);
    if (v.inputDisplay) drawn += this.inputDisplay.draw(ctx);
    if (v.frameData && this.frameData.last) {
      const f = this.frameData.last;
      ctx.font = '24px monospace'; ctx.fillStyle = '#fff';
      ctx.fillText(`${f.button} startup ${f.startup} active ${f.active} ` +
                   `recovery ${f.recovery} adv ${f.advantage}`, 16, 40);
      drawn++;
    }
    if (this.trial) {
      ctx.font = '24px monospace';
      ctx.fillStyle = this.trial.state === 'done' ? '#7dff7d'
        : this.trial.state === 'failed' ? '#ff7070' : '#fff';
      ctx.fillText(`trial ${this.trial.step}/${this.trial.steps.length} ${this.trial.state}`, 16, 72);
      drawn++;
    }
    return drawn;
  }
}

/* ---------------- pannello DOM (launcher Fase 4) ---------------- */
export function mountTrainingPanel(root, { session, onLoadScript = () => {},
                                           log = () => {} } = {}) {
  const store = session.store;
  root.innerHTML = `
    <div class="training">
      <h3>Training mode (Fase 5)</h3>
      <label><input type="checkbox" id="trEnabled"> Attivo</label>
      <label><input type="checkbox" id="trHitboxes"> Hitbox</label>
      <label><input type="checkbox" id="trInput"> Input display</label>
      <label><input type="checkbox" id="trFrame"> Frame data</label>
      <label>Dummy <select id="trDummy">${DUMMY_MODES.map(m =>
        `<option value="${m}">${m}</option>`).join('')}</select></label>
      <label><input type="checkbox" id="trHealth"> Vita infinita (RAM)</label>
      <label><input type="checkbox" id="trTime"> Tempo infinito (RAM)</label>
      <div class="row">
        <button id="trSample">Script Lua campione</button>
        <button id="trScriptFile">Script Lua locale…</button>
        <input type="file" id="trScriptInput" accept=".lua" hidden>
        <button id="trTrial">Trial campione</button>
      </div>
      <div class="row">
        <button id="trRec">● Registra</button>
        <button id="trPlay" disabled>▶ Riproduci</button>
        <button id="trExport" disabled>Esporta registrazione</button>
        <button id="trImport">Importa registrazione…</button>
        <input type="file" id="trImportInput" accept=".json" hidden>
      </div>
      <p id="trStatus"></p>
    </div>`;
  const $ = id => root.querySelector('#' + id);
  const status = s => { $('trStatus').textContent = s; log('training: ' + s); };
  function sync() {
    const v = store.value;
    $('trEnabled').checked = v.enabled; $('trHitboxes').checked = v.hitboxes;
    $('trInput').checked = v.inputDisplay; $('trFrame').checked = v.frameData;
    $('trDummy').value = v.dummy; $('trHealth').checked = v.infiniteHealth;
    $('trTime').checked = v.infiniteTime;
  }
  const bind = (id, key) => { $(id).onchange = e => store.save({ [key]: e.target.checked }); };
  bind('trEnabled', 'enabled'); bind('trHitboxes', 'hitboxes');
  bind('trInput', 'inputDisplay'); bind('trFrame', 'frameData');
  bind('trHealth', 'infiniteHealth'); bind('trTime', 'infiniteTime');
  $('trDummy').onchange = e => store.save({ dummy: e.target.value });
  $('trSample').onclick = () => onLoadScript(SAMPLE_SCRIPT, 'campione');
  $('trScriptFile').onclick = () => $('trScriptInput').click();
  $('trScriptInput').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    onLoadScript(await f.text(), f.name); // locale, sandbox, niente upload
  };
  $('trTrial').onclick = () => {
    session.trial = new ComboTrial(SAMPLE_TRIAL.steps, SAMPLE_TRIAL.name);
    store.save({ enabled: true, trialName: SAMPLE_TRIAL.name }); sync();
    status('trial avviato: ' + SAMPLE_TRIAL.name);
  };
  let lastExport = null;
  $('trRec').onclick = () => {
    if (session.recorder.recording) {
      lastExport = session.recorder.stop();
      $('trRec').textContent = '● Registra';
      $('trPlay').disabled = $('trExport').disabled = false;
      status(`registrati ${lastExport.frames} frame, hash ${lastExport.hash}`);
    } else {
      store.save({ enabled: true }); sync();
      session.recorder.start(); $('trRec').textContent = '■ Ferma';
      status('registrazione in corso…');
    }
  };
  $('trPlay').onclick = () => {
    if (!lastExport) return;
    session.recorder.load(lastExport);
    status(`riproduzione ${lastExport.frames} frame (hash ${lastExport.hash})`);
  };
  $('trExport').onclick = () => {
    if (!lastExport) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(lastExport)], { type: 'application/json' }));
    a.download = 'sf2hdweb-recording.json'; a.click();
  };
  $('trImport').onclick = () => $('trImportInput').click();
  $('trImportInput').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      lastExport = JSON.parse(await f.text());
      const n = session.recorder.load(lastExport);
      $('trPlay').disabled = $('trExport').disabled = false;
      status(`registrazione importata: ${n} frame, hash verificato`);
    } catch (err) { status('import fallito: ' + err.message); }
  };
  sync();
  return { sync, status };
}
