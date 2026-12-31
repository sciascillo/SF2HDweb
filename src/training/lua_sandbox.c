/* SF2HDweb Fase 5 — sandbox Lua 5.1 per training mode.
 *
 * Modulo separato dall'emulatore: lo script Lua gira senza io/os/package/
 * debug, senza dofile/loadfile/loadstring, con limite di istruzioni per
 * chiamata e accesso alla memoria emulata SOLO tramite le callback host
 * (l'host JS decide regioni leggibili/scrivibili). Niente rete/file.
 *
 * API Lua esposta (sottoinsieme compatibile FBNeo):
 *   memory.readbyte/readbytesigned/readword/readword.../readdword(addr)
 *   memory.writebyte/writeword/writedword(addr, val)  -> bool (host puo' negare)
 *   gui.box(x1,y1,x2,y2,color) gui.line(...) gui.text(x,y,str,color)
 *   emu.framecount() emu.message(str)  print(...)
 *   input.get(player) -> bitmask   joypad.get(player) alias
 *   bit.band/bor/bxor/bnot/lshift/rshift(...)
 *   training.onframe(fn)  -- callback per frame
 * Colori: intero 0xRRGGBBAA oppure nomi base FBNeo.
 *
 * Host (import WASM / simboli nativi nei test):
 *   int  host_mem_read (unsigned addr, int size);          // -1 = negato
 *   int  host_mem_write(unsigned addr, int size, unsigned val); // 0 ok
 *   void host_gui(int kind, int x1,int y1,int x2,int y2, unsigned color,
 *                 const char *text, int text_len); // kind 0 box 1 line 2 text
 *   void host_log(const char *text, int len);
 *   int  host_input(int player);
 *   int  host_frame(void);
 */
#include <stdlib.h>
#include <string.h>
#include "lua.h"
#include "lauxlib.h"
#include "lualib.h"

extern int  host_mem_read(unsigned addr, int size);
extern int  host_mem_write(unsigned addr, int size, unsigned val);
extern void host_gui(int kind, int x1, int y1, int x2, int y2,
                     unsigned color, const char *text, int text_len);
extern void host_log(const char *text, int len);
extern int  host_input(int player);
extern int  host_frame(void);

static lua_State *L = NULL;
static char last_error[512];
static long instr_budget = 2000000L; /* istruzioni per load/frame */

static void set_error(const char *msg) {
  if (!msg) msg = "?";
  strncpy(last_error, msg, sizeof(last_error) - 1);
  last_error[sizeof(last_error) - 1] = 0;
}
static void hook_limit(lua_State *s, lua_Debug *ar) {
  (void)ar;
  luaL_error(s, "sandbox: limite istruzioni superato");
}
static void arm_hook(void) {
  if (L) lua_sethook(L, hook_limit, LUA_MASKCOUNT, (int)instr_budget);
}

/* ---- memory ---- */
static int mem_read(lua_State *s, int size, int sign) {
  unsigned addr = (unsigned)luaL_checknumber(s, 1);
  int v = host_mem_read(addr, size);
  if (v < 0) return luaL_error(s, "memory: lettura negata a 0x%x", addr);
  if (sign) {
    if (size == 1 && v >= 0x80) v -= 0x100;
    if (size == 2 && v >= 0x8000) v -= 0x10000;
  }
  lua_pushnumber(s, v);
  return 1;
}
static int l_rb(lua_State *s)  { return mem_read(s, 1, 0); }
static int l_rbs(lua_State *s) { return mem_read(s, 1, 1); }
static int l_rw(lua_State *s)  { return mem_read(s, 2, 0); }
static int l_rws(lua_State *s) { return mem_read(s, 2, 1); }
static int l_rd(lua_State *s)  { return mem_read(s, 4, 0); }
static int mem_write(lua_State *s, int size) {
  unsigned addr = (unsigned)luaL_checknumber(s, 1);
  unsigned val = (unsigned)luaL_checknumber(s, 2);
  lua_pushboolean(s, host_mem_write(addr, size, val) == 0);
  return 1;
}
static int l_wb(lua_State *s) { return mem_write(s, 1); }
static int l_ww(lua_State *s) { return mem_write(s, 2); }
static int l_wd(lua_State *s) { return mem_write(s, 4); }

/* ---- gui ---- */
static unsigned parse_color(lua_State *s, int idx, unsigned dflt) {
  if (lua_isnumber(s, idx)) return (unsigned)lua_tonumber(s, idx);
  const char *n = lua_tostring(s, idx);
  if (!n) return dflt;
  static const struct { const char *n; unsigned c; } tab[] = {
    {"red",0xff0000ffu},{"green",0x00ff00ffu},{"blue",0x0000ffffu},
    {"yellow",0xffff00ffu},{"cyan",0x00ffffffu},{"magenta",0xff00ffffu},
    {"white",0xffffffffu},{"black",0x000000ffu},{"orange",0xff8000ffu},
    {"purple",0x8000ffffu},{"gray",0x808080ffu},{"grey",0x808080ffu},
    {"clear",0x00000000u},{NULL,0}};
  for (int i = 0; tab[i].n; i++) if (!strcmp(n, tab[i].n)) return tab[i].c;
  return dflt;
}
static int l_gui_box(lua_State *s) {
  host_gui(0, (int)luaL_checknumber(s,1), (int)luaL_checknumber(s,2),
           (int)luaL_checknumber(s,3), (int)luaL_checknumber(s,4),
           parse_color(s, 5, 0xff0000ffu), NULL, 0);
  return 0;
}
static int l_gui_line(lua_State *s) {
  host_gui(1, (int)luaL_checknumber(s,1), (int)luaL_checknumber(s,2),
           (int)luaL_checknumber(s,3), (int)luaL_checknumber(s,4),
           parse_color(s, 5, 0xffffffffu), NULL, 0);
  return 0;
}
static int l_gui_text(lua_State *s) {
  size_t len; const char *t = luaL_checklstring(s, 3, &len);
  host_gui(2, (int)luaL_checknumber(s,1), (int)luaL_checknumber(s,2), 0, 0,
           parse_color(s, 4, 0xffffffffu), t, (int)len);
  return 0;
}

/* ---- emu/input/print ---- */
static int l_framecount(lua_State *s) { lua_pushnumber(s, host_frame()); return 1; }
static int l_message(lua_State *s) {
  size_t len; const char *t = luaL_checklstring(s, 1, &len);
  host_log(t, (int)len); return 0;
}
static int l_input_get(lua_State *s) {
  lua_pushnumber(s, host_input((int)luaL_optnumber(s, 1, 1)));
  return 1;
}
static int l_print(lua_State *s) {
  int n = lua_gettop(s);
  for (int i = 1; i <= n; i++) {
    lua_getglobal(s, "tostring"); lua_pushvalue(s, i); lua_call(s, 1, 1);
    size_t len; const char *t = lua_tolstring(s, -1, &len);
    host_log(t ? t : "?", t ? (int)len : 1); lua_pop(s, 1);
    if (i < n) host_log("\t", 1);
  }
  host_log("\n", 1);
  return 0;
}

/* ---- bit (LuaBitOp compatibile per gli script training) ---- */
static unsigned bit_arg(lua_State *s, int i) { return (unsigned)luaL_checknumber(s, i); }
static int l_band(lua_State *s) { unsigned r = ~0u; int n = lua_gettop(s);
  for (int i = 1; i <= n; i++) r &= bit_arg(s, i);
  lua_pushnumber(s, (lua_Number)(int)r); return 1; }
static int l_bor(lua_State *s) { unsigned r = 0; int n = lua_gettop(s);
  for (int i = 1; i <= n; i++) r |= bit_arg(s, i);
  lua_pushnumber(s, (lua_Number)(int)r); return 1; }
static int l_bxor(lua_State *s) { unsigned r = 0; int n = lua_gettop(s);
  for (int i = 1; i <= n; i++) r ^= bit_arg(s, i);
  lua_pushnumber(s, (lua_Number)(int)r); return 1; }
static int l_bnot(lua_State *s) {
  lua_pushnumber(s, (lua_Number)(int)~bit_arg(s, 1)); return 1; }
static int l_lshift(lua_State *s) {
  lua_pushnumber(s, (lua_Number)(int)(bit_arg(s,1) << (bit_arg(s,2) & 31))); return 1; }
static int l_rshift(lua_State *s) {
  lua_pushnumber(s, (lua_Number)(int)(bit_arg(s,1) >> (bit_arg(s,2) & 31))); return 1; }
static int l_arshift(lua_State *s) {
  lua_pushnumber(s, (lua_Number)((int)bit_arg(s,1) >> (bit_arg(s,2) & 31))); return 1; }

/* ---- training.onframe ---- */
static int l_onframe(lua_State *s) {
  luaL_checktype(s, 1, LUA_TFUNCTION);
  lua_setfield(s, LUA_REGISTRYINDEX, "sf2web_onframe");
  return 0;
}

static const luaL_Reg memory_lib[] = {
  {"readbyte", l_rb}, {"readbyteunsigned", l_rb}, {"readbytesigned", l_rbs},
  {"readword", l_rw}, {"readwordunsigned", l_rw}, {"readwordsigned", l_rws},
  {"readlong", l_rd}, {"readdword", l_rd}, {"readdwordunsigned", l_rd},
  {"writebyte", l_wb}, {"writeword", l_ww}, {"writelong", l_wd},
  {"writedword", l_wd}, {NULL, NULL}};
static const luaL_Reg gui_lib[] = {
  {"box", l_gui_box}, {"drawbox", l_gui_box}, {"rect", l_gui_box},
  {"drawrect", l_gui_box}, {"line", l_gui_line}, {"drawline", l_gui_line},
  {"text", l_gui_text}, {"drawtext", l_gui_text}, {NULL, NULL}};
static const luaL_Reg emu_lib[] = {
  {"framecount", l_framecount}, {"message", l_message},
  {"print", l_message}, {NULL, NULL}};
static const luaL_Reg input_lib[] = {{"get", l_input_get}, {NULL, NULL}};
static const luaL_Reg bit_lib[] = {
  {"band", l_band}, {"bor", l_bor}, {"bxor", l_bxor}, {"bnot", l_bnot},
  {"lshift", l_lshift}, {"rshift", l_rshift}, {"arshift", l_arshift},
  {"bswap", l_bnot}, {NULL, NULL}};
static const luaL_Reg training_lib[] = {{"onframe", l_onframe}, {NULL, NULL}};

/* ---- API host C ---- */
int sandbox_init(long budget) {
  if (L) { lua_close(L); L = NULL; }
  if (budget > 0) instr_budget = budget;
  L = luaL_newstate();
  if (!L) { set_error("luaL_newstate fallita"); return -1; }
  /* Solo librerie sicure: niente io/os/package/debug. */
  lua_pushcfunction(L, luaopen_base);   lua_call(L, 0, 0);
  lua_pushcfunction(L, luaopen_table);  lua_call(L, 0, 0);
  lua_pushcfunction(L, luaopen_string); lua_call(L, 0, 0);
  lua_pushcfunction(L, luaopen_math);   lua_call(L, 0, 0);
  /* Rimozione funzioni pericolose della base. */
  const char *banned[] = {"dofile", "loadfile", "loadstring", "load",
                          "require", "module", "gcinfo", NULL};
  for (int i = 0; banned[i]; i++) {
    lua_pushnil(L); lua_setglobal(L, banned[i]);
  }
  luaL_register(L, "memory", memory_lib);
  luaL_register(L, "gui", gui_lib);
  luaL_register(L, "emu", emu_lib);
  luaL_register(L, "fba", emu_lib);
  luaL_register(L, "input", input_lib);
  luaL_register(L, "joypad", input_lib);
  luaL_register(L, "bit", bit_lib);
  luaL_register(L, "training", training_lib);
  lua_pushcfunction(L, l_print); lua_setglobal(L, "print");
  lua_settop(L, 0);
  last_error[0] = 0;
  return 0;
}

int sandbox_load(const char *src, int len) {
  if (!L && sandbox_init(0) != 0) return -1;
  arm_hook();
  if (luaL_loadbuffer(L, src, (size_t)len, "training") != 0 ||
      lua_pcall(L, 0, 0, 0) != 0) {
    set_error(lua_tostring(L, -1));
    lua_pop(L, 1);
    return -1;
  }
  return 0;
}

/* Chiama training.onframe se registrato; 0 ok, 1 nessun callback, -1 errore. */
int sandbox_frame(void) {
  if (!L) return 1;
  lua_getfield(L, LUA_REGISTRYINDEX, "sf2web_onframe");
  if (!lua_isfunction(L, -1)) { lua_pop(L, 1); return 1; }
  arm_hook();
  if (lua_pcall(L, 0, 0, 0) != 0) {
    set_error(lua_tostring(L, -1));
    lua_pop(L, 1);
    return -1;
  }
  return 0;
}

const char *sandbox_error(void) { return last_error; }
void sandbox_reset(void) { if (L) { lua_close(L); L = NULL; } }
void *sandbox_alloc(int n) { return malloc((size_t)n); }
void sandbox_free(void *p) { free(p); }
