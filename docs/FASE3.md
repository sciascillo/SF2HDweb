# SF2HDweb — Fase 3: asset e prestazioni (2026-12-31)

## Fatto e verificato ✅

### 1. Import persistente OPFS/IndexedDB (`web/storage.js`, `web/zip.js`)
- Import del pacchetto locale dell'utente da **zip** (drag&drop/clic) o
  **cartella**: lettore ZIP proprio (store+deflate via
  `DecompressionStream`), guardie path traversal / entry cifrate / tetto
  decompresso / rapporto anti-bomb, CRC32 per entry. Solo la parte
  `sf2hd/` entra nello storage: exe e launcher vengono scartati.
- Persistenza **OPFS** primaria, **IndexedDB** di ripiego; richiesta
  `storage.persist()` best effort con timeout, quota mostrata in UI.
- **Manifest** (`manifest.json` nello storage): path, dimensione,
  SHA-256 opzionale, totali, conteggio pak. A ogni avvio verifica
  leggera (manifest coerente + esistenza/dimensione di ogni file, hash
  completo su richiesta). Niente upload: tutto resta nel browser.
- UI in `web/index.html`: importa zip/cartella, verifica, cancella,
  selettori P1/P2/stage, prefetch, monta combattimento, statistiche.
- **Montaggio selettivo in MEMFS**: dal pacchetto persistente entrano in
  memoria WASM solo `siempre` + 2 personaggi + stage + ini/catalogo/JSON,
  non l'intero 1,65 GB.

### 2. Streaming pak in Web Worker (`web/pak-worker.js`, `web/pak-client.js`, `web/pak-service.js`)
- Il worker apre i pak da OPFS leggendo **solo head/indice**, poi
  range-read per singola texture; decode raw/LZ4/QOI/**DELTA** con CRC32
  fuori dal main thread. Se il backend è IndexedDB il client passa i Blob
  al worker (`provide`); se il worker non parte, lo stesso `PakService`
  gira sul main thread (fallback dichiarato, stesso codice testato).
- **Cache texture a budget** (`web/texture-cache.js`, default 256 MB):
  LRU in byte, pin per il combattimento corrente, rifiuto pulito delle
  texture che non entrano; cache anche lato client per evitare
  ritrasferimenti dal worker. Dedupe delle decode concorrenti.
- **Prefetch per-combattimento**: `siempre` + 2 personaggi (+ `-alt`
  opzionali, assenza tollerata) + stage, concorrenza limitata (4),
  progresso in UI, pin del set e spin del resto al cambio combattimento.
- DELTA verificato con **test sintetico** dedicato (pixel esatti della
  palette alternativa, CRC ok): nei pak campione reali provati in Fase 2
  non compariva.

### 3. Pipeline ricompilazione locale (`tools/repack-assets.mjs`, `web/jsonbin.js`)
- Deduplica texture per SHA-256 dei pixel, mipmaps box premoltiplicate,
  shelf-packing atlante per texture ≤256, catalogo binario compatto
  **S2JB** (stringhe internate, varint), contenitore `.s2rp` locale
  (gitignored: contiene asset dell'utente, mai versionato).
- **KTX2/Basis: non fattibile in questo ambiente** (nessun `toktx`/
  `basisu` installato). Il catalogo dichiara `codec: qoi-rgba8` e un
  campo `gpuFormat` per il futuro passaggio BC7/ETC1S senza cambiare
  formato. Alternativa implementata e misurata: QOI lossless + mip.
- **Misura onesta su pak locali privati** (solo numeri, asset mai nel
  repo): ryu+ken+escenario-0 = 662 texture, 650 uniche (12 duplicate),
  211,6 MB pixel, 63,4 MB nei pak originali; repack QOI+mip = 142,4 MB.
  Solo ryu: pixel 78,4 MB, pak originale 23,3 MB, QOI 39,5 MB, deflate
  29,8 MB. **Conclusione: il codec originale del pak batte QOI e deflate;
  ricompilare i blob non conviene.** La pipeline resta utile per
  catalogo/deduplica/atlante/mip e come base KTX2; lo streaming usa i
  pak originali.
- JSON binario su un `pack.json` reale locale: 156.060 → 35.152 byte
  (rapporto 0,225). Sul sintetico da 500 pose: 43.791 → 13.312 (0,304).

### 4. Misure (`tests/bench-fase3.mjs`, sintetico, questa macchina)
Texture generate deterministicamente, Node 24:

| Misura | Risultato |
|---|---|
| decode raw 40×256² (10 MB pixel) | 62,5 ms · 160 MB/s |
| decode LZ4 (literal sintetico) | 88,2 ms · 113 MB/s |
| decode QOI | 146,7 ms · 68 MB/s |
| decode DELTA su base QOI | 246,6 ms · 39,5 MB/s |
| prefetch combattimento 4 pak × 60 tex 128² | 240 tex in 200,8 ms, cache 15 MB, 248 range-read / 15,7 MB |
| 60 cache hit | 0,31 ms |
| draw call lista sintetica 620 cmd | 80 draw, 620 istanze, raggruppamento 0,124 ms/frame |
| jsonbin 500 pose | rapporto 0,304, encode 7,2 ms |
| memoria processo bench | RSS 232 MB, heap 42 MB |

`countDrawCalls` in `web/renderer.js` replica la regola di
raggruppamento del renderer WebGPU senza GPU, per regressioni headless.

### Test eseguiti
- `node tests/test-fase3.mjs`: **TUTTI OK** — pak sintetico
  raw/LZ4/QOI/DELTA+CRC, golden SHA-256 texture
  `2a034fe5…d5deee`, open selettivo (mai il pak intero), cache
  hit/budget/pin, prefetch combattimento + alt assente + mirror,
  jsonbin roundtrip, manifest/path/traversal, zip sintetico
  deflate+CRC, repack dedupe/mip/atlante/catalogo riletto.
- `node tests/test-fase2.mjs /tmp/list.bin`: TUTTI OK (regressione).
- Chromium headless (CDP, tempo reale): pagina carica, storage **OPFS**,
  pak via **worker**, `?fase3test=1` importa 2 file sintetici, verifica
  manifest ok, statistiche worker, clear ok:
  `{"storage":"OPFS","mode":"worker","verify":true,"files":2,"paks":1,"ok":true}`.
  `?selftest=1` Fase 2 ok (Canvas2D, 4 draw). WebGPU/WGSL ancora da
  verificare nel browser vero di Francesco.

## Non ancora fatto (onestà)
- Import completo del pacchetto vero (1,65 GB) e prefetch reale in
  browser: da provare con il pacchetto di Francesco; quota OPFS e tempi
  dipendono dal suo browser/disco. Hash SHA-256 completo in import è
  opzionale e non attivo di default (costo su 1,65 GB).
- KTX2/Basis veri (serve toolchain), upload GPU delle mip/atlanti dal
  repack, decode pak in WASM (il JS misurato basta per il prefetch;
  DELTA è il codec più lento: 39,5 MB/s sintetici).
- Residency con thread WASM (serve hosting COOP/COEP), fallback WebGL2
  dedicato, luci complete: restano Fase 4 come da roadmap.
- Nessun frame reale dichiarato: senza ROM vera dell'utente il percorso
  import→montaggio→frame HD completo resta da verificare con lui.

## Riproduzione
```bash
node tests/test-fase3.mjs
node tests/bench-fase3.mjs
node tools/repack-assets.mjs /tmp/combat.s2rp ~/pak/ryu.sf2hdpak ~/pak/ken.sf2hdpak
node tools/repack-assets.mjs --json /tmp/pack.s2jb   # legge pack.json accanto
python3 -m http.server -d web 8000   # poi ?fase3test=1 / ?selftest=1
```
