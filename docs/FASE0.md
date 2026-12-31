# SF2HDweb — Fase 0: risultati (2026-12-31)

## Upstream identificato ✅

Non è servito indovinare: `LEEME-CAMBIOS.txt` nei sorgenti SF2HD dichiara la base.

- Repo: https://github.com/fightcadeorg/fightcade-fbneo
- Commit: `b986cb7f2a4910aeee9d3da00ed69474d3e1e3c4` (2024-07-08, merge PR #69)
- Verificato clonando il repo e facendo checkout sparse (`src`, `projectfiles`)
  esattamente a quel commit.
- Overlay dei file `archivos/` SF2HD sopra la base: 32 file modificati
  (diff con rumore di fine-riga), più il nuovo albero `src/sf2hd`.
- Build originale dichiarata: Visual Studio 2019 v142, Release x86,
  D3DX da NuGet. Noi non la usiamo: frontend Win32 da buttare come da piano.

## Compilazione fuori da Windows ✅ (parziale ma decisiva)

Ambiente: Ubuntu, g++ 13.3, Emscripten 7.0.5 installato in `work/emsdk`
(non versionato). Flag comuni: `-DLSB_FIRST -DBUILD_SDL -DFASTCALL
-DINLINE="inline static"`, include path dai makefile SDL upstream.

| Pezzo | Linux nativo | WASM (em++) | Note |
|---|---|---|---|
| `src/sf2hd/core/sf2hd_core.cpp` | ✅ 857 KB .o | ✅ 597 KB .o | Serve solo shim `-D__declspec(x)=` e per WASM `-msimd128 -msse -msse2` (intrinsics SSE nel tint) |
| Driver Capcom `src/burn/drv/capcom/*.cpp` (26) + `ym2151.c` + `msm6295.cpp` | ✅ 28/28 | campione 3/3 CPS | `ctv.cpp` richiede `ctv.h` generato da `ctv_make` (generato e compilato) |
| CPU 68000 (`m68kcpu.c` + `m68kops.c` generato da `m68kmake`) | ✅ | ✅ | 1.966 opcode handler generati |
| CPU Z80 (`z80.cpp`, `z80_intf.cpp`) | ✅ | ✅ | Richiede `-DFASTCALL` |
| `m68000_intf.cpp`, `ym2151.c` | ✅ | ✅ | |
| `src/sf2hd/sf2hd_fbneo.cpp` (glue) | ❌ atteso | ❌ atteso | Win32 vero: `GetModuleFileNameW`, `GetPrivateProfileStringW`, ecc. in `sf2hd_idioma.h` e oltre. È il pezzo da riscrivere per il browser, come previsto dal piano |

Conclusione del cancello: **è un porting, non un trapianto**. Il core HD e il
driver CPS1 compilano già per Linux e per WebAssembly; il lavoro Fase 1 è
frontend/headless nuovo (burn core completo, driver registry ridotto a CPS1,
shim file system, audio/input browser) più riscrittura del glue Win32.

## Non ancora fatto (onestà)

- Nessun eseguibile headless linkato: mancano burn core completo
  (`src/burn/*.cpp`), registry driver, frontend testuale.
- Nessun `frame_cmds` prodotto: serve il glue nuovo + ROM dell'utente in
  locale per un frame vero (ROM mai cercata/scaricata, come da vincoli).
- Harness golden/replay da costruire insieme al frontend headless.

## Prossimi passi Fase 1

1. Lista sorgenti minima: burn core + capcom + cpu m68k/z80 + snd
   ym2151/msm6295 + zlib; escludere gli altri driver (build piccola e veloce).
2. Frontend headless C++: `BurnExtLoadRom` da file locale, input nullo,
   framebuffer in memoria, hash frame per test.
3. Glue SF2HD nuovo senza Win32: host_api su file system Emscripten/OPFS,
   idioma/settings in JSON, musica via WebAudio.
4. Build Emscripten completa con `-msimd128`, poi renderer nativo WebGPU.

## Riproduzione

```bash
git clone --filter=blob:none --no-checkout https://github.com/fightcadeorg/fightcade-fbneo.git
cd fightcade-fbneo && git sparse-checkout init --cone && git sparse-checkout set src projectfiles
git checkout b986cb7f2a4910aeee9d3da00ed69474d3e1e3c4
# overlay archivos/ dai sorgenti SF2HD, poi:
g++ -std=c++17 -O2 '-D__declspec(x)=' -c src/sf2hd/core/sf2hd_core.cpp
em++ -std=c++17 -O2 -msimd128 -msse -msse2 '-D__declspec(x)=' -c src/sf2hd/core/sf2hd_core.cpp
```
