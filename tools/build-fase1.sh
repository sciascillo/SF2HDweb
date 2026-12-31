#!/usr/bin/env bash
# SF2HDweb Fase 1 — build headless Linux + WASM.
# Sorgenti upstream+overlay in work/fbneo-sf2hd (non versionati: si ricreano
# come da docs/FASE0.md). Lista minima: burn core + driver Capcom + CPU
# m68k/z80 + audio ym2151/msm6295 + minizip/zlib + core SF2HD + glue web.
set -euo pipefail
cd "$(dirname "$0")/.."
FB=work/fbneo-sf2hd
OUT=work/build-fase1
GEN=$OUT/gen
mkdir -p "$GEN" "$OUT/obj-native" "$OUT/obj-wasm"
[ -d "$FB/src" ] || { echo "manca $FB: ricrealo come da docs/FASE0.md"; exit 1; }

# Registry ridotto: solo driver Capcom (676 set CPS1/CPS2/QSound...).
python3 - "$FB" "$GEN/driverlist.h" <<'PY'
import glob, re, sys
fb, out = sys.argv[1], sys.argv[2]
syms = []
for f in sorted(glob.glob(fb + '/src/burn/drv/capcom/*.cpp')):
    syms += re.findall(r'struct BurnDriver (BurnDrv\w+) =', open(f, errors='ignore').read())
syms = sorted(set(syms))
with open(out, 'w') as fh:
    fh.write('// Generato da tools/build-fase1.sh: registry ridotto Capcom.\n')
    for s in syms: fh.write(f'extern struct BurnDriver {s};\n')
    fh.write('static struct BurnDriver* pDriver[] = {\n')
    for s in syms: fh.write(f'\t&{s},\n')
    fh.write('};\n')
print('driver Capcom registrati:', len(syms))
PY

cat > "$GEN/tchar.h" <<'EOF'
// Shim tchar minimale SF2HDweb (niente Win32/SDL): TCHAR = char.
#pragma once
#include <string.h>
#include <stdio.h>
typedef char TCHAR;
typedef char _TCHAR;
#define __TEXT(q) q
#define _T(q) q
#define _tcslen strlen
#define _tcscpy strcpy
#define _tcsncpy strncpy
#define _tcscat strcat
#define _tcscmp strcmp
#define _tcsicmp strcasecmp
#define _tcsnicmp strncasecmp
#define _tprintf printf
#define _stprintf sprintf
#define _sntprintf snprintf
#define _ftprintf fprintf
#define _vstprintf vsprintf
#define _tfopen fopen
#define _vsntprintf vsnprintf
EOF
INC="-I$GEN -I$FB/src -I$FB/src/burn -I$FB/src/burn/drv -I$FB/src/burn/drv/capcom -I$FB/src/burn/snd -I$FB/src/burn/devices -I$FB/src/burner -I$FB/src/burner/sdl -I$FB/src/intf -I$FB/src/intf/video -I$FB/src/intf/audio -I$FB/src/intf/input -I$FB/src/intf/cd -I$FB/src/cpu -I$FB/src/cpu/m68k -I$FB/src/cpu/z80 -I$FB/src/dep/generated -I$FB/src/dep/libs/zlib -I$FB/src"
DEF='-DLSB_FIRST -DFASTCALL -DBUILD_M68K -DBUILD_SDL -DUSE_SPEEDHACKS -DINCLUDE_LIB_PNGH -U__cdecl -U__fastcall -D__cdecl= -D__fastcall= -D__declspec(x)='

# Lista sorgenti minima (Fase 1). I file snd/devices extra servono ai simboli
# referenziati dai driver Capcom e dal burn core.
BURN="burn burn_bitmap burn_gun burn_led burn_memory burn_pal burn_shift burn_sound burn_sound_c cheat debug_track hiscore load statec_stub timer vector tilemap_generic tiles_generic"
CAPCOM="cps cps2_crpt cps_config cps_draw cps_mem cps_obj cps_pal cps_run cps_rw cps_scr cpsr cpsrd cpst ctv d_cps1 d_cps2 fcrash_snd kabuki ps ps_m ps_z qs qs_c qs_z sf2mdt_snd"
SND="burn_ym2151 msm6295 msm5205 burn_ym2203 burn_ym2610 burn_ym2608 burn_ym2612 ymdeltat dac ay8910"
CPU="m68000_intf z80_intf"
SRCS=""
for f in $BURN;   do [ -f "$FB/src/burn/$f.cpp" ] && SRCS="$SRCS $FB/src/burn/$f.cpp"; done
for f in $CAPCOM; do SRCS="$SRCS $FB/src/burn/drv/capcom/$f.cpp"; done
for f in $SND;    do for e in cpp c; do [ -f "$FB/src/burn/snd/$f.$e" ] && SRCS="$SRCS $FB/src/burn/snd/$f.$e"; done; done
SRCS="$SRCS $FB/src/burn/snd/ym2151.c $FB/src/burn/snd/fm.c"
for f in $CPU;    do SRCS="$SRCS $FB/src/cpu/$f.cpp"; done
SRCS="$SRCS $FB/src/burn/devices/eeprom.cpp $FB/src/burn/devices/timekpr.cpp $FB/src/cpu/z80/z80daisy.cpp $FB/src/cpu/z80/z80ctc.cpp $FB/src/cpu/z80/z80pio.cpp"
SRCS="$SRCS $FB/src/cpu/m68k/m68kcpu.c $FB/src/dep/generated/m68kops.c $FB/src/cpu/z80/z80.cpp"
SRCS="$SRCS $FB/src/burner/unzip.c $FB/src/burner/ioapi.c"
SRCS="$SRCS $FB/src/sf2hd/core/sf2hd_core.cpp src/glue/sf2hd_glue_web.cpp src/glue/frame_bridge.cpp src/glue/emu_bridge.cpp src/glue/stubs.cpp src/headless/main.cpp"
echo "$SRCS" | tr ' ' '\n' | grep -c . | xargs echo "sorgenti:"

build() { # $1=cxx $2=cc $3=objdir $4=extra_cflags $5=out $6=extra_ldflags
  local objs=""
  for s in $SRCS; do
    local o="$3/$(echo "$s" | tr '/' '_' | sed 's/\.[^.]*$/.o/')"
    objs="$objs $o"
    [ -f "$o" ] && [ "$o" -nt "$s" ] && continue
    case "$s" in
      *.c)   $2 -O2 -std=gnu11 $DEF $INC $4 -c "$s" -o "$o" ;;
      *)     $1 -O2 -std=c++17 -Wno-write-strings $DEF $INC $4 -c "$s" -o "$o" ;;
    esac
  done
  $1 $objs -o "$5" $6
  echo "build ok: $5"
}

echo "== nativo Linux =="
build g++ gcc "$OUT/obj-native" "" "$OUT/sf2hdweb-headless" "-lpng -lz -lm -lpthread"

if [ -x work/emsdk/upstream/emscripten/em++ ]; then
  echo "== WASM (Emscripten) =="
  export EM_CONFIG="$PWD/work/emsdk/.emscripten"
  EMXX=work/emsdk/upstream/emscripten/em++
  EMCC=work/emsdk/upstream/emscripten/emcc
  build "$EMXX" "$EMCC" "$OUT/obj-wasm" "-msimd128 -msse -msse2 -sUSE_LIBPNG=1" \
    "$OUT/sf2hdweb.js" "-sUSE_ZLIB=1 -sUSE_LIBPNG=1 -sMODULARIZE=1 -sEXPORT_NAME=SF2HDweb -sEXPORTED_RUNTIME_METHODS=FS,callMain,ccall,cwrap,HEAPU8,HEAP16 -sEXPORTED_FUNCTIONS=_main,_malloc,_free,_sf2web_init,_sf2web_step,_sf2web_fb,_sf2web_fb_size,_sf2web_audio,_sf2web_audio_frames,_sf2web_list,_sf2web_list_size,_sf2web_store_snapshot,_sf2web_store,_sf2web_store_size,_sf2web_gpu_ready,_sf2web_hd_presented,_sf2web_synthetic_list,_sf2web_save_state,_sf2web_state_data,_sf2web_load_state,_sf2web_exit -sALLOW_MEMORY_GROWTH=1 -sEXIT_RUNTIME=0"
  cp "$OUT/sf2hdweb.js" "$OUT/sf2hdweb.wasm" web/ 2>/dev/null || true
  ls -lh "$OUT/sf2hdweb.js" "$OUT/sf2hdweb.wasm"
else
  echo "Emscripten non trovato in work/emsdk: salto WASM"
fi
