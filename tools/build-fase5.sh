#!/usr/bin/env bash
# SF2HDweb Fase 5 — build sandbox Lua (WASM standalone + test nativo).
# Sorgenti Lua 5.1.4 dall'albero FBNeo in work/ (non versionato, Fase 0):
# licenza MIT, vedi work/fbneo-sf2hd/src/dep/libs/lua. Escluse io/os/package/
# debug (liolib/loslib/loadlib/ldblib) e gli eseguibili lua/luac.
set -euo pipefail
cd "$(dirname "$0")/.."
LUA=work/fbneo-sf2hd/src/dep/libs/lua
OUT=work/build-fase5
mkdir -p "$OUT"
[ -d "$LUA" ] || { echo "manca $LUA: ricrea work/ come da docs/FASE0.md"; exit 1; }
CORE="lapi lcode ldebug ldo ldump lfunc lgc llex lmem lobject lopcodes lparser lstate lstring ltable ltm lundump lvm lzio lauxlib lbaselib ltablib lstrlib lmathlib"
SRC=""
for f in $CORE; do SRC="$SRC $LUA/$f.c"; done
SRC="$SRC src/training/lua_sandbox.c"
INC="-I$LUA"
# WASM standalone: import host_* da env, export sandbox_* + memoria.
EMCC=work/emsdk/upstream/emscripten/emcc
if [ -x "$EMCC" ]; then
  "$EMCC" -O2 $INC $SRC -o web/lua-sandbox.wasm \
    -sSTANDALONE_WASM=1 -sEXPORTED_FUNCTIONS=_sandbox_init,_sandbox_load,_sandbox_frame,_sandbox_error,_sandbox_reset,_sandbox_alloc,_sandbox_free \
    -sSUPPORT_LONGJMP=wasm -Wl,--allow-undefined -Wl,--no-entry
  echo "web/lua-sandbox.wasm: $(stat -c%s web/lua-sandbox.wasm) byte"
else
  echo "emcc assente: salto build WASM"
fi
# Test nativo con host finto.
cc -O2 $INC $SRC tests/test_sandbox_native.c -o "$OUT/test_sandbox" -lm
"$OUT/test_sandbox"
