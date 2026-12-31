// SF2HDweb Fase 2 — API interattiva esportata verso JS (e usabile nativa).
// init da zip ROM locale gia' scritto in MEMFS dal frontend, step 1 frame
// con bitmask input P1/P2, framebuffer nativo + audio 48kHz stereo int16,
// save/load state via BurnAreaScan (formato nostro versionato).
// Input bitmask per giocatore: 0 su,1 giu,2 sinistra,3 destra,4 pugno debole,
// 5 medio,6 forte,7 calcio debole,8 medio,9 forte,10 start,11 coin.
#include "frame_bridge.h"
#include "tchar.h"
#include "burn.h"
#include "unzip.h"
#include "state.h"
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

namespace {
std::string g_zip;
bool g_ready = false; int g_fb_w = 384, g_fb_h = 224;
std::vector<uint8_t> g_fb, g_state;
std::vector<int16_t> g_audio;
struct In { UINT8 *target = nullptr; UINT16 *starget = nullptr; std::string name; int player = 0, bit = -1; };
std::vector<In> g_inputs;
int bit_for(const std::string &n, int &player) {
    player = n.rfind("P2", 0) == 0 ? 1 : 0;
    auto has = [&](const char *s) { return n.find(s) != std::string::npos; };
    if (has("Coin")) return 11; if (has("Start")) return 10;
    if (has("Up")) return 0; if (has("Down")) return 1;
    if (has("Left")) return 2; if (has("Right")) return 3;
    if (has("Weak Punch")) return 4; if (has("Medium Punch")) return 5; if (has("Strong Punch")) return 6;
    if (has("Weak Kick")) return 7; if (has("Medium Kick")) return 8; if (has("Strong Kick")) return 9;
    return -1;
}
INT32 load_rom(UINT8 *dest, INT32 *pn_wrote, INT32 i) {
    BurnRomInfo ri; if (BurnDrvGetRomInfo(&ri, i) != 0) return 1;
    unzFile z = unzOpen(g_zip.c_str()); if (!z) return 1;
    INT32 rc = 1;
    for (int aka = 0; aka < 4 && rc != 0; aka++) { char *name = nullptr;
        if (BurnDrvGetRomName(&name, i, aka) != 0 || !name) continue;
        if (unzLocateFile(z, name, 2) != UNZ_OK) continue;
        if (unzOpenCurrentFile(z) != UNZ_OK) continue;
        int got = unzReadCurrentFile(z, dest, ri.nLen); unzCloseCurrentFile(z);
        if (got == (int)ri.nLen) { if (pn_wrote) *pn_wrote = got; rc = 0; } }
    unzClose(z); return rc;
}
// save state: aree BurnAreaScan ACB_FULLSCANL, record nome+len+dati
std::vector<uint8_t> *g_scan_buf = nullptr; size_t g_scan_pos = 0; bool g_scan_write = false;
INT32 scan_cb(BurnArea *ba) {
    if (!ba || !ba->Data) return 0;
    if (!g_scan_write) {  // ACB_READ: raccogli
        const char *name = ba->szName ? ba->szName : "";
        uint32_t nl = (uint32_t)strlen(name), len = ba->nLen;
        auto put = [&](const void *p, size_t n) { const uint8_t *b = (const uint8_t *)p;
            g_scan_buf->insert(g_scan_buf->end(), b, b + n); };
        put(&nl, 4); put(&len, 4); put(name, nl); put(ba->Data, len);
    } else {              // ACB_WRITE: consuma in ordine, verifica nome/len
        if (g_scan_pos + 8 > g_scan_buf->size()) return 1;
        uint32_t nl, len; memcpy(&nl, &(*g_scan_buf)[g_scan_pos], 4);
        memcpy(&len, &(*g_scan_buf)[g_scan_pos + 4], 4); g_scan_pos += 8;
        if (g_scan_pos + nl + len > g_scan_buf->size()) return 1;
        std::string name((const char *)&(*g_scan_buf)[g_scan_pos], nl); g_scan_pos += nl;
        if (len != ba->nLen || name != (ba->szName ? ba->szName : "")) return 1;
        memcpy(ba->Data, &(*g_scan_buf)[g_scan_pos], len); g_scan_pos += len;
    }
    return 0;
}
} // namespace

extern "C" {
// 0 ok; 2 zip illeggibile; 3 driver assente; 4 init driver fallita
int sf2web_init(const char *zip_path, const char *hd_base) {
    if (g_ready) { BurnDrvExit(); g_ready = false; }
    g_zip = zip_path ? zip_path : "";
    FILE *probe = fopen(g_zip.c_str(), "rb"); if (!probe) return 2; fclose(probe);
    BurnLibInit();
    bool found = false;
    for (UINT32 i = 0; i < nBurnDrvCount; i++) { nBurnDrvActive = i;
        char *name = BurnDrvGetTextA(DRV_NAME);
        if (name && strcmp(name, "sf2ce") == 0) { found = true; break; } }
    if (!found) return 3;
    INT32 w = 384, h = 224; BurnDrvGetVisibleSize(&w, &h); g_fb_w = w; g_fb_h = h;
    nBurnBpp = 4;
    // Senza questo BurnHighCol resta il filler FBNeo (~0): palette tutta
    // bianca e framebuffer uniforme 0xff nonostante emulazione corretta.
    BurnHighCol = [](INT32 r, INT32 g, INT32 b, INT32) -> UINT32 {
        return ((UINT32)(r & 255) << 16) | ((UINT32)(g & 255) << 8) | (UINT32)(b & 255);
    }; // high_col24
    nBurnPitch = w * 4;
    // Capacita' con margine: BurnDrvInit porta nBurnSoundLen a 805
    // campioni (FPS reali sf2ce); allocare rate/60=800 corrompeva heap.
    g_fb.assign((size_t)nBurnPitch * (h + 16), 0); pBurnDraw = g_fb.data();
    nBurnSoundRate = 48000; nBurnSoundLen = nBurnSoundRate / 60;
    g_audio.assign((size_t)(nBurnSoundRate / 30) * 2, 0); pBurnSoundOut = g_audio.data();
    BurnExtLoadRom = load_rom;
    if (hd_base && *hd_base) sf2web::hd_init(hd_base, 1);
    if (BurnDrvInit() != 0) return 4;
    g_inputs.clear();
    for (UINT32 i = 0;; i++) { BurnInputInfo ii;
        if (BurnDrvGetInputInfo(&ii, i) != 0) break;
        In in; in.name = ii.szName ? ii.szName : "?"; in.bit = bit_for(in.name, in.player);
        // pVal punta gia' alle variabili driver: conservarlo e scriverlo.
        if (ii.nType == BIT_ANALOG_ABS || ii.nType == BIT_ANALOG_REL) in.starget = ii.pShortVal;
        else in.target = ii.pVal;
        g_inputs.push_back(in); }
    g_ready = true; return 0;
}
int sf2web_step(unsigned p1, unsigned p2) {
    if (!g_ready) return -1;
    for (auto &in : g_inputs) if (in.target && in.bit >= 0) *in.target = ( (((in.player ? p2 : p1) >> in.bit) & 1)) ? 1 : 0;
    BurnDrvFrame();
    return 0;
}
const uint8_t *sf2web_fb() { return g_fb.data(); }
int sf2web_fb_size() { return g_fb_w * g_fb_h * 4; }
const int16_t *sf2web_audio() { return g_audio.data(); }
int sf2web_audio_frames() { return nBurnSoundLen; }
const uint8_t *sf2web_list() { return sf2web::hd_list_data(); }
int sf2web_list_size() { return (int)sf2web::hd_list_size(); }
int sf2web_store_snapshot() { return sf2web::hd_store_snapshot() ? 1 : 0; }
const uint8_t *sf2web_store() { return sf2web::hd_store_data(); }
int sf2web_store_size() { return (int)sf2web::hd_store_size(); }
void sf2web_gpu_ready(int ready) { sf2web::hd_set_gpu_ready(ready != 0); }
int sf2web_hd_presented() { return sf2web::hd_stats().presented > 0 ? 1 : 0; }
int sf2web_synthetic_list(unsigned tick) { return (int)sf2web::hd_synthetic_list(tick); }
int sf2web_save_state() {
    if (!g_ready) return -1;
    g_state.clear();
    const char magic[8] = {'S','2','W','S','T','A','T','1'};
    g_state.insert(g_state.end(), magic, magic + 8);
    g_scan_buf = &g_state; g_scan_write = false; BurnAcb = scan_cb;
    BurnAreaScan(ACB_FULLSCANL | ACB_READ, nullptr);
    return (int)g_state.size();
}
const uint8_t *sf2web_state_data() { return g_state.data(); }
int sf2web_load_state(const uint8_t *data, int size) {
    if (!g_ready || !data || size < 8 || memcmp(data, "S2WSTAT1", 8) != 0) return -1;
    g_state.assign(data, data + size);
    g_scan_buf = &g_state; g_scan_pos = 8; g_scan_write = true; BurnAcb = scan_cb;
    BurnAreaScan(ACB_FULLSCANL | ACB_WRITE, nullptr);
    return g_scan_pos == g_state.size() ? 0 : -2;
}
void sf2web_exit() { if (g_ready) { BurnDrvExit(); g_ready = false; } sf2web::hd_shutdown(); }
} // extern "C"
