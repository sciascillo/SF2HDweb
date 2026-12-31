// Test Fase 2 senza ROM/asset pubblicati: parser lista sintetica (generata
// da headless --selftest-list) e, se presente, pak locale passato a argv.
import { readFileSync } from 'node:fs';
import { parseList, parseStore } from '../web/renderer.js';
import { PakArchive, crc32 } from '../web/pak.js';
let fail = 0; const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if (!c) fail++; };
const list = parseList(readFileSync(process.argv[2] || '/tmp/list.bin'));
ok(list.cmds.length === 3, 'cmds=3');
ok(list.cmds.map(c => c.kind).join() === '0,1,2', 'kind IMAGE/NATIVE/SHADE');
ok(list.cmds[0].flipX && list.cmds[0].level === 12 && list.cmds[0].zone === 200, 'flip/level/zone');
ok(list.cmds[0].tex.id === 0x10000001 && list.rects.length === 2, 'tex ref + rects');
ok(list.pixels.length === 8 && list.alpha.length === 16, 'pixels/alpha');
ok(list.pass[0].clear === 0xff101018, 'clear pass');
ok(crc32(new TextEncoder().encode('123456789')) === 0xcbf43926, 'crc32 noto');
if (process.argv[3]) {
  const pak = new PakArchive(new Uint8Array(readFileSync(process.argv[3])));
  ok(pak.entries.length > 0, 'pak entries=' + pak.entries.length);
  let decoded = 0, codecs = {};
  for (const e of pak.entries.slice(0, 40)) {
    if (e.flags & 2) continue;
    const t = await pak.decode(e); codecs[e.codec] = (codecs[e.codec] || 0) + 1;
    if (t.argb.length === e.raw) decoded++;
  }
  ok(decoded > 0, 'pak decode+CRC x' + decoded + ' codec ' + JSON.stringify(codecs));
  const delta = pak.entries.find(e => e.flags & 2);
  if (delta && pak.byName.has(delta.base)) {
    const base = await pak.decode(delta.base);
    const t = await pak.decode(delta, base.argb);
    ok(t.argb.length === delta.raw, 'pak DELTA+CRC ' + delta.name);
  } else console.log('SKIP delta (assente in questo pak)');
}
console.log(fail ? 'FALLITI ' + fail : 'TUTTI OK');
process.exit(fail ? 1 : 0);
