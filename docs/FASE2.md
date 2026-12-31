# SF2HDweb — Fase 2: renderer HD WebGPU (2026-12-31)

## Fatto e verificato ✅

### 1. Hook SF2HD reali (niente piu' stub inerti)
`src/glue/frame_bridge.cpp`: `Sf2hdFrameHook`/`Sf2hdProyectiles` veri.
Costruiscono `frame_source` con gli helper SF2HD gia' nel driver CPS
(OBJ latched + liste ahead per la guardia, palette logica con pagine valide,
layer order/geometry/rowscroll, render plane/rect con chiave colore,
tilemap cell, plane color, RAM 68k sola lettura, note proiettili da
`sf2hd_fx.h`) e chiamano `compositor::compose(gpu=GPU_SHOW)`.
`hd_init(base_dir)`: residency sincrona per-combattimento (niente pthread
senza COOP/COEP), store GPU attivo prima del caricamento, `use_paks`,
pack_list letto da `sf2hd/sf2hd.ini` (`combat_pack=`), `load_catalog`.
Verifica locale privata con solo catalogo+indice+ini estratti dal pacchetto
dell'utente: `paks: 35 archivos, 7891 texturas; catalogo coincidente
(CRC 3092002063)`, catalogo caricato. Senza arte: frame nativo, come
l'originale. `load_rgba/image_size` restano null: arte solo da pak
(PNG sciolti = Fase 3/4).

### 2. Serializzazione gpu_list + texture store
Il `gpu_painter` del core consegna la `gpu_list` (texture nominate da
store id+gen, mai puntatori): serializzata in buffer binario versionato
v1 (`frame_bridge.h`): header, pass mondo/HUD, tabella livelli, cmd
IMAGE/NATIVE/SHADE con flip/opaque/scaled/desat/level/zone/mat/aux/keep,
rect, pixel nativi, alpha shade. Snapshot store su richiesta
(`store_access`): item id/gen/w/h/nome/pixel ARGB + frame refs + gaps.
Se il renderer JS non e' pronto il painter ritorna `GPU_NOT_READY` e il
core ripiega sul painter CPU: mai frame inventati.

### 3. Renderer WebGPU/WGSL + fallback
`web/renderer.js`: canvas 1536x896, quad instanziati (triangle-strip,
storage buffer istanze), raggruppamento per texture consecutiva con ordine
pittore preservato, texture store LRU (budget 512 MB) per id+gen con
placeholder, flip/desat/livello CPS1/zona ombra/tabella livelli in shader,
silueta opaque, texel esatti non-scaled, normal map + materiale per luce
direzionale base, patch NATIVE (4x) e SHADE con pool texture per-frame,
premoltiplicato. IMG_TINT: approssimazione dichiarata (base con
desat/livello; semantica guida->tabelle esatta in Fase 4). Riflessi
`behind`/aux completi: campi trasportati, pass dedicato in Fase 4.
Fallback `Canvas2DRenderer` con la stessa lista (filter brightness/
saturate, flip, native, shade) e fallback frame nativo CPS1 scalato.

### 4. Pak locali selettivi
`web/pak.js`: SF2HDPAK v1, indice con CRC, decode raw/LZ4-blocco/QOI,
DELTA su base, CRC32 per texture; da File legge solo head (indice+nomi)
poi range-read per texture. Verificato su pak locali privati: ryu
227 texture, 40 decodificate QOI con CRC ok; blanka-alt 678x336 CRC ok.
DELTA non presente nei pak campione provati: codice presente, non verificato.

### 5. Loop interattivo
`src/glue/emu_bridge.cpp` esporta init/step/fb/audio/list/store/save/load:
input bitmask P1/P2 mappato dai nomi driver, audio 48 kHz stereo,
save state via `BurnAreaScan(ACB_FULLSCANL)` formato nostro versionato
con verifica nome/lunghezza aree al load. `web/index.html`: loop 60 Hz
con accumulatore (max 4 step), tastiera P1/P2, gamepad, fullscreen,
AudioWorklet (`web/audio-worklet.js`, ring buffer, underrun=silenzio),
import ROM drag&drop con SHA-256, import cartella `sf2hd/` in MEMFS
(catalogo/ini/pak/json), prova pak, save/load stato su file. Tutto locale.

### Test eseguiti
- Build nativa Linux + WASM (3,7 MB) con `tools/build-fase1.sh` aggiornato
  (nuove sorgenti + export `sf2web_*`): ok.
- Headless `--selftest-list`: lista sintetica 464 byte, magic S2WL.
- `tests/test-fase2.mjs`: parser lista (kind/flip/level/zone/ref/rect/
  pixel/alpha/clear), CRC32 noto, pak decode+CRC: TUTTI OK.
- WASM in Node: `sf2web_synthetic_list` 464 byte, init senza ROM exit 2.
- Chromium headless (shell Playwright): pagina carica, WASM pronto,
  adapter WebGPU assente in quell'ambiente -> fallback Canvas2D,
  selftest sintetico ok (cmds [0,1,2], 4 draw). **Compilazione WGSL e
  resa WebGPU non verificate headless**: da confermare nel browser vero.
- Nessun frame reale dichiarato: senza ROM vera dell'utente hook/compose
  con arte completa restano da verificare (blocco dichiarato).

## Non ancora fatto (onesta')
- Verifica con ROM + pacchetto completi di Francesco: frame HD presentato,
  hash/golden, prestazioni, resa WGSL nel suo browser.
- Luci complete (aux/behind/riflessi, pacchetto luce), tint esatto,
  schermate selezione/VS/globo: Fase 4. OPFS/streaming/KTX2: Fase 3.
- Canvas nativo separato quando WebGPU e' attivo ma l'HD non e' presentato.
- Residency con thread (serve hosting COOP/COEP), decode pak in worker.

## Riproduzione
```bash
bash tools/build-fase1.sh
./work/build-fase1/sf2hdweb-headless --selftest-list --dump-list /tmp/list.bin
node tests/test-fase2.mjs /tmp/list.bin [pak-locale.sf2hdpak]
./work/build-fase1/sf2hdweb-headless --hd-base /path/pacchetto --rom ~/sf2ce.zip
python3 -m http.server -d web 8000   # poi ?selftest=1 per il sintetico
```
