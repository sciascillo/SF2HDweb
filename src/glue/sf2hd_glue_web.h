// SF2HDweb — glue SF2HD senza Win32 (Fase 1).
// Sostituisce sf2hd_fbneo.cpp / sf2hd_idioma.h (GetModuleFileNameW, INI Win32,
// registro) con: host_api su filesystem locale (in browser: MEMFS/OPFS montato
// da Emscripten) e configurazione JSON con default incorporati.
#pragma once
#include <string>
#include "sf2hd/core/sf2hd_core.h"

namespace sf2web {

struct Config {
    std::string base_dir = ".";      // radice asset SF2HD (paks/, catalogo...)
    std::string language = "es";     // idioma originale; "it" da aggiungere Fase 4
    bool light = true;               // illuminazione dinamica
    bool music = true;               // musica nuova MP3/Opus
    int residency = 1;               // 0=tutto, 1=per-combattimento, 2=sync test
    // Carica JSON semplice (chiavi piatte stringa/bool/numero). Se il file
    // manca o e' illeggibile restano i default: mai un errore fatale.
    bool load_json(const std::string &path);
};

// Host per il core SF2HD: legge file/range dal filesystem, decodifica RGBA
// via stb-like minimale? No: in Fase 1 load_rgba usa il decoder PNG del
// frontend browser (createImageBitmap) o resta non disponibile headless.
// Qui: read_file/read_blob/read_range/log/progress reali su stdio.
struct Host {
    Config cfg;
    sf2hd::host_api api();
};

} // namespace sf2web
