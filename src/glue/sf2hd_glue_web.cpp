#include "sf2hd_glue_web.h"
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <cstdint>
#include <png.h>

namespace sf2web {
namespace {

std::string join(const std::string &base, const char *path) {
    if (!path) return base;
    if (path[0] == '/' || base.empty() || base == ".") return path;
    return base + "/" + path;
}
bool read_all(const std::string &full, std::string &out) {
    FILE *f = fopen(full.c_str(), "rb");
    if (!f) return false;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (n < 0) { fclose(f); return false; }
    out.resize((size_t)n);
    bool ok = n == 0 || fread(&out[0], 1, (size_t)n, f) == (size_t)n;
    fclose(f);
    return ok;
}
// Parser JSON volutamente minimale per config piatte nostre:
// cerca "chiave" : valore (stringa, true/false, numero). Niente dipendenze.
bool json_string(const std::string &s, const char *key, std::string &out) {
    std::string pat = std::string("\"") + key + "\"";
    size_t p = s.find(pat);
    if (p == std::string::npos) return false;
    p = s.find(':', p + pat.size());
    if (p == std::string::npos) return false;
    p = s.find('"', p);
    if (p == std::string::npos) return false;
    size_t q = s.find('"', p + 1);
    if (q == std::string::npos) return false;
    out = s.substr(p + 1, q - p - 1);
    return true;
}
bool json_bool(const std::string &s, const char *key, bool &out) {
    std::string pat = std::string("\"") + key + "\"";
    size_t p = s.find(pat);
    if (p == std::string::npos) return false;
    p = s.find(':', p + pat.size());
    if (p == std::string::npos) return false;
    if (s.compare(p, 6, ": true") == 0 || s.compare(p, 5, ":true") == 0) { out = true; return true; }
    if (s.compare(p, 7, ": false") == 0 || s.compare(p, 6, ":false") == 0) { out = false; return true; }
    return false;
}
bool json_int(const std::string &s, const char *key, int &out) {
    std::string pat = std::string("\"") + key + "\"";
    size_t p = s.find(pat);
    if (p == std::string::npos) return false;
    p = s.find(':', p + pat.size());
    if (p == std::string::npos) return false;
    out = atoi(s.c_str() + p + 1);
    return true;
}

bool cb_read_file(void *user, const char *path, std::string &bytes) {
    auto *h = (Host *)user;
    return read_all(join(h->cfg.base_dir, path), bytes);
}
bool cb_read_blob(void *user, const char *path, std::vector<unsigned char> &bytes) {
    std::string s;
    if (!cb_read_file(user, path, s)) return false;
    bytes.assign(s.begin(), s.end());
    return true;
}
bool cb_read_range(void *user, const char *path, std::uint64_t offset,
                   std::size_t size, std::vector<unsigned char> &bytes) {
    auto *h = (Host *)user;
    FILE *f = fopen(join(h->cfg.base_dir, path).c_str(), "rb");
    if (!f) return false;
    if (fseek(f, (long)offset, SEEK_SET) != 0) { fclose(f); return false; }
    bytes.resize(size);
    size_t got = fread(bytes.data(), 1, size, f);
    fclose(f);
    bytes.resize(got);
    return got == size;
}
bool cb_image_size(void *user, const char *path, int &width, int &height) {
    std::string b; if (!cb_read_file(user, path, b) || b.size() < 24) return false;
    const unsigned char *p = (const unsigned char *)b.data();
    if (memcmp(p, "\x89PNG\r\n\x1a\n", 8) != 0 || memcmp(p + 12, "IHDR", 4) != 0) return false;
    width = (p[16] << 24) | (p[17] << 16) | (p[18] << 8) | p[19];
    height = (p[20] << 24) | (p[21] << 16) | (p[22] << 8) | p[23];
    return width > 0 && height > 0;
}
bool cb_load_rgba(void *user, const char *path, std::vector<std::uint32_t> &argb, int &width, int &height) {
    // Il core rifiuta ogni pack se load_rgba e' null (anche con pak):
    // senza decoder PNG nessun arte HD veniva caricata.
    std::string b; if (!cb_read_file(user, path, b) || b.empty()) return false;
    png_image img; memset(&img, 0, sizeof(img)); img.version = PNG_IMAGE_VERSION;
    if (!png_image_begin_read_from_memory(&img, b.data(), b.size())) return false;
    img.format = PNG_FORMAT_RGBA;
    width = (int)img.width; height = (int)img.height;
    std::vector<unsigned char> rgba(PNG_IMAGE_SIZE(img));
    if (!png_image_finish_read(&img, nullptr, rgba.data(), 0, nullptr)) return false;
    argb.resize((size_t)width * height);
    for (size_t i = 0; i < argb.size(); i++) {
        const unsigned char *px = &rgba[i * 4];
        argb[i] = ((std::uint32_t)px[3] << 24) | ((std::uint32_t)px[0] << 16) |
                  ((std::uint32_t)px[1] << 8) | px[2];
    }
    return true;
}
void cb_log(void *, const char *text) { fprintf(stderr, "[sf2hd] %s\n", text ? text : ""); }
void cb_progress(void *, int done, int total) {
    fprintf(stderr, "[sf2hd] catalogo %d/%d\n", done, total);
}
} // namespace

bool Config::load_json(const std::string &path) {
    std::string s;
    if (!read_all(path, s)) return false;
    json_string(s, "base_dir", base_dir);
    json_string(s, "language", language);
    json_bool(s, "light", light);
    json_bool(s, "music", music);
    json_int(s, "residency", residency);
    return true;
}

sf2hd::host_api Host::api() {
    sf2hd::host_api a;
    a.user = this;
    a.read_file = cb_read_file;
    a.read_blob = cb_read_blob;
    a.read_range = cb_read_range;
    a.log = cb_log;
    a.progress = cb_progress;
    a.load_rgba = cb_load_rgba;
    a.image_size = cb_image_size;
    a.worker_begin = nullptr;
    return a;
}

} // namespace sf2web
