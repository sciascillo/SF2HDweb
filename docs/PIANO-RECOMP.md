# SF2HD — Piano tecnico di recomp completo in browser

Data: 2026-12-31 · Base: SF2HD v1.0.6 scaricato e ispezionato localmente
Obiettivo: stessa esperienza della versione Windows (emulazione CPS1 fedele,
grafica HD 4x, luci dinamiche, musica nuova, menu/selezione/VS/globo,
training), eseguita interamente nel browser.

## 0. Verdetto in una riga

Si fa, e l'architettura originale ci aiuta più del previsto: il core SF2HD è
già separato in **decidere** (lista di comandi di disegno per frame) e
**pintare** (esecutore CPU o GPU). Noi sostituiamo l'esecutore DirectX9 con un
renderer **WebGPU/WGSL custom** e compiliamo emulatore + core in
**WebAssembly**. Niente motore generico (Phaser/Babylon/Three): sarebbe un
livello in più tra l'emulatore e la GPU.

Stack scelto:

| Strato | Tecnologia |
|---|---|
| Emulazione + core HD | C++ esistente → WASM (Emscripten, -O3, SIMD128) |
| Renderer | WebGPU nativo, shader WGSL, fallback WebGL2 semplificato |
| UI/menu | DOM + Canvas overlay per launcher/settings; HUD e schermate di gioco nel renderer GPU |
| Audio | AudioWorklet (mix emulato + MP3), decodifica MP3 del browser |
| Input | Keyboard + Gamepad API, polling sincronizzato al frame |
| Asset | Pak originali importati dall'utente o streaming privato; cache OPFS |
| ROM | Solo locale: drag&drop dell'utente, hash verificato, mai caricata |
| Online (fase tardiva) | WebRTC DataChannel + rollback, al posto di GGPO/Fightcade |
| Hosting | Statico con header COOP/COEP (Cloudflare Pages/Netlify/server proprio). GitHub Pages **non** basta se vogliamo thread/SharedArrayBuffer |

## 1. Che cosa abbiamo in mano (fatti verificati)

- Zip 1,34 GB, 3.210 file, 1,65 GB decompressi. ROM non inclusa.
- `fcadefbneo.exe` (32,5 MB): FinalBurn Neo modificato. `SF2HD.exe` (1,2 MB): launcher.
- **Sorgenti delle modifiche inclusi** (`licencias/fbneo/cambios/`): diff da
  1,5 MB su 80 file, ~14.000 righe aggiunte e solo 26 rimosse; progetto
  Visual Studio 2015 (toolset v140, Windows 8.1, DirectX9/DirectSound/
  DirectInput/GGPO). Licenza FBNeo: non commerciale, modifiche pubbliche,
  niente ROM, niente donazioni.
- **Core HD portabile** (`src/sf2hd/core/`): C++ con `host_api` a callback
  (lettura file, range read dei pak, decode RGBA, log, progress). Nessuna API
  Windows nel core; `windows.h` compare solo in `sf2hd_fbneo.cpp` e
  `sf2hd_music.cpp`.
- **Seam di rendering già pronto** (`sf2hd_cmd.h`): `frame_cmds` è una lista
  pura per frame (canvas HD 1536×896 = 384×224 a 4x), comandi
  IMAGE/NATIVE/SHADE, rettangoli, flip, livelli di luminosità CPS1, materiali
  e normal map per la luce, pass separati per mondo/HUD, buffer `aux`
  (materiali+normali) e `behind` (riflessi planari). L'esecutore GPU attuale
  è `sf2hd_paint_gpu.h` + `sf2hd_store_gpu.h` (D3D9/DXGI): è il pezzo da
  riscrivere in WGSL, non da inventare.
- **Residenza asset già progettata**: modalità per-combattimento (solo i due
  personaggi + stage, caricamento in thread separato, arte pendente → si
  dipinge l'originale), range read dei pak, statistiche di memoria.
- **Asset**: 62 pak SF2HDPAK (~750 MB; formato documentato in `sf2pak.h`,
  codec QOI/LZ4/raw BGRA, CRC, delta per palette alternative; decoder Python
  di verifica già scritto e CRC confermati), 1.680 PNG, 781 JSON (370
  `pack.json`, 10.409 pose), catalogo binario 41 MB, cache luci 341 MB,
  29 MP3 (89 MB), shader HLSL/FX, DDS per globo e griglia selezione.
  Manifest: 10.060 texture, scala 4x. Pak `siempre` 112 MB sempre residente;
  personaggio 17–38 MB; stage 13–26 MB.
- **Sottosistemi extra**: launcher con poster/logo/font Barlow (OFL),
  selezione honeycomb (atlante DDS 2048×2048), VS con busti+maschere+occhi,
  globo 3D (DDS+HLSL), training in Lua (~50 file, hitbox/frame data da
  memoria emulata), musica con hook di sincronizzazione e salvataggio di
  stato per netplay già presenti (`Sf2MusicNetSave/Load`).

## 2. Architettura target

```
┌──────────────────────────── Browser ────────────────────────────┐
│  UI DOM (launcher, settings, import ROM/pak, loading)           │
│        │                                                        │
│  Main thread ── input (kbd/gamepad) ──► frame scheduler 60Hz    │
│        │                                                        │
│  Worker WASM: FBNeo CPS1 + core SF2HD (decide)                  │
│        │  frame_cmds (buffer condiviso o transferable)          │
│        ▼                                                        │
│  Renderer WebGPU (pinta):                                       │
│    pass scena → pass luci (aux normali/materiali) → FX compute  │
│    → pass HUD → post (CRT/bloom/scaling) → canvas               │
│  AudioWorklet: mix YM2151/OKI + MP3, resampling, limiter        │
│  Asset service: OPFS/IndexedDB, pak range-read, decode worker   │
│    (QOI/LZ4 in WASM) → upload texture, cache LRU GPU            │
└─────────────────────────────────────────────────────────────────┘
```

Decisioni chiave:

1. **Niente frontend Win32.** Si tengono `src/burn` (core FBNeo, driver CPS),
   `src/cpu`, `src/sf2hd` e si butta `src/burner/win32` + `src/intf/*/win32`.
   Questo elimina la maggior parte dei conflitti col diff e delle dipendenze
   (DirectX, DirectSound, DirectInput, GGPO, D3DX).
2. **Upstream da identificare.** Primo cancello tecnico: trovare la versione/
   commit FBNeo su cui il diff è stato fatto (il core libretro di FBNeo è il
   riferimento per build non-Win32). Se il diff non si applica pulito, si
   trapiantano i file `src/sf2hd` e le modifiche CPS a mano: sono ~14k righe,
   quasi tutte additive.
3. **Thread**: con COOP/COEP si usano pthread Emscripten + SharedArrayBuffer
   (emulazione e caricamento asset fuori dal main thread). Senza header
   (GitHub Pages) si ripiega su worker + messaggi e caricamento a chunk:
   fattibile ma con più latenza di caricamento. Raccomandato hosting con header.
4. **Determinismo**: `frame_cmds` è funzione pura del frame e il core è già
   pensato per rollback; mantenere questa proprietà è requisito per replay,
   test golden e futuro online.

## 3. Fasi

### Fase 0 — Fondamenta e cancelli (1–2 settimane)
- Identificare upstream FBNeo e applicare il diff; build nativa Linux del
  solo core CPS1+SF2HD con frontend testuale/headless.
- Harness di test senza ROM pubblica: input replay sintetici, hash di
  `frame_cmds`, confronto col painter CPU come riferimento dorato.
- Decisione distribuzione: codice pubblico non commerciale con licenza FBNeo;
  ROM e asset **mai** nel repo. Import locale o hosting privato degli asset.
- **Cancello**: il core compila fuori da Windows e produce frame_cmds stabili.

### Fase 1 — Emulatore in browser, grafica nativa (2–4 settimane)
- Build Emscripten del core CPS1 (68000, Z80, YM2151, OKI), rimozione
  dipendenze Win32 residue, shim per file system (MEMFS + OPFS).
- Import ROM locale con verifica hash (sf2ce World 920513), salvataggio
  opzionale in OPFS con consenso.
- Renderer WebGPU minimo: framebuffer nativo 384×224 scalato, palette,
  aspect 4:3/16:9, scanline/CRT base. AudioWorklet con mix emulato.
- Input tastiera/gamepad con rimappatura, fullscreen, pausa, save state.
- **Risultato**: SF2CE giocabile in browser a grafica originale. È la base
  solida su cui innestare l'HD; se ci fermassimo qui, è già un emulatore web.

### Fase 2 — Renderer HD WebGPU (4–8 settimane)
- Port di `sf2hd_paint_gpu`/`sf2hd_store_gpu` a WGSL: esecutore `frame_cmds`
  con quad instanziati raggruppati per texture, rettangoli con flip e
  livelli CPS1 in shader, comandi NATIVE/SHADE, pass mondo/HUD.
- Texture store GPU: upload da decode QOI/LZ4 (worker WASM), cache LRU con
  budget VRAM configurabile, residenza per-combattimento riusando la logica
  esistente, placeholder nativo finché l'arte è pendente.
- Luci dinamiche: buffer aux (normali/materiali), pass di illuminazione,
  riflessi planari dal buffer `behind`, shader HLSL di stage tradotti a mano
  in WGSL (sono 16 file, piccoli).
- Palette alternative e tint in shader/compute invece che texture duplicate.
- Fallback WebGL2: stesso esecutore senza compute e con luci ridotte.
- **Risultato**: combattimento HD completo, Ryu vs Ken su uno stage, poi
  tutti i personaggi/stage via streaming pak.

### Fase 3 — Asset pipeline e prestazioni (2–4 settimane, in parallelo)
- Il problema vero: 1,65 GB. Tre leve, in ordine:
  1. **Import locale una tantum** dello zip in OPFS (quota e persistenza da
     richiedere esplicitamente); poi range-read dei pak come su disco.
  2. **Streaming privato per pak**: `siempre` + 2 personaggi + 1 stage ≈
     180–220 MB al primo combattimento, poi cache. Troppo per un primo
     caricamento “da link”, ok per uso personale.
  3. **Ricompilazione asset** (consigliata per qualsiasi distribuzione):
     texture pak → atlanti KTX2/Basis (ETC1S per sfondi, UASTC/BC7 per
     personaggi), deduplica pose alt/correzioni via catalogo, mipmaps,
     JSON → formato binario. Stima prudente: 4–8× più leggero in download e
     VRAM, da verificare su un personaggio campione prima di impegnarsi.
- Budget: primo frame giocabile < 30 s su banda media con asset in cache;
  VRAM texture ≤ 512 MB desktop, ≤ 256 MB mobile; frame CPU+GPU < 12 ms a
  1080p su GPU integrata recente; nessun hitch di decode sul main thread.
- Cache luci `.bin` (341 MB): valutare rigenerazione in compute shader o
  compressione; non spedire così com'è.

### Fase 4 — Schermate e UI complete (3–6 settimane)
- Launcher/menu in DOM con poster, logo, font Barlow; settings
  (grafica/luci/musica/difficoltà CPU/lingua) persistite.
- Selezione honeycomb dall'atlante DDS convertito, cella random, cursori
  1P/2P; schermata VS con busti, maschere e occhi animati; mappa e globo 3D
  (mesh + texture DDS → WebGPU, shader globo tradotto).
- Opening/title, continue, ranking, crediti, finali: sono già texture nei
  pak, serve la logica di presentazione dei moduli `sf2hd_*_draw` riscritta
  sul nuovo esecutore.
- Musica MP3 con sincronizzazione agli eventi (hook esistenti), versione
  “critica” a vita bassa, scelta musica nuova/originale.
- Localizzazione: riusare le tabelle esistenti; italiano da aggiungere.

### Fase 5 — Training mode (2–4 settimane)
- Lua compilato in WASM (o Fengari se le prestazioni bastano: da misurare),
  sandbox senza accesso a rete/file, API di memoria emulata come l'originale.
- UI training sul renderer/DOM, hitbox overlay, combo trial, registrazioni
  salvate in OPFS ed esportabili.

### Fase 6 — Online (opzionale, 4–8 settimane)
- Niente Fightcade (emulatori modificati non approvati): WebRTC DataChannel
  diretto o via relay, rollback con save/load di stato FBNeo e musica,
  matchmaking minimale con codice stanza. Latenza e NAT sono il rischio vero,
  non la grafica.

## 4. Test e qualità

- **Golden frame**: stessi input replay → hash `frame_cmds` e confronto
  pixel col painter CPU (tolleranza zero su comandi, piccola su shader).
- **Regressione pose**: copertura dei `reason` del core (arte pendente,
  palette, ambiguità) su replay di tutti i personaggi/stage.
- **Prestazioni**: profili su Chrome/Edge, Safari 26+, Firefox Windows;
  dispositivi reali mobile; budget frame e VRAM sopra.
- **Robustezza import**: validazione zip/pak (path traversal, decompression
  bomb, CRC), ROM con hash errato rifiutata con messaggio chiaro.
- **Accessibilità**: rimappatura completa, opzioni luci/CRT disattivabili,
  riduzione flash.

## 5. Rischi principali

| Rischio | Impatto | Mitigazione |
|---|---|---|
| Upstream FBNeo non identificabile / diff non applicabile | Ritardo Fase 0–1 | Trapianto manuale file sf2hd + modifiche CPS; il diff è quasi tutto additivo |
| Peso asset 1,65 GB | Caricamento/VRAM | Import locale, streaming per pak, ricompilazione KTX2 |
| WebGPU non universale (Linux/Android vecchi) | Pubblico ridotto | Fallback WebGL2 con luci ridotte |
| Thread/SharedArrayBuffer e header COOP/COEP | Hosting vincolato | Cloudflare Pages/Netlify; ripiego worker+messaggi |
| Diritti Capcom/autore sugli asset | Distribuzione pubblica | Solo codice pubblico; ROM/asset dell'utente o privati; niente vendita/donazioni (licenza FBNeo) |
| Shader HLSL e luci da tradurre | Fedeltà visiva | Traduzione manuale guidata da golden frame; sono pochi file |
| Lua training | Prestazioni/sandbox | Lua WASM, API ristretta, test su trial esistenti |
| Online WebRTC | Latenza/NAT | Fase separata e opzionale, relay di riserva |

## 6. Stime

- **Prova di fattibilità** (Fase 0 + inizio 1): 2–4 settimane.
- **MVP giocabile HD** (Fasi 1–3, un combattimento completo): 2–4 mesi.
- **Recomp completo fedele** (Fasi 1–5): 6–12 mesi per una persona esperta
  con assistenza AI continuativa; 4–7 mesi in due/tre persone.
- **Online**: +1–2 mesi, da valutare dopo.

Stime con incertezza alta finché la Fase 0 non chiude il cancello upstream:
è lì che si scopre se è un porting o un trapianto.

## 7. Primo passo consigliato

Fase 0 ridotta a esperimento: identificare l'upstream FBNeo, compilare il
core CPS1+SF2HD fuori da Windows in headless e produrre i primi `frame_cmds`
da un replay. Se quel cancello passa, il resto è ingegneria nota: renderer
WGSL, streaming asset e UI. Se non passa, si ripiega sul prototipo Phaser
privato o sullo studio tecnico per Akiba, senza aver buttato mesi.
