// SF2HDweb Fase 5 — test sintetici senza ROM: sandbox Lua WASM, hitbox,
// frame data, dummy, record/playback deterministico, trial, persistenza.
import { readFileSync } from 'node:fs';
import { MemoryBus, syntheticBus, LuaSandbox, SAMPLE_SCRIPT, readHitboxes,
  FrameDataTracker, InputDisplay, Dummy, Recorder, ComboTrial, SAMPLE_TRIAL,
  TrainingStore, TrainingSession, BIT } from '../web/training.js';

let fails = 0;
const ok = (cond, name) => { console.log((cond ? 'ok   ' : 'FAIL ') + name); if (!cond) fails++; };

/* MemoryBus: regioni, BE, scritture controllate */
const bus = syntheticBus();
bus.regions[0].data[0x100] = 0x12; bus.regions[0].data[0x101] = 0x34;
ok(bus.read(0x100, 2) === 0x1234, 'bus readword BE');
ok(bus.write(0x100, 1, 0x99) === -1, 'bus scrittura ROM negata');
ok(bus.write(0xFF1000, 2, 0xBEEF) === 0 && bus.read(0xFF1000, 2) === 0xBEEF, 'bus RAM rw');
ok(bus.read(0x800000, 1) === -1, 'bus fuori regione negato');
const restricted = new MemoryBus();
restricted.addRegion('ram', 0xFF0000, new Uint8Array(0x10000),
  { writable: true, allowWrite: [[0xFF1000, 0xFF1100]] });
ok(restricted.write(0xFF2000, 1, 1) === -1 && restricted.write(0xFF1000, 1, 1) === 0,
   'bus allowWrite ristretta');

/* Sandbox Lua WASM */
const wasm = readFileSync(new URL('../web/lua-sandbox.wasm', import.meta.url));
let logs = '';
const sb = await new LuaSandbox({ bus, onLog: s => logs += s,
  getInput: p => p === 1 ? BIT.right | BIT.lp : 0, getFrame: () => 42 }).init(wasm);
sb.load('assert(memory.readword(0x100) == 0x1234)');
ok(true, 'lua memory.readword');
sb.load('assert(io == nil and os == nil and package == nil and debug == nil ' +
        'and dofile == nil and require == nil and loadstring == nil)');
ok(true, 'lua sandbox: niente io/os/package/debug/dofile');
sb.load('assert(memory.writebyte(0x100, 1) == false)');
ok(true, 'lua scrittura ROM negata (false)');
let denied = false;
try { sb.load('return memory.readbyte(0x800000)'); } catch { denied = true; }
ok(denied, 'lua lettura fuori regione = errore');
sb.load(SAMPLE_SCRIPT);
ok(logs.includes('sample training'), 'lua script campione caricato + print');
bus.write(0xFF1000, 2, 144);
ok(sb.frame() === 0 && sb.guiQueue.length === 2 &&
   sb.guiQueue[1].text.includes('HP 144'), 'lua onframe gui box/text da RAM');
const sb2 = await new LuaSandbox({ bus: syntheticBus() }).init(wasm, 50000);
let limited = false;
try { sb2.load('while true do end'); } catch (e) { limited = /limite/.test(e.message); }
ok(limited, 'lua loop infinito fermato dal budget istruzioni');

/* Hitbox da RAM sintetica */
const hb = syntheticBus();
const put = (addr, v) => hb.write(addr, 2, v);
put(0xFF2000, 100); put(0xFF2002, 120); put(0xFF2004, 40); put(0xFF2006, 80); put(0xFF2008, 1);
put(0xFF2010, 130); put(0xFF2012, 110); put(0xFF2014, 50); put(0xFF2016, 20); put(0xFF2018, 2);
put(0xFF2020, 0); put(0xFF2022, 0); put(0xFF2024, 0); put(0xFF2026, 0); put(0xFF2028, 0);
const boxes = readHitboxes(hb, { base: 0xFF2000, count: 3, stride: 0x10,
  fields: { x: { off: 0, signed: true }, y: { off: 2 }, w: { off: 4 },
            h: { off: 6 }, type: { off: 8 } } });
ok(boxes.length === 2 && boxes[0].type === 'hurt' && boxes[1].type === 'hit' &&
   boxes[1].x === 130, 'hitbox sintetiche hurt/hit, vuote scartate');

/* Frame data: lp startup 3, active 2, recovery 5 */
const fd = new FrameDataTracker();
fd.observe({ buttons: 0, state: 'idle' });
fd.observe({ buttons: BIT.lp, state: 'startup' });
fd.observe({ buttons: 0, state: 'startup' });
fd.observe({ buttons: 0, state: 'startup' });
fd.observe({ buttons: 0, state: 'active' });
fd.observe({ buttons: 0, state: 'active' });
for (let i = 0; i < 5; i++) fd.observe({ buttons: 0, state: 'recovery' });
const last = fd.observe({ buttons: 0, state: 'idle', stun: 4 });
ok(last.button === 'lp' && last.startup === 3 && last.active === 2 &&
   last.recovery === 5 && last.advantage === 4, 'frame data startup/active/recovery/adv');

/* Input display */
const id = new InputDisplay();
id.push(BIT.down, 1); id.push(BIT.down | BIT.right, 2); id.push(BIT.right | BIT.lp, 3);
ok(id.rows.length === 3 && id.rows[0].label === 'R+LP', 'input display sequenza');

/* Dummy */
ok(new Dummy('stand').input() === 0, 'dummy stand');
ok(new Dummy('crouch').input() === BIT.down, 'dummy crouch');
const dj = new Dummy('jump');
ok(dj.input() === BIT.up && dj.input() === 0, 'dummy jump periodico');
ok(new Dummy('block').input({ facing: 1, attackerState: 'attack' }) === BIT.left &&
   new Dummy('block').input({ facing: 1 }) === 0, 'dummy block reattivo');
ok(new Dummy('block-low').input({ facing: -1, attackerState: 'attack' }) ===
   (BIT.right | BIT.down), 'dummy block-low facing -1');
ok(new Dummy('off').input() === null, 'dummy off = controllo umano');

/* Record/playback deterministico + hash */
function recordRun() {
  const r = new Recorder(); r.start();
  for (let f = 0; f < 600; f++)
    r.capture(f % 90 < 30 ? BIT.right : BIT.lp, f % 60 === 0 ? BIT.up : 0);
  return r.stop();
}
const rec1 = recordRun(), rec2 = recordRun();
ok(rec1.frames === 600 && rec1.hash === rec2.hash, 'record hash deterministico ' + rec1.hash);
const player = new Recorder();
ok(player.load(rec1) === 600, 'playback load con verifica hash');
let played = 0, first = null;
while (player.playingActive) { const f = player.next(); if (!first) first = f; played++; }
ok(played === 600 && first[0] === BIT.right, 'playback 600 frame');
let corrupt = false;
try { new Recorder().load({ ...rec1, hash: 'deadbeef' }); } catch { corrupt = true; }
ok(corrupt, 'playback hash corrotto rifiutato');

/* Combo trial */
const trial = new ComboTrial(SAMPLE_TRIAL.steps, 't');
trial.observe(BIT.down); trial.observe(BIT.down | BIT.right);
ok(trial.observe(BIT.right | BIT.lp) === 'done', 'trial completato');
const trial2 = new ComboTrial(SAMPLE_TRIAL.steps, 't2');
trial2.observe(BIT.down);
for (let i = 0; i < 20; i++) trial2.observe(0);
ok(trial2.state === 'failed', 'trial scaduto = failed');

/* Persistenza + sessione integrata */
const mem = new Map();
const fakeStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
const store = new TrainingStore(fakeStorage);
store.save({ enabled: true, dummy: 'block', hitboxes: false });
const store2 = new TrainingStore(fakeStorage);
ok(store2.value.enabled && store2.value.dummy === 'block' && !store2.value.hitboxes,
   'impostazioni training persistenti');
const session = new TrainingSession({ store: store2, sandbox: sb,
  hitboxSource: () => boxes });
const [o1, o2] = session.transform(BIT.lp, BIT.hk, { attackerState: 'attack' });
ok(o1 === BIT.lp && o2 === BIT.left, 'sessione: dummy sostituisce P2, P1 intatto');
ok(session.lastHitboxes.length === 2, 'sessione: hitbox aggiornate');
store2.save({ enabled: false });
ok(session.transform(1, 2)[1] === 2, 'sessione disattivata = passthrough');

console.log(fails ? `FASE5: ${fails} FAIL` : 'FASE5: TUTTI OK');
process.exit(fails ? 1 : 0);
