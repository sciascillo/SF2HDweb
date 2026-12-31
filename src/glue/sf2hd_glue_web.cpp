#include "sf2hd_glue_web.h"
#include <cstdio>
#include <cstring>
#include <cstdlib>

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
    // load_rgba / image_size: in browser li fornisce il frontend JS
    // (createImageBitmap); headless restano null e il core usa i pak.
    a.load_rgba = nullptr;
    a.image_size = nullptr;
    a.worker_begin = nullptr;
    return a;
}

} // namespace sf2web
