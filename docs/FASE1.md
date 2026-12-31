# SF2HDweb — Fase 1: risultati (2026-12-31)

## Fatto e verificato ✅

### 1. Lista sorgenti minima + registry ridotto
`tools/build-fase1.sh` compila 70 sorgenti: burn core, driver Capcom
(cps/d_cps1/d_cps2/qs/ps/ctv/kabuki...), CPU m68k (m68kops generato) e z80
(+daisy/ctc/pio), audio ym2151/msm6295/msm5205/ym2203/fm/ymdeltat/dac/ay8910,
devices eeprom/timekpr, minizip, core SF2HD, glue web, frontend headless.
Registry generato `driverlist.h`: **676 driver solo Capcom**, niente altri
sistemi. Shim `tchar.h` minimale nostro (niente Win32/SDL).

### 2. Frontend headless Linux
`src/headless/main.cpp` → `work/build-fase1/sf2hdweb-headless` (5,0 MB).
- Trova `sf2ce` (920513 World), elenca le **28 ROM richieste** con nome,
  dimensione e CRC.
- Senza ROM: messaggio pulito, **exit 2**. Zip senza ROM vere: **exit 4**
  con elenco ROM mancanti. ROM mai cercata/scaricata.
- Con ROM locale dell'utente (`--rom /path/sf2ce.zip`): `BurnExtLoadRom`
  legge le entry dallo zip (minizip, nomi aka, case-insensitive), input
  digitali collegati con pattern sintetico deterministico (coin/start/
  direzioni/pugno), framebuffer 384×224 BGRA + audio 48 kHz, hash FNV-1a
  cumulativo di framebuffer e audio ogni 120 frame, `--dump-frame` raw.
  **Non verificato con ROM vera** (non ne abbiamo una lecita in locale):
  hash e frame reali restano da confermare con lo zip di Francesco.

### 3. Glue SF2HD senza Win32
`src/glue/sf2hd_glue_web.{h,cpp}`: `host_api` completo su filesystem
(read_file/read_blob/read_range/log/progress; load_rgba/image_size null
headless, in browser li darà createImageBitmap), config JSON con default
(base_dir, language, light, music, residency) al posto di INI/registro/
GetModuleFileNameW. `src/glue/stubs.cpp`: hook SF2HD/musica/Lua/netplay
inerti e documentati (Fase 2/5/6 li collegano), percorsi app vuoti.
Il compositor SF2HD viene costruito e configurato (residency) nel frontend.

### 4. Build WASM completa + pagina browser minima
- Emscripten: `web/sf2hdweb.wasm` **3,3 MB** + `sf2hdweb.js` (MODULARIZE,
  SIMD128, zlib, FS/callMain esportati). Verificato in Node: il modulo
  carica, elenca driver e ROM, esce pulito senza ROM.
- `web/index.html`: drag&drop/clic per `sf2ce.zip` locale, SHA-256 mostrato,
  zip scritto in MEMFS, esecuzione batch 600 frame, framebuffer nativo su
  canvas 384×224. Niente upload. Non verificata con ROM vera (vedi sopra).

## Non ancora fatto (onestà)
- Loop interattivo 60 Hz browser con input tastiera/gamepad e AudioWorklet:
  la pagina Fase 1 è batch deterministico, base per golden test.
- Save state, OPFS persistente, verifica CRC per-ROM in UI (il driver la fa
  già in init; la pagina mostra SHA-256 dello zip).
- Renderer WebGPU nativo (canvas 2D per ora), glue HD collegato ai frame
  (hook ancora no-op): è Fase 2.
- Frame/hash reali senza ROM dell'utente: blocco dichiarato, non aggirato.

## Riproduzione
```bash
# prerequisiti: work/fbneo-sf2hd e work/emsdk come da docs/FASE0.md
bash tools/build-fase1.sh
./work/build-fase1/sf2hdweb-headless                 # elenco ROM, exit 2
./work/build-fase1/sf2hdweb-headless --rom ~/sf2ce.zip --frames 600
python3 -m http.server -d web 8000                   # pagina browser
```
