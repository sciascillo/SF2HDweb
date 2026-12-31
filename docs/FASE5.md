# SF2HDweb — Fase 5: training mode (2026-12-31)

Ispezione preliminare (locale, privata): il pacchetto SF2HD contiene 50
script Lua training (moduli dummy/hitbox/recording/trial/menu, combo per
personaggio) e il glue `sf2hd_lua*.h`; l'API e' quella FBNeo classica
(`memory.*`, `gui.*`, `emu.*`, `input/joypad`, `bit.*`). Nessuno script
dell'autore e' stato copiato nel repo: la sandbox espone un sottoinsieme
compatibile, gli script li carica l'utente dal proprio pacchetto locale.

## Fatto e verificato ✅

### 1. Sandbox Lua WASM (`src/training/lua_sandbox.c`, `tools/build-fase5.sh`)
- **Lua 5.1.4** (stessa versione dell'albero FBNeo, licenza MIT) compilato
  in modulo WASM standalone separato dall'emulatore: `web/lua-sandbox.wasm`
  172 KB (build con Emscripten, longjmp via Wasm EH).
- Librerie caricate: solo base/table/string/math. **Niente io/os/package/
  debug**, rimossi `dofile/loadfile/loadstring/load/require/module`:
  nessuno script puo' toccare rete o file.
- **Budget istruzioni** per load/frame (hook count, default 2M): un loop
  infinito viene fermato con errore Lua, non blocca la pagina.
- API compatibile FBNeo: `memory.readbyte/word/long(+signed/unsigned)`,
  `memory.writebyte/word/long` (ritorna false se l'host nega),
  `gui.box/line/text` (+ alias draw*), `emu.framecount/message`, `print`,
  `input.get/joypad.get`, `bit.band/bor/bxor/bnot/lshift/rshift/arshift`,
  `training.onframe(fn)`.

### 2. Memoria controllata (`web/training.js` MemoryBus)
- Regioni con base/dimensione/writable; letture big-endian (68k);
  scritture solo in regioni writable e, opzionalmente, solo dentro
  intervalli `allowWrite`. Fuori regione: lettura = errore Lua,
  scrittura = false.
- Per ora il bus e' sintetico (ROM 0x0 + workram 0xFF0000): il glue WASM
  dell'emulatore non espone ancora la RAM CPS1 vera. Quando la espone,
  basta sostituire le regioni con puntatori alla heap del modulo emu:
  API Lua e strumenti restano identici.

### 3. Strumenti training (`web/training.js`)
- **Hitbox viewer**: box push/hurt/hit/throw colorate su canvas overlay
  1536x896; lettura da RAM via descrittore (base/stride/campi) pronto per
  le struct giocatore vere, testato su dati sintetici.
- **Frame data**: startup/active/recovery/total/advantage da osservazione
  (input, stato, stun) per frame.
- **Input display**: storico direzioni+pulsanti con frame, disegnato su
  overlay.
- **Dummy configurabile**: off/stand/crouch/jump/block/block-low/
  walk-forward/walk-back, parata reattiva allo stato attaccante, facing.
- **Registrazione/riproduzione**: RLE JSON esportabile/importabile
  (`sf2hdweb-recording-v1`), hash FNV-1a deterministico verificato al
  caricamento, riproduzione frame-accurata che sostituisce gli input.
- **Combo trial**: passi con bitmask richiesta e finestra in frame,
  stati running/done/failed; trial campione originale incluso.
- **Script campione originale** nel pannello (barra HP da RAM + testo),
  caricamento script `.lua` locale dell'utente nella sandbox.

### 4. Integrazione launcher/loop
- Pannello Training nella pagina principale (sotto il launcher Fase 4):
  toggle hitbox/input/frame-data, dummy, vita/tempo infiniti (flag
  persistiti, applicazione via RAM quando il glue la espone), script,
  trial, registra/riproduci/esporta/importa.
- Impostazioni persistenti `sf2hdweb-training-v1` in localStorage.
- Nel loop 60Hz: `TrainingSession.transform(p1,p2)` applica
  playback/dummy/recorder/trial/frame-data/sandbox prima di
  `sf2web_step`; overlay disegnato dopo `presentFrame`.
  Training disattivato = passthrough totale.

### Test eseguiti
- `bash tools/build-fase5.sh`: build WASM + test nativo C
  (`tests/test_sandbox_native.c`, 14 controlli) **TUTTI OK**.
- `node tests/test-fase5.mjs`: **TUTTI OK** — bus regioni/allowWrite,
  sandbox WASM (API, divieti, budget, onframe gui da RAM), hitbox
  sintetiche, frame data (startup 3/active 2/recovery 5), input display,
  dummy tutti i modi, record/playback 600 frame hash `b63ff0c5`
  deterministico e rifiuto hash corrotto, trial done/failed,
  persistenza, sessione integrata.
- Regressioni: `test-fase4.mjs` e `test-fase3.mjs` TUTTI OK.
- Chromium headless: pagina carica, pannello montato,
  `?fase5test=1` → `{"panel":true,"p1":16,"p2dummy":0,"gui":2,"ok":true}`
  (script campione in sandbox, dummy stand sostituisce P2).

## Non ancora fatto (onesta')
- RAM CPS1 vera dal glue emu: hitbox/frame-data/vita-tempo infiniti e gli
  script training originali dell'utente girano per ora su bus sintetico;
  servono export RAM + mapping struct sf2ce (indirizzi da verificare con
  ROM vera di Francesco).
- Compatibilita' completa con i 50 script originali: mancano eventuali
  API FBNeo extra (`savestate.*`, `movie.*`, `gui.drawimage`, registrazione
  callback `emu.registerbefore/after`); da aggiungere guidati dagli errori
  reali caricando gli script dal pacchetto locale.
- Wasm EH (longjmp) richiede browser moderni (Chrome/Edge/Firefox recenti;
  Safari da verificare): fallback futuro build con invoke JS o Lua 5.4
  con errori C++.
- Combo trial veri per personaggio: arrivano dagli script/dati locali
  dell'utente, nel repo c'e' solo il trial campione originale.

## Riproduzione
```bash
bash tools/build-fase5.sh        # wasm sandbox + test nativo
node tests/test-fase5.mjs
python3 -m http.server -d web 8000   # poi ?fase5test=1
```
