# SF2HDweb — Fase 6: online WebRTC rollback (2026-12-31)

Ultima fase del piano. Online **opzionale, P2P, senza server nostri e senza
Fightcade**: due utenti, ciascuno con la propria copia locale di ROM e
pacchetto SF2HD importati nel browser. In rete viaggiano solo input,
checksum e, al resync, un save state. ROM/asset non vengono mai caricati,
inviati o sincronizzati.

## Fatto e verificato ✅

### 1. Netcode rollback deterministico (`web/netcode.js`)
- Stile GGPO: input delay configurabile 0–8 frame, predizione
  ripeti-ultimo-input, ring buffer snapshot (save state + stato musica),
  rollback e risimulazione fino a 16 frame, statistiche
  (rollback/frame/max/predetti).
- Pacchetti input con **ridondanza** (ultimi 8 frame per pacchetto):
  perdite sul canale non affidabile non fermano la partita.
- **Checksum per frame** (FNV-1a sullo save state) scambiato sul frame
  confermato: desync rilevato appena entrambi gli input sono veri.
- **Resync**: l'host invia stato confermato (base64 sul canale affidabile),
  il guest lo applica e riparte; automatico su desync o rollback oltre
  finestra.
- `recommendedDelay(ping, jitter)`: delay consigliato dal ping misurato.

### 2. Trasporto WebRTC (`web/webrtc.js`)
- Due DataChannel: `inputs` non ordinato/non affidabile
  (`maxRetransmits: 0`, bassa latenza), `control` affidabile/ordinato
  (config, ready, ping/pong, resync, spettatori).
- **Signaling manuale copia/incolla**: codice stanza = SDP offerta
  base64url con candidati ICE inclusi; il guest restituisce un codice
  risposta; nessun server di signaling, nessun account, nessuna stanza
  pubblica. STUN pubblico configurabile (default Google), campo libero
  per un TURN proprio.
- Ping misurato con campioni ping/pong sul canale control.

### 3. Lobby nel launcher (`web/lobby.js`, integrata in `web/index.html`)
- Ruoli host (P1) / guest (P2) / spettatore; pulsanti crea codice, entra,
  accetta risposta; selezione personaggio/stage e input delay dell'host
  sincronizzati via control; handshake "Pronto" da entrambe le parti.
- **Spettatori senza server**: l'host apre un secondo peer manuale e
  inoltra stato iniziale + coppie di input confermate; lo spettatore
  simula in ritardo fisso (default 120 frame = 2 s) solo frame veri,
  niente predizione.
- Adapter emulatore: save/load state e checksum via glue WASM esistente,
  input locale P1 nel loop 60 Hz; training disattivato di fatto in online
  (il ramo netcode ha precedenza nel loop).

### 4. Musica nel rollback (`web/music.js` netSave/netLoad)
- Equivalente degli hook `Sf2MusicNetSave/Load` dell'originale: stato
  logico (schermata/stage/traccia/versione critica) + offset nella traccia
  entrano nello snapshot di rollback e nel resync. La posizione audio non
  viene riavvolta a ogni rollback (sarebbe udibile); si riallinea solo se
  traccia/critica divergono.

### Test eseguiti
- `node tests/test-fase6.mjs`: **TUTTI OK**
  - due istanze simulate, trasporto mock latenza 5 frame + jitter 3 +
    loss 10%: 334 rollback (max 7 frame), nessun desync, checksum del
    frame confermato identico su entrambe;
  - determinismo: stessa partita due volte, stesso hash confermato
    (`8be0dfc7` al frame 655);
  - desync iniettato via checksum falso: rilevato, resync host→guest
    applicato (anche serializzato JSON come sul DataChannel), partita
    ripresa;
  - spettatore: 300 frame confermati riprodotti con ritardo;
  - codici signaling roundtrip + rifiuto codici invalidi, delay
    consigliato ai limiti; musica net save/load con versione critica.
- Regressioni `test-fase3/4/5.mjs`: TUTTI OK.
- Chromium headless: pagina carica, lobby montata (`?fase6test=1`,
  `lobby:true`). Il loopback WebRTC **non si è connesso in questo
  ambiente**: anche un RTCPeerConnection minimo resta in ICE `checking`
  (UDP bloccato nella sandbox headless), quindi connessione P2P vera e
  ping restano da verificare nei browser di Francesco e dell'avversario.

## Limiti NAT/browser (onesta')
- **NAT simmetrico / CGNAT** (molte reti mobili e alcuni ISP): senza TURN
  il P2P puo' fallire. Non forniamo un TURN: nel campo STUN si puo'
  inserire un TURN proprio (`turn:...`); in alternativa rete diversa o
  stessa LAN/VPN (Tailscale ecc.).
- Signaling manuale: i codici SDP sono lunghi (candidati inclusi) e vanno
  scambiati fuori banda (chat). Un matchmaking con codice corto
  richiederebbe un server: fuori scope per scelta.
- Determinismo reale: checksum/rollback sono verificati su simulazione
  sintetica; con ROM vera va confermato che save/load state del glue
  catturi tutto lo stato rilevante (CPU, audio, timer) — se manca
  qualcosa, il desync verra' rilevato e il resync lo corregge, ma la
  causa andrebbe chiusa nel glue.
- Save+checksum a ogni frame: costo da misurare con ROM vera; se pesa,
  checksum su frame confermati ogni N frame.
- Spettatore: un solo spettatore per peer manuale aggiuntivo; niente
  relay multi-spettatore senza server.
- Browser: WebRTC DataChannel ovunque moderno; Safari recente ok in
  teoria, da verificare sul campo come WebGPU/WGSL.

## Stato progetto
Fasi 0–6 completate nei limiti verificati dichiarati in ciascun
`docs/FASE*.md`. Resta la verifica finale con Francesco: ROM e pacchetto
locali nel suo browser (frame HD reali, WebGPU, import completo, partita
online vera). Repo privata, nessun asset/ROM/musica nel repo o in rete.

## Riproduzione
```bash
node tests/test-fase6.mjs
python3 -m http.server -d web 8000   # poi ?fase6test=1, lobby in pagina
```
