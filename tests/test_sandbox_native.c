/* Test nativo sandbox Lua Fase 5: host finto, memoria sintetica. */
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

int sandbox_init(long budget);
int sandbox_load(const char *src, int len);
int sandbox_frame(void);
const char *sandbox_error(void);

/* RAM sintetica 0xFF0000..0xFFFFFF scrivibile; ROM 0x000000 sola lettura. */
static unsigned char ram[0x10000], rom[0x10000];
static int gui_calls = 0, frame_no = 0;
static char logbuf[4096];

int host_mem_read(unsigned addr, int size) {
  const unsigned char *p;
  if (addr >= 0xFF0000 && addr + size <= 0x1000000) p = ram + (addr - 0xFF0000);
  else if (addr + size <= 0x10000) p = rom + addr;
  else return -1;
  int v = 0;
  for (int i = 0; i < size; i++) v = (v << 8) | p[i]; /* big-endian 68k */
  return v;
}
int host_mem_write(unsigned addr, int size, unsigned val) {
  if (!(addr >= 0xFF0000 && addr + size <= 0x1000000)) return -1;
  for (int i = size - 1; i >= 0; i--) {
    ram[addr - 0xFF0000 + i] = val & 0xFF; val >>= 8;
  }
  return 0;
}
void host_gui(int kind, int x1, int y1, int x2, int y2, unsigned color,
              const char *text, int text_len) {
  (void)kind;(void)x1;(void)y1;(void)x2;(void)y2;(void)color;(void)text;(void)text_len;
  gui_calls++;
}
void host_log(const char *text, int len) {
  strncat(logbuf, text, len < 0 ? 0 : (size_t)len);
}
int host_input(int player) { return player == 1 ? 0x110 : 0; }
int host_frame(void) { return frame_no; }

static int fails = 0;
#define CHECK(cond, name) do { \
  if (cond) printf("ok   %s\n", name); \
  else { printf("FAIL %s (err=%s)\n", name, sandbox_error()); fails++; } \
} while (0)
#define LOAD(s) sandbox_load(s, (int)strlen(s))

int main(void) {
  rom[0x100] = 0x12; rom[0x101] = 0x34;
  CHECK(sandbox_init(1000000) == 0, "init");
  CHECK(LOAD("assert(memory.readword(0x100) == 0x1234)") == 0, "readword BE ROM");
  CHECK(LOAD("assert(memory.writebyte(0x100, 0x99) == false)") == 0, "scrittura ROM negata");
  CHECK(LOAD("memory.writeword(0xFF1000, 0xBEEF);"
             "assert(memory.readword(0xFF1000) == 0xBEEF)") == 0, "write/read RAM");
  CHECK(LOAD("assert(io == nil and os == nil and package == nil and debug == nil)") == 0,
        "niente io/os/package/debug");
  CHECK(LOAD("assert(dofile == nil and loadfile == nil and loadstring == nil"
             " and require == nil)") == 0, "niente dofile/loadfile/require");
  CHECK(LOAD("assert(bit.band(0xF0, 0x3C) == 0x30)") == 0, "bit.band");
  CHECK(LOAD("assert(input.get(1) == 0x110)") == 0, "input.get");
  CHECK(LOAD("gui.box(10,10,50,80,'red'); gui.text(4,4,'P1','white')") == 0
        && gui_calls == 2, "gui box/text");
  CHECK(LOAD("training.onframe(function() gui.box(0,0,8,8,0x00ff00ff) end)") == 0,
        "onframe registrato");
  frame_no = 7;
  CHECK(sandbox_frame() == 0 && gui_calls == 3, "onframe chiamato");
  CHECK(LOAD("local ok = pcall(function() return memory.readbyte(0x800000) end);"
             "assert(not ok)") == 0, "lettura fuori regioni = errore Lua");
  CHECK(sandbox_init(50000) == 0, "re-init budget basso");
  CHECK(LOAD("while true do end") != 0, "loop infinito fermato dal limite");
  printf("log: %s", logbuf);
  printf(fails ? "SANDBOX NATIVO: %d FAIL\n" : "SANDBOX NATIVO: TUTTI OK\n", fails);
  return fails ? 1 : 0;
}
