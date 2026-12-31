# SF2HDweb

Recomp completo di **SF2HD** in browser: emulatore CPS1 (FinalBurn Neo +
modifiche SF2HD) compilato in WebAssembly, renderer **WebGPU/WGSL custom**,
fallback WebGL2. Progetto fan non commerciale.

## Stato

- ✅ Analisi SF2HD v1.0.6 (`docs/ANALISI-SF2HD.md`)
- ✅ Piano tecnico del recomp (`docs/PIANO-RECOMP.md`)
- ✅ Demo WebGPU: selezione honeycomb, globo 3D, VS, stage Ryu, musica
  (`demo/SF2HDweb-demo.html`, file unico; sorgente in `demo/index.html`)
- ✅ Fase 0: upstream fightcade-fbneo @ b986cb7f; core SF2HD e driver CPS1 compilano Linux/WASM (`docs/FASE0.md`)
- ✅ Fase 1: headless CPS1 + glue senza Win32 + WASM + pagina import ROM (`docs/FASE1.md`)
- ✅ Fase 2: hook reali, serializzazione `gpu_list`, renderer WebGPU/WGSL + fallback Canvas2D, pak selettivi, loop 60Hz/audio/save state (`docs/FASE2.md`; resa WGSL e frame reale da verificare con ROM/browser di Francesco)
- ✅ Fase 3: import OPFS/IndexedDB con manifest, streaming pak in worker con cache a budget e prefetch combattimento, pipeline locale dedupe/mip/catalogo binario (`docs/FASE3.md`; KTX2 rimandato: codec pak originale batte QOI/deflate nelle misure)
- ✅ Fase 4: launcher/settings persistenti, schermate selezione/globo/VS/opening/continue/ranking/finali con segnaposto originali o asset locali importati (DDS incluso), musica sincronizzata con critica e crossfade, luci aux/behind/riflessi e tint esatto (`docs/FASE4.md`; WGSL luci e asset veri da verificare nel browser di Francesco)
- ✅ Fase 5: training mode — sandbox Lua 5.1 WASM senza io/os, hitbox/frame data/input display, dummy, record/playback con hash, combo trial (`docs/FASE5.md`; RAM vera e script originali da collegare col glue/ROM di Francesco)
- ✅ Fase 6: online P2P WebRTC DataChannel con rollback deterministico, signaling manuale copia/incolla, lobby, spettatori, musica net save/load (`docs/FASE6.md`; P2P vero da verificare nei browser degli utenti, NAT rigido puo' richiedere TURN proprio)

**Progetto completo nei limiti verificati** (fasi 0–6): resta la verifica finale con ROM/pacchetto locali di Francesco nel suo browser — frame HD reali, WebGPU/WGSL, import completo e partita online vera.

## Demo

Apri `demo/SF2HDweb-demo.html` in Chrome/Edge aggiornati, Safari 26+ o
Firefox su Windows. Frecce + Invio per il flusso selezione → globo → VS →
stage, tasti 1-4 per le schermate, M per la musica.

Per rigenerare il file unico dai sorgenti (serve `demo/assets/`, non versionata
perche' contiene asset estratti dai pak SF2HD):

```bash
cd demo && python3 build-single.py
```

## Regole del progetto

- ROM mai nel repo e mai caricata: solo import locale dell'utente.
- Asset Street Fighter/Capcom e dell'autore SF2HD non ridistribuiti
  pubblicamente; la demo resta privata/locale.
- Codice FBNeo sotto la sua licenza: uso non commerciale, modifiche pubbliche,
  niente distribuzione con ROM, niente donazioni.

## Versione aperta e link play

Questa e' la versione aperta/pubblica pulita: solo codice, documenti e
binari WebAssembly compilati dal codice. Nessuna ROM, nessun asset, nessuna
musica Street Fighter nel repository: l'utente importa localmente nel browser
la propria copia di `sf2ce.zip` e del pacchetto SF2HD, senza upload.

Link play: https://sciascillo.github.io/SF2HDweb/

Fan project non commerciale, nei limiti della licenza FBNeo. Street Fighter
e' un marchio Capcom; questo progetto non e' affiliato a Capcom.

[![🥟 Buy me a Panzerotto](https://img.shields.io/badge/%F0%9F%A5%9F_Buy_me_a_Panzerotto-7a1622?style=for-the-badge)](https://buymeacoffee.com/sciascillo)
