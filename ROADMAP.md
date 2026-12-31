# Roadmap SF2HDweb

Dettaglio in `docs/PIANO-RECOMP.md`. Stime: fattibilita' 2-4 settimane,
MVP HD 2-4 mesi, recomp fedele 6-12 mesi.

## Fase 0 — Fondamenta e cancelli (1-2 settimane)
- [x] Identificare upstream: fightcade-fbneo @ b986cb7f (2024-07-08), vedi docs/FASE0.md
- [x] Overlay archivos/ SF2HD sopra la base verificato
- [x] Core SF2HD + driver Capcom + CPU m68k/z80 compilano Linux e WASM (docs/FASE0.md)
- [x] Eseguibile headless linkato (burn core minimo + frontend testuale, docs/FASE1.md)
- [ ] Harness test: replay input, hash `frame_cmds`, golden frame CPU

## Fase 1 — Emulatore browser nativo (2-4 settimane)
- [x] Build Emscripten completa core CPS1 (wasm 3,3 MB), glue SF2HD senza Win32 (docs/FASE1.md)
- [x] Import ROM locale drag&drop con SHA-256, pagina browser minima canvas nativo
- [x] Loop interattivo 60 Hz, AudioWorklet, gamepad, save state (Fase 2)
- [x] OPFS persistente (Fase 3)
- [ ] Verifica con ROM vera dell'utente (hash/frame golden)

## Fase 2 — Renderer HD WebGPU (4-8 settimane)
- [x] Hook SF2HD reali + serializzazione `gpu_list` v1 (docs/FASE2.md)
- [x] Esecutore WGSL quad instanziati IMAGE/NATIVE/SHADE, canvas 1536x896
- [x] Texture store LRU id+gen, pak JS raw/LZ4/QOI/DELTA selettivi con CRC
- [x] Loop 60Hz tastiera/gamepad, AudioWorklet, save state BurnAreaScan
- [x] Fallback Canvas2D (verificato headless); WGSL da verificare su browser vero
- [x] Luci aux/behind/riflessi, tint guida->tabelle esatto (Fase 4; WGSL da verificare su GPU vera)
- [x] Decode pak in worker (Fase 3)
- [ ] Fallback WebGL2 dedicato

## Fase 3 — Asset e prestazioni (2-4 settimane)
- [x] Import zip/cartella in OPFS/IndexedDB con manifest, range-read pak (docs/FASE3.md)
- [x] Streaming per personaggio/stage: worker, cache a budget, prefetch combattimento
- [x] Deduplica, mip, atlante, JSON binari, catalogo compatto; KTX2/Basis rimandato (toolchain assente, misure in docs/FASE3.md)

## Fase 4 — Schermate e UI (3-6 settimane)
- [x] Launcher/settings persistenti, selezione honeycomb, VS, globo/mappa (docs/FASE4.md)
- [x] Opening, continue, ranking, finali, localizzazione launcher IT/EN/ES
- [x] Musica sincronizzata da file locali, versione critica, crossfade
- [ ] Verifica con ROM/pacchetto veri: texture siempre HUD/finali, ritagli colmena, hook musica da RAM, DIP difficolta'

## Fase 5 — Training (2-4 settimane)
- [x] Lua 5.1 WASM sandbox (niente io/os, budget istruzioni), API memory/gui/emu/input/bit (docs/FASE5.md)
- [x] Hitbox overlay, frame data, input display, dummy configurabile
- [x] Registrazioni RLE con hash deterministico, combo trial, pannello launcher
- [ ] RAM CPS1 vera dal glue + mapping struct sf2ce; compatibilita' script training originali dell'utente

## Fase 6 — Online opzionale (4-8 settimane)
- [x] WebRTC DataChannel P2P (inputs non affidabile + control affidabile), STUN configurabile (docs/FASE6.md)
- [x] Rollback deterministico: input delay, predizione, checksum/desync, resync host
- [x] Signaling manuale copia/incolla SDP (nessun server), lobby con config sincronizzata e ready
- [x] Spettatori via secondo peer dell'host, musica net save/load nello snapshot
- [ ] Verifica P2P vera tra due browser/reti; determinismo save state con ROM vera

## Chiusura
- [x] Fasi 0–6 completate nei limiti verificati dichiarati nei docs/FASE*.md
- [x] Verifica ROM/pacchetto veri in locale: partita e HD presentati (docs/VERIFICA-ROM.md)
- [ ] Verifica finale browser Francesco: WebGPU su GPU vera, OPFS completo, online vero
