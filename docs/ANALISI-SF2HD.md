# SF2HD v1.0.6 — analisi per recompiling / base browser

Data: 2026-12-31
Fonte: reel Facebook segnalato da Francesco, cartella Mega pubblica collegata nel post.
Download locale: `download/SF2HD-v1.0.6.zip` (1.340.526.297 byte)
SHA-256: `32fec93b6a5e2dc3701809acc4113a509ab6e653e4b74b60989a645a1c62a7de`
Trailer non scaricati. ROM non inclusa e non cercata. Eseguibili non lanciati.

## Che cos'è

- Fan project Windows 10/11 64-bit: Street Fighter II' Champion Edition con grafica HD,
  illuminazione dinamica, musica nuova e training mode.
- Non è un motore nuovo: è **FinalBurn Neo modificato** (`fcadefbneo.exe`, 34 MB)
  più un launcher (`SF2HD.exe`, 1,3 MB). La logica di gioco resta quella della ROM
  arcade `sf2ce.zip`, che l'utente deve fornire.
- Zip: 3.210 voci, 1,65 GB decompressi.

## Contenuto utile

- **Codice sorgente delle modifiche incluso** in `licencias/fbneo/cambios/`:
  diff da 1,5 MB, file modificati FBNeo, progetto Visual Studio 2015 e tutto il
  modulo `src/sf2hd/` (core ~298 KB, integrazione FBNeo ~204 KB, GPU/luci/FX,
  musica, training, select/VS/globo). Licenza FBNeo: uso/modifica/distribuzione
  liberi ma **non commerciale**, modifiche da pubblicare, niente ROM, niente donazioni.
- **Asset HD**: 62 file `.sf2hdpak` (751 MB circa: 35 in `paks/` 693 MB +
  27 guide in `guias/` 57,5 MB), 1.680 PNG sciolti (228 MB, soprattutto stage/UI/crediti),
  781 JSON (70 MB), 29 MP3 (89 MB, temi stage + versioni "critiche"), shader HLSL/FX,
  cache mappe di luce `.bin` (341 MB), catalogo `catalog-v20.bin` (41 MB).
- Pak per personaggio (Ryu 24 MB, Ken 25 MB, Chun-Li 32 MB, Honda 38 MB, ecc.),
  15 pak stage `escenario-0..14`, pak `siempre` da 112 MB sempre caricato.
- Manifest: 10.060 texture, 488 documenti, scala HD 4x. Nota: il manifest elenca
  8 pak `-alt` non presenti nello zip (le palette alternative sono gestite anche
  con texture DELTA e pack di correzione sciolti).

## Formato pak: verificato

`sf2pak.h` documenta il formato SF2HDPAK v1, header-only C++11 portabile:
indice con nomi, codec raw/LZ4/QOI, pixel BGRA, CRC32, delta per palette alt,
lettura selettiva del solo indice. Ho scritto un decoder Python indipendente e
verificato i CRC delle prime 30 texture di Ryu, Ken, stage 0 e `siempre`:
tutti corretti, codec QOI. Le texture personaggio sono pose intere ritagliate
(es. ~250x380, canvas fino a ~640-756 px), con `pack.json` che mappa ogni posa
(texture, origine HD, flip, comandi di disegno CPS) — 370 pack.json, 10.409 pose
dichiarate (con duplicati alt/correzioni da risolvere tramite catalogo).

## Strade possibili

### A. Recompiling vero → porting browser WASM (fedele, pesante)
FBNeo upstream + diff SF2HD, compilato con Emscripten; frontend Win32/DirectX9/
DirectSound/DirectInput/GGPO da sostituire con WebGL2/WebGPU, WebAudio,
Gamepad API, niente online o WebRTC; Lua training da ricompilare in WASM.
Asset caricati a richiesta per personaggio/stage (il formato pak lo prevede),
ROM fornita dall'utente in locale. Lavoro da settimane/mesi, 1,65 GB di asset
non ospitabili su GitHub Pages; distribuzione pubblica problematica per asset
Capcom/autore anche senza ROM.

### B. Base per picchiaduro browser originale, stile Akiba (pratica)
Decodificare i pak in atlanti WebP/PNG, usare pose/origini dei pack.json e
costruire motore proprio in Phaser (stati, hitbox, IA come Akiba Brawlers).
Ostacolo vero: le pose sono firme di comandi CPS, non animazioni nominate
(idle/walk/punch...): la mappatura semantica va ricostruita a mano per
personaggio, aiutandosi con nomi cartelle e training Lua (hitbox/frame data
letti dalla memoria emulata). Prototipo privato Ryu vs Ken su uno stage:
fattibile. Pubblicazione con asset/personaggi Street Fighter: no, servirebbe
sostituire tutto con asset originali (come Akiba) o permesso degli autori.

### C. Solo studio tecnico
Inventario asset, decoder pak JS, contact sheet locali per capire pose e
pipeline HD, poi applicare la tecnica (texture replacement 4x, luci, pak
selettivi) ad Akiba Brawlers con asset nostri.

## Raccomandazione

B come prototipo **privato e locale** per giudicare resa e mappatura pose,
oppure C se l'obiettivo è migliorare Akiba. A solo se si vuole davvero
l'emulatore HD nel browser con ROM propria, accettando tempi lunghi e
distribuzione limitata.
