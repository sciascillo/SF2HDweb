// SF2HDweb Fase 1 — stub frontend.
// Simboli che in FBNeo fornisce il frontend (Win32/SDL) o il glue SF2HD
// originale: qui versioni minime e oneste. Gli hook SF2HD/musica sono no-op
// in Fase 1 (presentazione nativa); Fase 2 li collega a compositor/WebAudio.
// Lua training = Fase 5, netplay = Fase 6: hook presenti ma inerti.
#include "tchar.h"
#include "burn.h"
enum LuaMemHookType : int;
void CallRegisteredLuaMemHook(unsigned int, int, unsigned int, LuaMemHookType);
#include "sf2hd/sf2hd_music.h"
#include <cstring>

// Percorsi app (frontend): stringhe vuote = directory corrente.
TCHAR szAppHiscorePath[MAX_PATH] = "";
TCHAR szAppBlendPath[MAX_PATH] = "";
TCHAR szAppEEPROMPath[MAX_PATH] = "";
TCHAR szAppHDDPath[MAX_PATH] = "";

bool bDoIpsPatch = false;
void IpsApplyPatches(UINT8 *, char *) {}
void Reinitialise() {}

// Stato frontend/netplay Fightcade: offline, niente recording.
int bDrvOkay = 0;
int kNetGame = 0;
int kNetSpectator = 0;
int kNetVersion = 0;
INT32 is_netgame_or_recording() { return 0; }

void CallRegisteredLuaMemHook(unsigned int, int, unsigned int, LuaMemHookType) {}
short AnalogDeadZone(short v) { return v; }

// Hook presentazione SF2HD: implementati in frame_bridge.cpp (Fase 2).

// Musica SF2HD: Fase 1 nativa, niente sostituzione (mute = 0: suona l'originale).
extern "C" {
unsigned int sf2music_fm_mute = 0, sf2music_oki_mute = 0;
void Sf2MusicInit(const unsigned char *, int, const unsigned char *, const char *) {}
void Sf2MusicExit(void) {}
void Sf2MusicReset(void) {}
void Sf2MusicRestore(void) {}
int Sf2MusicDelivery(void) { return 0; }
void Sf2MusicPermit(int) {}
void Sf2MusicStore(unsigned short, unsigned char) {}
void Sf2MusicYM(int, int) {}
void Sf2MusicOKIStart(int, int) {}
void Sf2MusicContext(const unsigned char *) {}
void Sf2MusicPrepare(int) {}
void Sf2MusicMix(short *, int) {}
void Sf2MusicConfigure(int, int) {}
void Sf2MusicBeginFrame(void) {}
void Sf2MusicEndFrame(void) {}
void Sf2MusicResim(int) {}
void Sf2MusicNetSave(const void *, int, int) {}
void Sf2MusicNetLoadBegin(const void *) {}
void Sf2MusicNetLoadEnd(void) {}
void Sf2MusicNetFree(const void *) {}
}
