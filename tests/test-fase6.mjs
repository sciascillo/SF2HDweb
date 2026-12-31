// Fase 6: netcode rollback deterministico, desync/resync, spettatore,
// signaling code, loss/jitter simulati. Nessuna ROM, nessun asset.
import assert from 'node:assert';
import { RollbackSession, SpectatorSession, mockPair, recommendedDelay,
         fnv1a } from '../web/netcode.js';
import { encodeCode, decodeCode } from '../web/webrtc.js';
import { MusicEngine, musicReducer } from '../web/music.js';

// Simulazione deterministica giocattolo: posizioni + rng da input.
function toyAdapter(music) {
  let st = { x: 100, y: 200, hp1: 144, hp2: 144, rng: 12345, frame: 0 };
  return {
    save: () => new TextEncoder().encode(JSON.stringify(st)),
    load: b => { st = JSON.parse(new TextDecoder().decode(b)); },
    checksum: () => fnv1a(new TextEncoder().encode(JSON.stringify(st))),
    musicSave: music ? () => music.netSave() : undefined,
    musicLoad: music ? s => { music.state = { screen: s.screen, stage: s.stage,
      track: s.track, critical: s.critical }; } : undefined,
    step(p1, p2) {
      st.rng = (Math.imul(st.rng, 1103515245) + 12345) >>> 0;
      if (p1 & 8) st.x++; if (p1 & 4) st.x--;
      if (p2 & 8) st.y++; if (p2 & 4) st.y--;
      if ((p1 & 16) && st.rng % 3 === 0) st.hp2--;
      if ((p2 & 32) && st.rng % 5 === 0) st.hp1--;
      st.frame++;
    },
    get state() { return st; },
  };
}
const inputAt = (f, p) => ((f * (p ? 7 : 5)) % 11 < 3 ? 8 : 0) |
  ((f * (p ? 3 : 13)) % 17 < 2 ? 4 : 0) | (f % 23 === 0 ? (p ? 32 : 16) : 0);

function runMatch({ latency = 5, jitter = 3, loss = 0.1, frames = 600,
                    delay = 2, seed = 7 } = {}) {
  const pair = mockPair({ latency, jitter, loss, seed });
  const aA = toyAdapter(), aB = toyAdapter();
  const confirmed = [];
  const A = new RollbackSession({ adapter: aA, localPlayer: 0, inputDelay: delay,
    send: m => pair.ends[0].send(m),
    onConfirmed: (f, p1, p2, sum) => confirmed.push({ f, p1, p2, sum }) });
  const B = new RollbackSession({ adapter: aB, localPlayer: 1, inputDelay: delay,
    send: m => pair.ends[1].send(m) });
  pair.ends[0].onMessage = m => A.receive(m);
  pair.ends[1].onMessage = m => B.receive(m);
  for (let f = 0; f < frames; f++) {
    A.advance(inputAt(f, 0)); B.advance(inputAt(f, 1)); pair.pump();
  }
  for (let f = 0; f < 60; f++) { A.advance(0); B.advance(0); pair.pump(); }
  return { A, B, aA, aB, confirmed };
}

// 1. Rollback con latenza+jitter+loss: stati confermati identici.
{
  const { A, B, aA, aB } = runMatch({});
  assert.ok(A.stats.rollbacks > 0 && B.stats.rollbacks > 0, 'rollback avvenuti');
  assert.ok(A.stats.maxRollbackSeen <= 16, 'rollback entro finestra');
  assert.equal(A.desynced, false); assert.equal(B.desynced, false);
  assert.ok(A.confirmed > 590 && B.confirmed > 590, 'frame confermati');
  assert.equal(A.checksums.get(A.confirmed), B.checksums.get(A.confirmed),
    'checksum confermato identico');
  console.log('rollback loss/jitter ok', A.stats, 'confermato', A.confirmed);
}
// 2. Determinismo: stessa partita, stesso hash finale confermato.
{
  const r1 = runMatch({ seed: 42 }), r2 = runMatch({ seed: 42 });
  const f = Math.min(r1.A.confirmed, r2.A.confirmed);
  assert.equal(r1.A.checksums.get(f), r2.A.checksums.get(f));
  assert.equal(r1.A.checksums.get(f), r1.B.checksums.get(f));
  console.log('determinismo ok hash@' + f + '=' + r1.A.checksums.get(f).toString(16));
}
// 3. Desync rilevato da checksum remoto sbagliato + resync host->guest.
{
  const pair = mockPair({ latency: 2 });
  const aA = toyAdapter(), aB = toyAdapter();
  let desyncFrame = -1;
  const A = new RollbackSession({ adapter: aA, localPlayer: 0,
    send: m => pair.ends[0].send(m) });
  const B = new RollbackSession({ adapter: aB, localPlayer: 1,
    send: m => pair.ends[1].send(m), onDesync: f => { desyncFrame = f; } });
  pair.ends[0].onMessage = m => A.receive(m);
  pair.ends[1].onMessage = m => B.receive(m);
  for (let f = 0; f < 120; f++) { A.advance(inputAt(f, 0)); B.advance(inputAt(f, 1)); pair.pump(); }
  B.receive({ t: 'in', inputs: [], sum: [B.confirmed, 0xdeadbeef] });
  assert.equal(B.desynced, true); assert.ok(desyncFrame >= 0);
  const msg = A.makeResync();
  B.applyResync(JSON.parse(JSON.stringify(msg))); // come via DataChannel
  assert.equal(B.desynced, false); assert.equal(B.frame, msg.frame);
  for (let f = 0; f < 120; f++) { A.advance(0); B.advance(0); pair.pump(); }
  console.log('desync+resync ok frame=' + msg.frame);
}
// 4. Spettatore: riceve coppie confermate, riproduce con ritardo.
{
  const { confirmed } = runMatch({ frames: 300, loss: 0, jitter: 0, latency: 3 });
  const aS = toyAdapter();
  const spec = new SpectatorSession({ adapter: aS, delayFrames: 60 });
  // stato iniziale: adapter fresco = frame 0
  spec.receive({ t: 'resync', frame: 0, stateIsBytes: true,
    state: Buffer.from(toyAdapter().save()).toString('base64'), music: null });
  let stepped = 0;
  for (const c of confirmed) {
    spec.receive({ t: 'spec', frame: c.f, p1: c.p1, p2: c.p2 });
    while (spec.advance()) stepped++;
  }
  assert.ok(stepped > 200, 'spettatore ha simulato ' + stepped);
  console.log('spettatore ok frame simulati=' + stepped);
}
// 5. Signaling code roundtrip + rifiuto codici invalidi.
{
  const code = encodeCode({ v: 1, kind: 'offer', sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n' });
  assert.equal(decodeCode(code).kind, 'offer');
  assert.throws(() => decodeCode(encodeCode({ v: 2, kind: 'offer', sdp: 'x' })));
  assert.equal(recommendedDelay(20), 1); assert.equal(recommendedDelay(200), 6);
  assert.equal(recommendedDelay(10000), 8); assert.equal(recommendedDelay(0), 0);
  console.log('signaling/delay ok');
}
// 6. Musica net save/load: stato logico + critica viaggiano nello snapshot.
{
  const music = new MusicEngine({ getBlob: async () => null });
  music.state = musicReducer(music.state, { type: 'fight', stage: 0 });
  music.state = musicReducer(music.state, { type: 'lowhp' });
  const saved = music.netSave();
  assert.equal(saved.critical, true); assert.ok(saved.track.includes('critico'));
  const music2 = new MusicEngine({ getBlob: async () => null });
  await music2.netLoad(saved); // nessun file locale: stato comunque allineato
  assert.deepEqual(music2.state, { screen: saved.screen, stage: 0,
    track: saved.track, critical: true });
  console.log('musica net ok', saved.track);
}
console.log('test-fase6: TUTTI OK');
