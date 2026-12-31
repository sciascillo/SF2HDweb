# SF2HDweb — Fase 4: schermate e UI complete (2026-12-31)

## Fatto e verificato ✅

### 1. Launcher/settings DOM (`web/launcher.js`, `web/settings.js`)
- Pannello launcher nella pagina principale: schermate navigabili, canvas
  schermate 1536x896, pulsante Gioca collegato a selezione P1/P2 + loop.
- Impostazioni persistenti in `localStorage` (`sf2hdweb-settings-v1`):
  lingua IT/EN/ES con stringhe launcher tradotte, difficolta' CPU 1-8,
  musica nuova/originale/off, volumi musica/effetti/master, luci, riflessi,
  renderer auto/WebGPU/Canvas2D, rimappatura completa controlli P1/P2
  (clic sul pulsante + tasto; la mappa alimenta davvero `inputBits`).
- Import ROM/pacchetto restano i flussi Fase 1/3 (drag&drop, zip/cartella
  in OPFS/IndexedDB), ora anche con cartelle `seleccion/ versus/ globo/
  musica/ lanzador/` riconosciute in import (`web/storage.js`).
- Onesta': la difficolta' e' persistita ma non ancora applicata ai DIP
  (il glue WASM non li espone); lingua applicata al launcher, non ai testi
  in-game (quelli arrivano da ROM/pak).

### 2. Schermate (`web/screens.js`, `web/dds.js`)
- Macchina a stati completa: opening → selezione honeycomb 13 celle
  (12 + random, cursori 1P/2P, navigazione direzionale) → globo/mappa
  (proiezione ortografica, paesi, evidenza combattenti) → VS → fight →
  continue con countdown → ranking; vittoria → finale + ranking punteggi.
- Disegno Canvas2D con **segnaposto originali** (forme/testo a codice,
  nessun asset Capcom nel repo). Se l'utente ha importato il pacchetto,
  le immagini locali sostituiscono i segnaposto: poster/logo lanzador,
  `seleccion/colmena.dds`, busti/occhi versus, terra globo.
- Decoder **DDS DXT1/DXT5/RGBA32** puro (`web/dds.js`) per colmena/globo
  importati; immagini jpg/png via `createImageBitmap` dallo storage locale.
- Limiti dichiarati: atlante colmena importato disegnato intero (ritagli
  celle dal layout originale non ancora mappati), globo segnaposto 2D
  proiettato (mesh WebGPU della demo non integrata nel flusso principale),
  occhi VS non animati, finali/continue/ranking testuali senza le texture
  pak `siempre` (richiedono mapping nomi texture non ancora esposto).

### 3. Musica sincronizzata (`web/music.js`)
- Catalogo per nome file del pacchetto utente (`sf2hd/musica/*.mp3`):
  selezione, versus/mapa, temi stage, vittoria/continue/game over e
  **versioni critiche** per stage (23-34) rilevate dal catalogo originale.
- Riduttore eventi puro: schermata → traccia, fight(stage) → tema,
  lowhp → critica, nuovo round → tema normale, stop.
- Motore WebAudio: decode dai Blob dello storage locale, due deck con
  **crossfade**, cache buffer, volume da impostazioni, modalita'
  nuova/originale/off. Senza file importati: silenzio dichiarato in log
  (l'audio arcade resta disponibile in modalita' originale).
- Limite: hook eventi reali da RAM emulata (vita bassa/round/win) non
  ancora collegati: gli eventi partono da launcher/schermate; il riduttore
  e' pronto per gli hook del glue.

### 4. Luci aux/behind/riflessi + tint esatto (`web/renderer.js`)
- **Tint IMG_TINT esatto**: port intero di `tint_ps`/`tint_texture`
  (guida + base + tabelle 1024x128) in JS con cache 24 slot, usato da
  WebGPU e Canvas2D; prima era un'approssimazione sulla base.
- **Colore esatto**: formula righe originale `v*(15+2*level)/45`, tabella
  livelli, zona/256, desat intero luminanza (77,150,29) come funzioni
  pure testate (lo shader WGSL usa ancora le approssimazioni float
  equivalenti per level/desat: scarto massimo 1/255, dichiarato).
- **Pass aux WebGPU**: render target normali/materiali dedicato
  (semantica mark: normale da map, materiale in alfa), **pass behind**:
  scena senza comandi `keep` su target separato per i riflessi planari.
- Shader luci: direzionale + punto con attenuazione + speculare da aux,
  riflesso planare da behind sotto la linea pavimento con fresnel,
  interruttori da impostazioni (`lights`/`reflections`).
- Non verificato: compilazione WGSL e resa luci/riflessi in browser vero
  (headless senza adapter WebGPU, come Fase 2/3); stencil aux/behind
  esatto dell'originale (bit materiale/keep) approssimato con pass
  separati senza stencil.

### Test eseguiti
- `node tests/test-fase4.mjs`: **TUTTI OK** — settings/persistenza/i18n,
  flusso schermate completo (random, continue→ranking, finale), globo
  proiezione, musica eventi/critica/crossfade con ctx finto, DDS DXT1/DXT5
  sintetici pixel esatti, colore/desat/tint/aux/riflesso, path import.
- `node tests/test-fase3.mjs`: TUTTI OK (regressione).
- Chromium headless CDP tempo reale: pagina carica, launcher montato,
  `?fase4test=1` ok (opening→select→pick→globe, musica presente),
  `?selftest=1` Fase 2 ok (Canvas2D, 4 draw). WebGPU/WGSL ancora da
  verificare nel browser vero di Francesco.

## Non ancora fatto (onesta')
- Frame/schermate con ROM + pacchetto veri di Francesco: mapping texture
  `siempre` per HUD/finali, ritagli colmena, occhi VS animati, globo mesh.
- Hook musica da RAM (lowhp/round/win reali), DIP difficolta', lingua
  in-game, stencil aux/behind esatto, verifica WGSL luci su GPU vera.

## Riproduzione
```bash
node tests/test-fase4.mjs
python3 -m http.server -d web 8000   # poi ?fase4test=1 / ?selftest=1
```
