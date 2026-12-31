# Verifica con ROM e pacchetto veri (locale)

Data: 2026-12-31. ROM `sf2ce.zip` e pacchetto SF2HD forniti/importati
localmente dall'utente: nessun file ROM/asset e' stato copiato in repo o
online. Qui solo esiti, hash di frame e descrizioni.

## Bug trovati e corretti

1. **Crash `free(): invalid pointer` (exit 134) dopo il primo frame.**
   Causa: buffer audio allocato per `48000/60 = 800` campioni, ma
   `BurnDrvInit` ricalcola `nBurnSoundLen` dagli FPS reali di sf2ce:
   805 campioni. Il driver scriveva fuori buffer e corrompeva l'heap.
   Fix: capacita' audio `rate/30` e margine framebuffer in headless e
   bridge WASM.
2. **Frame tutto bianco (0xff).** Causa: `BurnHighCol` mai impostata,
   restava il filler FBNeo che restituisce `~0` per ogni colore.
   Fix: conversione RGB24 impostata prima di `BurnDrvInit`.
3. **Input sintetici/browser mai arrivati al gioco.**
   `BurnInputInfo.pVal` punta gia' alle variabili del driver; il codice
   assegnava il puntatore su una copia locale. Fix: conservare e scrivere
   il puntatore del driver (DIP/reset esclusi).
4. **Nessun arte HD caricata.** Il core rifiuta ogni pack se
   `host_api.load_rgba` e' null. Fix: decoder PNG libpng
   (`load_rgba`/`image_size`) nel glue, nativo e WASM (`USE_LIBPNG`).
5. **WASM abortiva all'avvio** per thread di residency spawnati dal
   compositor dummy in `main` (niente pthread su GitHub Pages).
   Fix: rimosso il compositor dummy; il compositor vero usa residency
   sincrona. Corretto anche `nBurnPitch` finito in un commento nel bridge
   (framebuffer WASM nullo).

## Esiti verificati

- Headless nativo, ROM locale, 3600 frame deterministici
  (coin/start tenuti, poi destra/pugno): exit 0,
  `hash_fb=3e3f448a78b5d5fc`, `hash_audio=f1be9a7fc2365283`.
  Frame 600: intro con INSERT COIN; frame 1800: titolo Champion Edition;
  frame 3600: partita vera Ken vs Guile, stage Guile, timer 74, 145 colori.
- HD locale con pacchetto completo: catalogo caricato, 3600 frame,
  hook 3600, composti 3599, **presentati/GPU 2639**, ultimo frame
  36 comandi / 130 rect, ragioni attori 0/0, lista serializzata 59.764 byte.
- WASM in Node: import ROM in MEMFS, init rc=0, 3600 step, hash frame
  diversi a ogni checkpoint, frame finale partita Ken vs Guile
  (142 colori), exit pulito.
- Pagina locale in Chromium headless: modulo WASM pronto, renderer
  Canvas2D (headless senza WebGPU), selftest ok.
- Regressioni `test-fase2..6`: TUTTI OK.

## Resta da verificare nel browser dell'utente

Resa WebGPU/WGSL su GPU vera, import completo pacchetto via OPFS,
audio reale, partita online P2P vera tra due reti.
