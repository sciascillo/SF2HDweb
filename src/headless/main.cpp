// SF2HDweb — frontend headless Fase 1.
// Inizializza il driver CPS1 (default sf2ce), carica la ROM SOLO da zip locale
// fornito dall'utente, avanza frame con input sintetici deterministici e
// stampa hash FNV-1a di framebuffer e audio: base per golden/replay test.
// Senza ROM: elenca le ROM richieste dal driver ed esce con codice 2 pulito.
// La ROM non viene mai cercata in rete ne' scaricata.
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdint>
#include <string>
#include <vector>
#include "tchar.h"
#include "burn.h"
#include "unzip.h"
#include "../glue/sf2hd_glue_web.h"
#include "../glue/frame_bridge.h"

static std::string g_zip_path;
static uint64_t fnv(const void *data, size_t n, uint64_t h = 1469598103934665603ULL) {
    const uint8_t *p = (const uint8_t *)data;
    for (size_t i = 0; i < n; i++) { h ^= p[i]; h *= 1099511628211ULL; }
    return h;
}

// BurnExtLoadRom: legge la i-esima ROM del driver dallo zip locale.
// Ritorna 0 ok, 1 errore (convenzione FBNeo).
static INT32 load_rom(UINT8 *dest, INT32 *pn_wrote, INT32 i) {
    BurnRomInfo ri;
    if (BurnDrvGetRomInfo(&ri, i) != 0) return 1;
    unzFile z = unzOpen(g_zip_path.c_str());
    if (!z) return 1;
    INT32 rc = 1;
    // prova nome esatto e varianti aka
    for (int aka = 0; aka < 4 && rc != 0; aka++) {
        char *name = nullptr;
        if (BurnDrvGetRomName(&name, i, aka) != 0 || !name) continue;
        if (unzLocateFile(z, name, 2) != UNZ_OK) continue; // 2 = case-insensitive
        if (unzOpenCurrentFile(z) != UNZ_OK) continue;
        int got = unzReadCurrentFile(z, dest, ri.nLen);
        unzCloseCurrentFile(z);
        if (got == (int)ri.nLen) { if (pn_wrote) *pn_wrote = got; rc = 0; }
    }
    unzClose(z);
    if (rc != 0) { char *rname = nullptr; BurnDrvGetRomName(&rname, i, 0);
        fprintf(stderr, "ROM mancante nello zip: %s (%u byte, crc %08x)\n",
                rname ? rname : "?", ri.nLen, ri.nCrc); }
    return rc;
}

int main(int argc, char **argv) {
    std::string driver = "sf2ce", dump_frame, config_path = "sf2hdweb.json", hd_base, dump_list; bool selftest = false;
    int frames = 600;
    for (int i = 1; i < argc; i++) {
        std::string a = argv[i];
        auto next = [&]() { return i + 1 < argc ? argv[++i] : ""; };
        if (a == "--rom") g_zip_path = next();
        else if (a == "--driver") driver = next();
        else if (a == "--frames") frames = atoi(next());
        else if (a == "--dump-frame") dump_frame = next();
        else if (a == "--config") config_path = next();
        else if (a == "--hd-base") hd_base = next();
        else if (a == "--dump-list") dump_list = next();
        else if (a == "--selftest-list") selftest = true;
        else if (a == "--help") {
            printf("uso: sf2hdweb-headless [--driver sf2ce] [--rom /path/sf2ce.zip] "
                   "[--frames 600] [--dump-frame frame.raw] [--config sf2hdweb.json]\n");
            return 0;
        }
    }

    // Glue SF2HD senza Win32: config JSON (default se manca) + host_api.
    sf2web::Host host;
    bool have_cfg = host.cfg.load_json(config_path);
    // Niente compositor dummy qui: con image_size presente residency=1
    // spawnerebbe thread di caricamento e in WASM senza pthread abortisce
    // prima ancora dell'init. Il compositor vero lo crea hd_init in sync.
    printf("glue: config %s, base_dir=%s, lingua=%s, luce=%d, musica=%d, residency=%d\n",
           have_cfg ? "caricata" : "default", host.cfg.base_dir.c_str(),
           host.cfg.language.c_str(), host.cfg.light, host.cfg.music, host.cfg.residency);

    if (selftest) { size_t n = sf2web::hd_synthetic_list(1);
        printf("selftest lista sintetica: %zu byte, magic=%02x%02x%02x%02x\n", n,
               sf2web::hd_list_data()[0], sf2web::hd_list_data()[1],
               sf2web::hd_list_data()[2], sf2web::hd_list_data()[3]);
        if (!dump_list.empty()) { FILE *o = fopen(dump_list.c_str(), "wb");
            if (o) { fwrite(sf2web::hd_list_data(), 1, n, o); fclose(o); } }
        return n > 100 ? 0 : 5; }
    if (!hd_base.empty()) { sf2web::hd_init(hd_base, host.cfg.residency); sf2web::hd_set_gpu_ready(true); }
    BurnLibInit();
    printf("driver registrati (solo Capcom): %u\n", nBurnDrvCount);
    bool found = false;
    for (UINT32 i = 0; i < nBurnDrvCount; i++) {
        nBurnDrvActive = i;
        char *name = BurnDrvGetTextA(DRV_NAME);
        if (name && driver == name) { found = true; break; }
    }
    if (!found) { fprintf(stderr, "driver non trovato: %s\n", driver.c_str()); return 3; }
    printf("driver: %s — %s\n", BurnDrvGetTextA(DRV_NAME), BurnDrvGetTextA(DRV_FULLNAME));

    // Elenco ROM richieste (sempre: e' la specifica per l'utente).
    int roms = 0;
    for (UINT32 i = 0;; i++) {
        BurnRomInfo ri;
        if (BurnDrvGetRomInfo(&ri, i) != 0) break;
        roms++;
        char *rname = nullptr; BurnDrvGetRomName(&rname, i, 0);
        printf("  rom[%u] %-24s %8u byte crc %08x tipo %08x\n", i, rname ? rname : "?", ri.nLen, ri.nCrc, ri.nType);
    }
    printf("ROM richieste: %d\n", roms);

    if (g_zip_path.empty()) {
        printf("nessuna ROM fornita: passa --rom /path/%s.zip (zip locale tuo, mai scaricato da noi).\n",
               driver.c_str());
        BurnLibExit();
        return 2;
    }
    FILE *probe = fopen(g_zip_path.c_str(), "rb");
    if (!probe) {
        fprintf(stderr, "zip ROM non apribile: %s\n", g_zip_path.c_str());
        BurnLibExit();
        return 2;
    }
    fclose(probe);

    INT32 w = 384, h = 224;
    BurnDrvGetVisibleSize(&w, &h);
    nBurnBpp = 4;
    // Senza questo BurnHighCol resta il filler FBNeo (~0): palette tutta
    // bianca e framebuffer uniforme 0xff nonostante emulazione corretta.
    BurnHighCol = [](INT32 r, INT32 g, INT32 b, INT32) -> UINT32 {
        return ((UINT32)(r & 255) << 16) | ((UINT32)(g & 255) << 8) | (UINT32)(b & 255);
    }; // high_col24
    nBurnPitch = w * 4;
    // Margine obbligatorio: BurnDrvInit ricalcola nBurnSoundLen dagli FPS
    // reali del driver (sf2ce: 805 campioni a 48 kHz, non 800). Allocare
    // solo rate/60 faceva scrivere il driver fuori buffer -> heap corrotta
    // e free(): invalid pointer in BurnDrvExit dopo il primo frame.
    std::vector<uint8_t> fb((size_t)nBurnPitch * (h + 16), 0);
    pBurnDraw = fb.data();
    nBurnSoundRate = 48000;
    nBurnSoundLen = nBurnSoundRate / 60;
    const size_t audio_capacity = (size_t)nBurnSoundRate / 30; // >2x frame reale
    std::vector<int16_t> audio(audio_capacity * 2, 0);
    pBurnSoundOut = audio.data();
    BurnExtLoadRom = load_rom;

    if (BurnDrvInit() != 0) {
        fprintf(stderr, "BurnDrvInit fallita (ROM incomplete o CRC errati?)\n");
        BurnLibExit();
        return 4;
    }

    // Input: collega tutti i digitali a byte nostri, pattern sintetico.
    // BurnInputInfo.pVal punta gia' alle variabili del driver (CpsInp*):
    // va conservato e scritto quel puntatore. Assegnare ii.pVal su una
    // copia locale non collegava nulla (input sintetici mai arrivati).
    struct In { UINT8 *target = nullptr; UINT16 *starget = nullptr; std::string name; };
    std::vector<In> inputs;
    for (UINT32 i = 0;; i++) {
        BurnInputInfo ii;
        if (BurnDrvGetInputInfo(&ii, i) != 0) break;
        In in; in.name = ii.szName ? ii.szName : "?";
        if (ii.nType == BIT_ANALOG_ABS || ii.nType == BIT_ANALOG_REL) in.starget = ii.pShortVal;
        else in.target = ii.pVal;
        inputs.push_back(in);
    }
    printf("input collegati: %zu, framebuffer %dx%d, audio %d Hz/%d campioni\n",
           inputs.size(), w, h, nBurnSoundRate, nBurnSoundLen);

    uint64_t hash_fb = 1469598103934665603ULL, hash_au = hash_fb;
    for (int f = 0; f < frames; f++) {
        // Pattern deterministico: coin/start ai frame 60/120, poi direzioni+pugni a rotazione.
        for (auto &in : inputs) {
            if (!in.target || in.name.rfind("P1 ",0)!=0 && in.name.rfind("P2 ",0)!=0) continue; // DIP/reset intatti
            *in.target = 0;
            if (f >= 60 && f < 75 && in.name.find("Coin") != std::string::npos) *in.target = 1;
            if (f >= 120 && f < 135 && in.name.find("Start") != std::string::npos) *in.target = 1;
            if (f > 180 && (f / 30) % 4 == 0 && in.name.find("Right") != std::string::npos) *in.target = 1;
            if (f > 180 && (f / 30) % 4 == 2 && in.name.find("Weak Punch") != std::string::npos) *in.target = 1;
        }
        BurnDrvFrame();
        hash_fb = fnv(fb.data(), (size_t)nBurnPitch * h, hash_fb);
        hash_au = fnv(audio.data(), (size_t)nBurnSoundLen * 2 * sizeof(int16_t), hash_au);
        if ((f + 1) % 120 == 0)
            printf("frame %d hash_fb=%016llx hash_audio=%016llx\n", f + 1,
                   (unsigned long long)hash_fb, (unsigned long long)hash_au);
    }
    printf("OK %d frame hash_fb=%016llx hash_audio=%016llx\n", frames,
           (unsigned long long)hash_fb, (unsigned long long)hash_au);
    if (!dump_frame.empty()) {
        FILE *o = fopen(dump_frame.c_str(), "wb");
        if (o) { fwrite(fb.data(), 1, (size_t)nBurnPitch * h, o); fclose(o);
                 printf("framebuffer scritto in %s (%zu byte, %dx%d BGRA)\n",
                        dump_frame.c_str(), (size_t)nBurnPitch * h, w, h); }
    }
    if (!dump_list.empty() && sf2web::hd_list_size()) { FILE *o = fopen(dump_list.c_str(), "wb");
        if (o) { fwrite(sf2web::hd_list_data(), 1, sf2web::hd_list_size(), o); fclose(o);
                 printf("lista HD scritta in %s (%zu byte)\n", dump_list.c_str(), sf2web::hd_list_size()); } }
    { const auto &st = sf2web::hd_stats();
      printf("hd: hook=%llu composti=%llu presentati=%llu gpu=%llu cmds=%llu rects=%llu ragioni=%d/%d\n",
             (unsigned long long)st.hook_frames, (unsigned long long)st.composed,
             (unsigned long long)st.presented, (unsigned long long)st.on_gpu,
             (unsigned long long)st.cmds_last, (unsigned long long)st.rects_last,
             st.actor_reason[0], st.actor_reason[1]); }
    BurnDrvExit();
    BurnLibExit();
    return 0;
}
