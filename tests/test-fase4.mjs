// Test Fase 4: sintetici/segnaposto, nessun asset vero.
import assert from 'node:assert';
import { normalizeSettings, SettingsStore, t } from '../web/settings.js';
import { ScreenFlow, honeycombLayout, moveCursor, projectGlobe, screenAssets } from '../web/screens.js';
import { musicReducer, MusicEngine, trackPath } from '../web/music.js';
import { decodeDDS } from '../web/dds.js';
import { colorRowValue, desatPixel, tintPixels, auxValue, reflectionUV } from '../web/renderer.js';
import { packagePath } from '../web/storage.js';

// settings: normalizzazione + persistenza
const mem = new Map();
const fake = { getItem:k=>mem.get(k)||null, setItem:(k,v)=>mem.set(k,v) };
const ss = new SettingsStore(fake);
ss.save({ language:'en', difficulty:99, musicVolume:2, controls:{p1:{lp:'KeyQ'}} });
assert.equal(ss.value.language,'en'); assert.equal(ss.value.difficulty,8);
assert.equal(ss.value.musicVolume,1); assert.equal(ss.value.controls.p1.lp,'KeyQ');
assert.equal(new SettingsStore(fake).value.controls.p1.lp,'KeyQ');
assert.equal(normalizeSettings({language:'xx'}).language,'it');
assert.ok(t('it','play') && t('es','settings'));

// schermate: flusso completo
const flow = new ScreenFlow({ rng: () => 0 });
assert.equal(flow.screen,'opening'); flow.input('confirm');
assert.equal(flow.screen,'select');
assert.equal(honeycombLayout().length,13);
assert.notEqual(moveCursor(0,1,0),0);
flow.input('confirm',0); assert.equal(flow.screen,'globe');
assert.ok(flow.picked[0] && flow.picked[1]);
flow.input('confirm'); assert.equal(flow.screen,'vs');
flow.input('confirm'); assert.equal(flow.screen,'fight');
flow.fightEnded(1); assert.equal(flow.screen,'continue');
for(let i=0;i<10;i++) flow.tickContinue();
assert.equal(flow.screen,'ranking');
const f2=new ScreenFlow({rng:()=>0.5}); f2.input('confirm'); f2.cursor[0]=12;
f2.input('confirm',0); assert.ok(f2.picked[0] && f2.picked[0]!=='random');
f2.fightEnded(0,12345); assert.equal(f2.screen,'ending');
assert.equal(f2.ranking[0].score,12345);
assert.ok(screenAssets(f2).colmena.endsWith('colmena.dds'));
const g=projectGlobe(138,36,138); assert.ok(g.visible && Math.abs(g.x)<0.01);
assert.ok(!projectGlobe(138,36,-42).visible);

// musica: eventi, critica, crossfade con ctx finto
let ms={screen:null,stage:null,track:null,critical:false};
ms=musicReducer(ms,{type:'screen',screen:'select'});
assert.equal(ms.track,'01-seleccion-personaje');
ms=musicReducer(ms,{type:'fight',stage:0}); assert.equal(ms.track,'02-ryu-japon');
ms=musicReducer(ms,{type:'lowhp'}); assert.equal(ms.track,'23-ryu-japon-critico');
assert.ok(ms.critical);
ms=musicReducer(ms,{type:'round',round:2}); assert.equal(ms.track,'02-ryu-japon');
assert.equal(trackPath('x'),'sf2hd/musica/x.mp3');
const gains=[];
const fakeCtx={ currentTime:0, destination:{}, resume:async()=>{},
  decodeAudioData:async()=>({duration:1}),
  createBufferSource:()=>({connect(){},start(){},stop(){}}),
  createGain:()=>{const gn={gain:{value:0,cancelScheduledValues(){},
    setValueAtTime(v){this.value=v;},linearRampToValueAtTime(v){this.value=v;gains.push(v);}},
    connect(){}};return gn;} };
const eng=new MusicEngine({ getBlob:async()=>new Blob(['x']),
  createContext:()=>fakeCtx, volume:0.8 });
await eng.dispatch({type:'screen',screen:'select'});
await eng.dispatch({type:'fight',stage:0});
assert.equal(eng.current.name,'02-ryu-japon'); assert.ok(gains.includes(0.8));
const eng2=new MusicEngine({getBlob:async()=>null,createContext:()=>fakeCtx});
await eng2.dispatch({type:'screen',screen:'vs'}); assert.equal(eng2.current,null);

// DDS sintetici DXT1 e DXT5
function makeDDS(fourcc, blocks){ const h=new Uint8Array(128);
  h.set([68,68,83,32]); const dv=new DataView(h.buffer);
  dv.setUint32(12,4,true); dv.setUint32(16,4,true);
  h.set([...fourcc].map(c=>c.charCodeAt(0)),84);
  const out=new Uint8Array(128+blocks.length); out.set(h); out.set(blocks,128); return out; }
// DXT1: c0=rosso 0xF800, c1=blu 0x001F, tutti idx0
const d1=decodeDDS(makeDDS('DXT1',new Uint8Array([0x00,0xF8,0x1F,0x00,0,0,0,0])));
assert.deepEqual([...d1.rgba.slice(0,4)],[255,0,0,255]);
// DXT5: alfa a0=255 a1=0 idx0, colore come sopra
const d5=decodeDDS(makeDDS('DXT5',new Uint8Array([255,0,0,0,0,0,0,0,0x00,0xF8,0x1F,0x00,0,0,0,0])));
assert.deepEqual([...d5.rgba.slice(0,4)],[255,0,0,255]);
assert.throws(()=>decodeDDS(new Uint8Array(10)));

// colore esatto / desat / tint / aux / riflesso
assert.equal(colorRowValue(255,15),255);
assert.equal(colorRowValue(255,0),85); // 255*15/45
assert.equal(colorRowValue(200,15,null,128),100);
assert.deepEqual(desatPixel(255,0,0,255),[77,77,77]);
assert.deepEqual(desatPixel(10,20,30,0),[10,20,30]);
{ // tint: guida 1x1, base 4x4, tabelle 1024x128 a gradiente identita' approssimata
  const guide=new Uint8Array([0,0,0,255]); // BGRA nero
  const base=new Uint8Array(4*4*4);
  for(let i=0;i<16;i++) base.set([30,20,10,255],i*4);
  const table=new Uint8Array(1024*128*4);
  for(let y=0;y<128;y++)for(let x=0;x<1024;x++){const i=(y*1024+x)*4;
    table[i]=x&255;table[i+1]=y*2;table[i+2]=128;table[i+3]=255;}
  const out=tintPixels(guide,1,1,base,4,4,table,1024,128);
  assert.equal(out.length,64); assert.equal(out[3],255);
  assert.ok(out[0]!==30||out[1]!==20||out[2]!==10,'tint applicato');
  const zero=tintPixels(guide,1,1,new Uint8Array(64),4,4,table,1024,128);
  assert.ok(zero.every(v=>v===0),'alfa 0 resta trasparente');
}
assert.deepEqual(auxValue(null,3),[128,128,179,3]);
assert.deepEqual(auxValue([10,20,30,40],5,true),[245,20,40,5]);
assert.deepEqual(reflectionUV(768,700,700),[0.5,700/896]);

// import pacchetto: nuove cartelle schermate/musica riconosciute
assert.equal(packagePath('SF2HD/sf2hd/musica/01.mp3'),'sf2hd/musica/01.mp3');
assert.equal(packagePath('musica/01.mp3'),'sf2hd/musica/01.mp3');
assert.equal(packagePath('versus/busto-00-n.jpg'),'sf2hd/versus/busto-00-n.jpg');
assert.equal(packagePath('globo/tierra-color.dds'),'sf2hd/globo/tierra-color.dds');
assert.equal(packagePath('SF2HD.exe'),null);
console.log('FASE4 TUTTI OK');
