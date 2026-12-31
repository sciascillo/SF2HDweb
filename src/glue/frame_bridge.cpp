// SF2HDweb Fase 2 — hook SF2HD reali senza Win32.
// Sf2hdFrameHook/Sf2hdProyectiles (chiamati dal driver CPS) costruiscono il
// frame_source con gli helper SF2HD gia' nel driver (OBJ latched, palette,
// layer info/geometry, render plane) e chiamano compositor::compose con
// gpu=GPU_SHOW: il painter serializza la gpu_list per web/renderer.js.
// Se il renderer JS non e' pronto (o manca arte) il core ripiega sul painter
// CPU nel buffer HD / sul frame nativo: mai un frame inventato.
#include "frame_bridge.h"
#include "sf2hd_glue_web.h"
#include "tchar.h"
#include "burn.h"
#include "drv/capcom/cps.h"
#include "sf2hd/core/sf2hd_fx.h"
#include <cstdio>
#include <cstring>
#include <memory>
#include <vector>

namespace {
using namespace sf2hd;
std::unique_ptr<compositor> g_comp;
sf2web::Host g_host;
sf2web::HdStats g_stats;
bool g_gpu_ready = false;
std::vector<uint8_t> g_list, g_store;
std::vector<uint32_t> g_hd((size_t)HD_W * HD_H, 0), g_native((size_t)NATIVE_W * NATIVE_H, 0);
std::vector<uint8_t> g_scratch((size_t)NATIVE_W * NATIVE_H * 4, 0);
obj_entry g_objs[0x100], g_newer[2][0x100];
uint16_t g_palette[0xc00];
uint8_t *g_tilemap[4] = {nullptr, nullptr, nullptr, nullptr};
int g_draw_mask = 0;
unsigned g_proy_azules = 0, g_proy_viejas = 0;
fx::notas g_proy_notas;
uint32_t g_mask_r = 0, g_mask_g = 0, g_mask_b = 0, g_key = 0x00ff00fe;

void put32(std::vector<uint8_t> &v, uint32_t x) { size_t at = v.size(); v.resize(at + 4); memcpy(&v[at], &x, 4); }
void put16(std::vector<uint8_t> &v, int16_t x) { size_t at = v.size(); v.resize(at + 2); memcpy(&v[at], &x, 2); }

uint32_t expand(uint32_t value, uint32_t mask) {
    if (!mask) return 0; int shift = 0; while (!((mask >> shift) & 1)) shift++;
    uint32_t top = mask >> shift, v = (value & mask) >> shift;
    return (v * 255 + top / 2) / top;
}
uint32_t to_argb(uint32_t p) { return 0xff000000u | (expand(p, g_mask_r) << 16) | (expand(p, g_mask_g) << 8) | expand(p, g_mask_b); }
void prepare_format() {
    g_mask_r = BurnHighCol(255, 0, 0, 0); g_mask_g = BurnHighCol(0, 255, 0, 0); g_mask_b = BurnHighCol(0, 0, 255, 0);
    g_key = 0x00ff00fe;
    if (CpsPal) for (int i = 0; i < 0xc00; i++) if ((CpsPal[i] & 0xffffff) == g_key) { g_key = (g_key + 0x010203) & 0xffffff; i = -1; }
}
void convert(const uint8_t *src, int pitch, uint32_t *argb, bool keyed,
             int x0 = 0, int y0 = 0, int x1 = NATIVE_W, int y1 = NATIVE_H) {
    for (int y = y0; y < y1; y++) {
        const uint32_t *in = (const uint32_t *)(src + (size_t)y * pitch);
        uint32_t *out = argb + (size_t)y * NATIVE_W;
        for (int x = x0; x < x1; x++) out[x] = (keyed && (in[x] & 0xffffff) == g_key) ? 0 : to_argb(in[x]);
    }
}
bool render_plane(void *, int kind, int a, int b, uint32_t *argb) {
    uint32_t *p = (uint32_t *)g_scratch.data();
    for (size_t i = 0; i < (size_t)NATIVE_W * NATIVE_H; i++) p[i] = g_key;
    if (Sf2hdCps1RenderPlane(kind, a, b, g_draw_mask, g_scratch.data(), NATIVE_W * 4)) return false;
    convert(g_scratch.data(), NATIVE_W * 4, argb, true);
    return true;
}
bool render_plane_rect(void *, int kind, int a, int b, uint32_t *argb, int x0, int y0, int x1, int y1) {
    if (x0 < 0 || y0 < 0 || x1 > NATIVE_W || y1 > NATIVE_H || x0 >= x1 || y0 >= y1) return false;
    uint32_t *p = (uint32_t *)g_scratch.data();
    for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) p[(size_t)y * NATIVE_W + x] = g_key;
    if (Sf2hdCps1RenderPlane(kind, a, b, g_draw_mask, g_scratch.data(), NATIVE_W * 4)) return false;
    convert(g_scratch.data(), NATIVE_W * 4, argb, true, x0, y0, x1, y1);
    return true;
}
bool tilemap_cell(void *, int layer, int col, int row, uint16_t &code, uint16_t &attr) {
    if (layer < 1 || layer > 3 || !g_tilemap[layer]) return false;
    int index;
    if (layer == 1) index = (row & 0x1f) + ((col & 0x3f) << 5) + ((row & 0x20) << 6);
    else if (layer == 2) index = (row & 0x0f) + ((col & 0x3f) << 4) + ((row & 0x30) << 6);
    else index = (row & 0x07) + ((col & 0x3f) << 3) + ((row & 0x38) << 6);
    const uint16_t *cell = (const uint16_t *)(g_tilemap[layer] + (size_t)index * 4);
    code = BURN_ENDIAN_SWAP_INT16(cell[0]); attr = BURN_ENDIAN_SWAP_INT16(cell[1]);
    return true;
}
uint32_t plane_color(void *, int index) {
    if (index < 0 || index >= 0xc00 || !CpsPal) return 0;
    return to_argb(CpsPal[index ^ 15]);
}
uint8_t ram8(void *, uint32_t address) {
    if ((address & 0xff0000) != 0xff0000 || !CpsRamFF) return 0;
#ifdef LSB_FIRST
    return CpsRamFF[(address & 0xffff) ^ 1];
#else
    return CpsRamFF[address & 0xffff];
#endif
}

// --- serializzazione gpu_list (formato in frame_bridge.h) ---
void serialize_list(const gpu_list &l) {
    g_list.clear();
    uint32_t ncmd = 0; for (int i = 0; i < l.passes; i++) ncmd += l.pass[i].count;
    // rects/pixels/alpha totali: dai campi first+count massimi
    uint32_t nrect = 0, npix = 0, nalpha = 0;
    for (uint32_t i = 0; i < ncmd; i++) { const gpu_cmd &c = l.cmds[i];
        if (c.kind == CMD_IMAGE) nrect = std::max(nrect, c.first + c.rects);
        else if (c.kind == CMD_NATIVE) npix = std::max(npix, c.data + (uint32_t)(c.w * c.h));
        else nalpha = std::max(nalpha, c.data + (uint32_t)(c.w * c.h)); }
    put32(g_list, 0x4c573253u); put32(g_list, 1); put32(g_list, ncmd); put32(g_list, nrect);
    put32(g_list, npix); put32(g_list, nalpha); put32(g_list, (uint32_t)l.passes);
    put32(g_list, l.behind ? 1 : 0); put32(g_list, l.levels ? 1 : 0);
    put32(g_list, l.passes ? l.pass[0].clear : 0); put32(g_list, 0); put32(g_list, 0);
    for (int i = 0; i < 2; i++) { const cmd_pass &p = l.pass[i];
        put32(g_list, p.first); put32(g_list, p.count); put32(g_list, p.clear);
        put32(g_list, p.alpha ? 1 : 0); put32(g_list, p.aux ? 1 : 0); put32(g_list, p.hud ? 1 : 0); }
    if (l.levels) g_list.insert(g_list.end(), l.levels, l.levels + 256);
    for (uint32_t i = 0; i < ncmd; i++) { const gpu_cmd &c = l.cmds[i];
        uint32_t flags = (c.flip_x ? 1 : 0) | (c.flip_y ? 2 : 0) | (c.opaque ? 4 : 0) |
            (c.scaled ? 8 : 0) | (c.levels ? 16 : 0) | (c.aux ? 32 : 0) | (c.keep ? 64 : 0) |
            (c.soft ? 128 : 0) | (c.div ? 256 : 0) | (c.s3 ? 512 : 0);
        put32(g_list, c.kind); put32(g_list, c.how); put32(g_list, flags);
        put32(g_list, c.desat | ((uint32_t)c.level << 8) | ((uint32_t)c.zone << 16));
        put32(g_list, c.mat | ((uint32_t)c.step << 8));
        put32(g_list, c.tex.id); put32(g_list, c.tex.gen);
        put32(g_list, c.base.id); put32(g_list, c.base.gen);
        put32(g_list, c.table.id); put32(g_list, c.table.gen);
        put32(g_list, c.map.id); put32(g_list, c.map.gen);
        put32(g_list, c.first); put32(g_list, c.rects);
        put32(g_list, (uint32_t)c.x); put32(g_list, (uint32_t)c.y);
        put32(g_list, (uint32_t)c.w); put32(g_list, (uint32_t)c.h);
        put32(g_list, c.data); put32(g_list, c.rgb);
        put32(g_list, (uint32_t)c.tw); put32(g_list, (uint32_t)c.th); put32(g_list, 0); }
    for (uint32_t i = 0; i < nrect; i++) { const cmd_rect &r = l.rects[i];
        put16(g_list, r.dx); put16(g_list, r.dy); put16(g_list, r.dw); put16(g_list, r.dh);
        put16(g_list, r.sx); put16(g_list, r.sy); put16(g_list, r.sw); put16(g_list, r.sh); }
    for (uint32_t i = 0; i < npix; i++) put32(g_list, l.pixels[i]);
    if (nalpha) { g_list.insert(g_list.end(), l.alpha, l.alpha + nalpha);
        while (g_list.size() & 3) g_list.push_back(0); }
    g_stats.cmds_last = ncmd; g_stats.rects_last = nrect;
}
gpu_why paint_cb(void *, const gpu_list &l) {
    serialize_list(l);
    return g_gpu_ready ? GPU_DONE : GPU_NOT_READY;  // NOT_READY: painter CPU di riserva
}
} // namespace

namespace sf2web {
bool hd_init(const std::string &base_dir, int residency) {
    g_host.cfg.base_dir = base_dir;
    auto comp = std::unique_ptr<compositor>(new compositor());
    host_api host = g_host.api();
    // Web senza pthread (niente COOP/COEP garantiti): residency sincrona per
    // combattimento; con hosting COOP/COEP si passa a RESIDENCY_FIGHT.
    comp->set_residency(host, residency == 0 ? RESIDENCY_ALL : RESIDENCY_FIGHT_SYNC);
    comp->set_lazy_screens(true); comp->set_prune(true);
    comp->set_early_load(true); comp->set_edge_optional(true);
    comp->set_stage_screens(true); comp->set_mirror_fix(true);
    comp->set_scene_majority(60, 85);
    comp->store_enable(true);  // prima del caricamento, come richiede il core
    comp->use_paks(host, "sf2hd/paks/paks.idx");
    // pack_list: valore combat_pack= di sf2hd/sf2hd.ini (deve coincidere
    // byte per byte con quello registrato nel catalogo), fallback txt.
    std::string pack;
    { std::string ini;
      if (host.read_file(host.user, "sf2hd/sf2hd.ini", ini)) {
          size_t at = ini.find("combat_pack=");
          if (at != std::string::npos) { at += 12; size_t end = ini.find('\n', at);
              pack = ini.substr(at, end == std::string::npos ? end : end - at);
              while (!pack.empty() && (pack.back() == '\r' || pack.back() == ' ')) pack.pop_back(); } }
      if (pack.empty()) { std::string txt;
          if (host.read_file(host.user, "sf2hd/combat_pack-v24u.txt", txt)) {
              while (!txt.empty() && (txt.back() == '\n' || txt.back() == '\r')) txt.pop_back();
              pack = txt; } } }
    bool any = !pack.empty() && comp->load_catalog(host, "sf2hd/catalog-v20.bin", pack);
    if (!any && !pack.empty()) {  // senza catalogo: pack singoli separati da ';'
        for (size_t pos = 0; pos <= pack.size(); ) { size_t end = pack.find(';', pos);
            if (end == std::string::npos) end = pack.size();
            std::string one = pack.substr(pos, end - pos); pos = end + 1;
            if (!one.empty() && comp->load_pack(host, one.c_str())) any = true; } }
    g_stats.catalog_loaded = any ? 1 : 0;
    if (!any) { fprintf(stderr, "[sf2hdweb] nessun catalogo/pack in %s: frame nativo\n", base_dir.c_str()); return false; }
    gpu_painter p; p.user = nullptr; p.paint = paint_cb; p.check = nullptr; p.step = 6;
    comp->set_gpu_painter(&p);
    g_stats.poses = comp->pose_count(); g_stats.textures = comp->texture_count();
    g_comp = std::move(comp);
    fprintf(stderr, "[sf2hdweb] catalogo caricato: pose=%d texture=%d\n", g_stats.poses, g_stats.textures);
    return true;
}
void hd_shutdown() { g_comp.reset(); g_stats.catalog_loaded = 0; }
void hd_set_gpu_ready(bool ready) { g_gpu_ready = ready; }
const HdStats &hd_stats() { return g_stats; }
const uint8_t *hd_list_data() { return g_list.data(); }
size_t hd_list_size() { return g_list.size(); }
const uint8_t *hd_store_data() { return g_store.data(); }
size_t hd_store_size() { return g_store.size(); }
const uint32_t *hd_frame_argb() { return g_hd.data(); }
bool hd_store_snapshot() {
    if (!g_comp) return false;
    g_store.clear();
    auto fn = [](void *, const store_view &v) {
        put32(g_store, 0x53573253u); put32(g_store, 1); put32(g_store, (uint32_t)v.items_n);
        put32(g_store, v.epoch); put32(g_store, (uint32_t)v.frame_n); put32(g_store, v.frame_gaps ? 1 : 0);
        for (size_t i = 0; i < v.items_n; i++) { const store_item &it = v.items[i];
            const char *name = it.name ? it.name : ""; uint32_t nl = (uint32_t)strlen(name);
            put32(g_store, it.id); put32(g_store, it.gen); put32(g_store, (uint32_t)it.w);
            put32(g_store, (uint32_t)it.h); put32(g_store, nl);
            put32(g_store, (uint32_t)((size_t)it.w * it.h * 4));
            g_store.insert(g_store.end(), name, name + nl);
            while (g_store.size() & 3) g_store.push_back(0);
            const uint8_t *px = (const uint8_t *)it.px;
            if (px) g_store.insert(g_store.end(), px, px + (size_t)it.w * it.h * 4); }
        for (size_t i = 0; i < v.frame_n; i++) { put32(g_store, v.frame[i].id); put32(g_store, v.frame[i].gen); }
    };
    g_comp->store_access(fn, nullptr);
    return !g_store.empty();
}
size_t hd_synthetic_list(uint32_t tick) {
    // Lista sintetica: 1 IMAGE (tex store 0x10000001 gen1, rect flip+level),
    // 1 NATIVE 4x2, 1 SHADE ellisse-ish. Solo per test renderer/parser.
    gpu_cmd cmds[3] = {}; cmd_rect rects[2] = {};
    uint32_t pixels[8] = {0xffff0000,0xff00ff00,0xff0000ff,0xffffff00,0xff00ffff,0xffff00ff,0xffffffff,0xff000000};
    uint8_t alpha[16]; for (int i = 0; i < 16; i++) alpha[i] = (uint8_t)(i * 17);
    cmds[0].kind = CMD_IMAGE; cmds[0].flip_x = (tick & 1) != 0; cmds[0].level = 12; cmds[0].zone = 200;
    cmds[0].tex = {0x10000001u, 1}; cmds[0].first = 0; cmds[0].rects = 2; cmds[0].tw = 64; cmds[0].th = 64;
    rects[0] = {100, 80, 64, 64, 0, 0, 64, 64}; rects[1] = {300, 80, 32, 64, 32, 0, 32, 64};
    cmds[1].kind = CMD_NATIVE; cmds[1].x = 10; cmds[1].y = 10; cmds[1].w = 4; cmds[1].h = 2; cmds[1].data = 0;
    cmds[2].kind = CMD_SHADE; cmds[2].x = 500; cmds[2].y = 400; cmds[2].w = 4; cmds[2].h = 4; cmds[2].data = 0; cmds[2].rgb = 0x102030;
    gpu_list l = {}; l.cmds = cmds; l.rects = rects; l.pixels = pixels; l.alpha = alpha;
    l.passes = 1; l.pass[0] = {0, 3, 0xff101018u, false, false, false};
    serialize_list(l);
    return g_list.size();
}
} // namespace sf2web

// Hook chiamati dal driver CPS (prima stub inerti in stubs.cpp).
void Sf2hdProyectiles(const unsigned char *ram) {
    if (!ram) return;
    sf2hd::fx::apuntar([ram](unsigned a) { return int(ram[(a & 0xffff) ^ 1]); }, g_proy_notas);
    for (int k = 0; k < 8; k++) {
        const unsigned s = 0x98b6u - unsigned(k) * 0xc0u; if (!ram[s ^ 1]) continue;
        const unsigned dueno = (unsigned(ram[(s + 0x26) ^ 1]) << 8) | ram[(s + 0x27) ^ 1];
        if (dueno != 0x83be && dueno != 0x86be) continue;
        if (ram[(s + 0x13) ^ 1] == 1) g_proy_azules &= ~(1u << k); else g_proy_azules |= 1u << k;
        g_proy_viejas &= ~(1u << k);
        for (int j = 0; j < 8; j++) { const unsigned q = 0x98b6u - unsigned(j) * 0xc0u;
            if (j != k && !ram[q ^ 1] && ((unsigned(ram[(q + 0x26) ^ 1]) << 8) | ram[(q + 0x27) ^ 1]) == dueno)
                g_proy_viejas |= 1u << j; }
    }
}
void Sf2hdFrameHook() {
    g_stats.hook_frames++;
    if (!g_comp || !pBurnDraw || nBurnBpp != 4) return;
    const char *name = BurnDrvGetTextA(DRV_NAME);
    if (!name || strcmp(name, "sf2ce") != 0) return;
    const UINT16 *list = nullptr; INT32 count = 0, order[4];
    if (Sf2hdCps1ObjList(&list, &count) || count > 0x100) return;
    if (Sf2hdCps1LayerInfo(order, &g_draw_mask)) return;
    for (INT32 i = 0; i < count; i++) { obj_entry &o = g_objs[i];
        o.x = BURN_ENDIAN_SWAP_INT16(list[i * 4]); o.y = BURN_ENDIAN_SWAP_INT16(list[i * 4 + 1]);
        o.code = BURN_ENDIAN_SWAP_INT16(list[i * 4 + 2]); o.attr = BURN_ENDIAN_SWAP_INT16(list[i * 4 + 3]);
        o.mapped = GfxRomBankMapper(GFXTYPE_SPRITES, o.code); }
    uint32_t valid = 0;
    { const UINT16 *ram = Sf2hdCpsPalSrc(); const UINT16 *start = ram;
      INT32 ctrl = CpsReg ? CpsReg[nCpsPalCtrlReg] : 0;
      for (int page = 0; page < 6; page++) {
          if (ctrl & (1 << page)) { for (int i = 0; i < 0x200; i++) g_palette[page * 0x200 + i] = BURN_ENDIAN_SWAP_INT16(*ram++); valid |= 1u << page; }
          else if (ram != start) ram += 0x200; } }
    prepare_format();
    convert(pBurnDraw, nBurnPitch, g_native.data(), false);
    frame_source src;
    src.objs = g_objs; src.obj_count = count;
    src.palette_raw = g_palette; src.palette_valid_pages = valid;
    for (int i = 0; i < 4; i++) src.layer_order[i] = order[i];
    src.backdrop_argb = CpsPal ? to_argb(CpsPal[0xbff ^ 15]) : 0xff000000u;
    src.native_argb = g_native.data();
    src.proy_azules = g_proy_azules; src.proy_viejas = g_proy_viejas; src.proy_notas = &g_proy_notas;
    src.ram8 = ram8; src.render_plane = render_plane; src.render_plane_rect = render_plane_rect;
    src.tilemap_cell = tilemap_cell; src.plane_color = plane_color;
    src.guard_lag_frames = 3;
    for (int k = 0; k < 2; k++) { UINT16 raw[0x100 * 4]; INT32 n = 0;
        if (Sf2hdCps1ObjListAhead(k + 1, raw, &n) || n > 0x100) continue;
        for (INT32 i = 0; i < n; i++) { obj_entry &o = g_newer[k][i];
            o.x = BURN_ENDIAN_SWAP_INT16(raw[i * 4]); o.y = BURN_ENDIAN_SWAP_INT16(raw[i * 4 + 1]);
            o.code = BURN_ENDIAN_SWAP_INT16(raw[i * 4 + 2]); o.attr = BURN_ENDIAN_SWAP_INT16(raw[i * 4 + 3]);
            o.mapped = GfxRomBankMapper(GFXTYPE_SPRITES, o.code); }
        src.newer_objs[k] = g_newer[k]; src.newer_obj_count[k] = n; }
    for (int layer = 1; layer <= 3; layer++) {
        static const int period[4] = {0, 512, 1024, 2048};
        INT32 sx = 0, sy = 0, start = 0; UINT16 *rows = nullptr; g_tilemap[layer] = nullptr;
        if (Sf2hdCps1LayerGeometry(layer, &sx, &sy, &g_tilemap[layer], &rows, &start) == 0) {
            src.layers[layer].enabled = (g_draw_mask & (1 << layer)) != 0;
            src.layers[layer].scroll_x = sx; src.layers[layer].scroll_y = sy;
            src.layers[layer].rowscroll = rows; src.layers[layer].rowscroll_start = start;
            src.layers[layer].period = period[layer]; } }
    g_comp->update_residency(src);
    src.gpu = GPU_SHOW;
    frame_result result;
    bool presented = g_comp->compose(src, g_hd.data(), result);
    g_stats.composed++; if (presented) g_stats.presented++;
    if (result.on_gpu) g_stats.on_gpu++;
    g_stats.actor_reason[0] = result.actor_reason[0];
    g_stats.actor_reason[1] = result.actor_reason[1];
}
