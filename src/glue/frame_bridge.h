// SF2HDweb Fase 2 — bridge frame_cmds/gpu_list verso il renderer browser.
// Il core SF2HD decide (decide) e il suo gpu_painter ci consegna la gpu_list
// (sf2hd_gpu_list.h): qui la serializziamo in un buffer binario versionato
// che web/renderer.js esegue in WebGPU (o Canvas2D). Nessun puntatore
// attraversa il confine WASM/JS: texture nominate da store id+gen.
#pragma once
#include <cstddef>
#include <cstdint>
#include <string>

namespace sf2web {

// Formato lista v1 (little-endian, tutto u32 salvo rect i16):
//  header 12 u32: magic 'S2WL', ver=1, cmds, rects, pixels, alpha, passes,
//                 behind, levels_flag, clear0, reserved, reserved
//  pass[2] x 6 u32: first,count,clear,alpha,aux,hud
//  levels: 256 byte (presenti solo se levels_flag)
//  cmd[cmds] x 24 u32 (vedi frame_bridge.cpp / renderer.js parseList)
//  rect[rects] x 8 i16: dx,dy,dw,dh,sx,sy,sw,sh
//  pixels[pixels] u32 ARGB (CMD_NATIVE), alpha[alpha] u8 (CMD_SHADE)
// Formato store v1: header 6 u32 magic 'S2WS',ver,items,epoch,frame_refs,gaps
//  item: id,gen,w,h,name_len,px_bytes, nome utf8 padded4, pixel ARGB w*h
//  frame_refs: coppie id,gen usate dall'ultimo frame composto.

struct HdStats {
    uint64_t hook_frames = 0, composed = 0, presented = 0, on_gpu = 0;
    uint64_t cmds_last = 0, rects_last = 0;
    int catalog_loaded = 0, poses = 0, textures = 0;
    int actor_reason[2] = {6, 6};
};

// Carica catalogo/pak dalla base locale importata dall'utente
// (sf2hd/catalog-v20.bin, sf2hd/paks/paks.idx sotto base_dir).
// false = nessun arte: si presenta il frame nativo, come l'originale.
bool hd_init(const std::string &base_dir, int residency);
void hd_shutdown();
void hd_set_gpu_ready(bool ready);   // true: painter ritorna GPU_DONE
const HdStats &hd_stats();
const uint8_t *hd_list_data(); size_t hd_list_size();
const uint8_t *hd_store_data(); size_t hd_store_size();  // snapshot su richiesta
bool hd_store_snapshot();            // serializza store_view corrente
const uint32_t *hd_frame_argb();     // fallback CPU 1536x896 (se presentato)
// Lista sintetica deterministica (test senza ROM/arte): IMAGE/NATIVE/SHADE.
size_t hd_synthetic_list(uint32_t tick);
} // namespace sf2web
