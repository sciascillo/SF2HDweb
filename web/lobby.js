// SF2HDweb Fase 6 — lobby online nel launcher. Signaling manuale: l'host
// crea un codice stanza (SDP offerta), il guest lo incolla e restituisce un
// codice risposta, l'host lo incolla. Nessun server, niente account.
// Online solo tra utenti con le proprie copie locali di ROM/pacchetto:
// in rete viaggiano solo input, checksum e (al resync) save state.
import { PeerTransport, DEFAULT_STUN } from './webrtc.js';
import { recommendedDelay } from './netcode.js';

export function mountLobby(el, { characters = [], stages = 0, log = () => {},
    onStart = () => {}, onSpectatorPeer = () => {}, getConfig = () => ({}),
    setConfig = () => {} } = {}) {
  el.innerHTML = `
  <fieldset class="lobby" style="max-width:1000px;margin:10px auto;text-align:left">
   <legend>Online P2P (WebRTC rollback, nessun server)</legend>
   <div class="row">
     <label>Ruolo <select id="netRole">
       <option value="host">Host (P1)</option><option value="guest">Guest (P2)</option>
       <option value="spectator">Spettatore</option></select></label>
     <label>Input delay <input id="netDelay" type="range" min="0" max="8" step="1" value="2">
       <b id="netDelayV">2</b> frame <span id="netPing"></span></label>
     <label>STUN <input id="netStun" size="34" value="${DEFAULT_STUN[0]}"></label>
   </div>
   <div class="row">
     <label>P1 <select id="netP1">${characters.map(c => `<option>${c}</option>`).join('')}</select></label>
     <label>P2 <select id="netP2">${characters.map(c => `<option>${c}</option>`).join('')}</select></label>
     <label>Stage <select id="netStage">${Array.from({length: stages},
       (_, i) => `<option value="${i}">escenario-${i}</option>`).join('')}</select></label>
   </div>
   <div class="row">
     <button id="netCreate">1. Crea codice stanza (host)</button>
     <button id="netJoin">2. Entra con codice (guest/spettatore)</button>
     <button id="netAccept">3. Accetta risposta (host)</button>
     <button id="netSpec">Aggiungi spettatore (host)</button>
     <button id="netReady" disabled>Pronto</button>
     <button id="netClose">Chiudi</button>
   </div>
   <textarea id="netCode" rows="4" style="width:98%"
     placeholder="Codice stanza: l'host lo genera e lo manda al guest; il guest incolla qui, genera la risposta e la rimanda all'host"></textarea>
   <div id="netStatus">non connesso. NAT rigido (CGNAT/simmetrico) puo' impedire il P2P senza TURN: in quel caso serve una rete diversa o un TURN proprio nel campo STUN.</div>
  </fieldset>`;
  const $ = id => el.querySelector('#' + id);
  const status = t => { $('netStatus').textContent = t; log('lobby: ' + t); };
  let peer = null, specPeer = null, remoteReady = false, localReady = false;
  const config = () => ({ p1: $('netP1').value, p2: $('netP2').value,
    stage: +$('netStage').value, delay: +$('netDelay').value,
    role: $('netRole').value });
  const applyConfig = c => {
    if (!c) return;
    if (c.p1) $('netP1').value = c.p1;
    if (c.p2) $('netP2').value = c.p2;
    if (c.stage != null) $('netStage').value = c.stage;
    if (c.delay != null) { $('netDelay').value = c.delay; $('netDelayV').textContent = c.delay; }
    setConfig(c);
  };
  const maybeStart = () => {
    if (localReady && remoteReady && peer?.connected) {
      status('entrambi pronti: avvio partita online');
      onStart({ transport: peer, isHost: peer.isHost,
                spectator: $('netRole').value === 'spectator', config: config() });
    }
  };
  const wire = (p, isSpec = false) => {
    p.onState = async s => {
      status('stato: ' + s);
      if (p.connected && !isSpec) {
        $('netReady').disabled = false;
        if (p.isHost) p.sendControl({ t: 'config', config: config() });
        const r = await p.ping();
        if (r) { const d = recommendedDelay(r.pingMs, r.jitterMs);
          $('netPing').textContent =
            `(ping ${r.pingMs.toFixed(0)} ms, jitter ${r.jitterMs.toFixed(0)} ms, delay consigliato ${d})`;
          if (p.isHost) { $('netDelay').value = d; $('netDelayV').textContent = d;
            p.sendControl({ t: 'config', config: config() }); } }
      }
      if (p.connected && isSpec) onSpectatorPeer(p);
    };
    p.onControl = msg => {
      if (msg.t === 'config' && !p.isHost) { applyConfig(msg.config);
        status('config ricevuta dall host: ' + JSON.stringify(msg.config)); }
      if (msg.t === 'ready') { remoteReady = true; status('avversario pronto'); maybeStart(); }
      if (msg.t === 'resync' || msg.t === 'spec' || msg.t === 'desync')
        lobby.onNetControl?.(msg);
    };
    p.onMessage = msg => lobby.onNetMessage?.(msg);
    return p;
  };
  const newPeer = () => wire(new PeerTransport({
    stun: [$('netStun').value.trim()], log }));
  $('netDelay').oninput = e => { $('netDelayV').textContent = e.target.value;
    if (peer?.isHost && peer.connected)
      peer.sendControl({ t: 'config', config: config() }); };
  for (const id of ['netP1', 'netP2', 'netStage'])
    $(id).onchange = () => { if (peer?.isHost && peer.connected)
      peer.sendControl({ t: 'config', config: config() }); };
  $('netCreate').onclick = async () => {
    try { peer?.close(); peer = newPeer();
      $('netCode').value = await peer.createOffer();
      status('codice stanza pronto: mandalo al guest, poi incolla qui la sua risposta e premi 3');
    } catch (e) { status('errore: ' + e.message); } };
  $('netJoin').onclick = async () => {
    try { peer?.close(); peer = newPeer();
      $('netCode').value = await peer.acceptOffer($('netCode').value);
      status('risposta pronta: rimandala all host; poi premi Pronto quando connesso');
    } catch (e) { status('errore: ' + e.message); } };
  $('netAccept').onclick = async () => {
    try { await peer.acceptAnswer($('netCode').value);
      status('risposta accettata: connessione P2P in corso');
    } catch (e) { status('errore: ' + e.message); } };
  $('netSpec').onclick = async () => {
    try { specPeer?.close();
      specPeer = wire(new PeerTransport({ stun: [$('netStun').value.trim()], log }), true);
      $('netCode').value = await specPeer.createOffer();
      status('codice spettatore pronto: mandalo allo spettatore, incolla la risposta e premi 3 (accetta su spettatore)');
      $('netAccept').onclick = async () => {
        try { await specPeer.acceptAnswer($('netCode').value);
          status('spettatore in connessione'); } catch (e) { status('errore: ' + e.message); } };
    } catch (e) { status('errore: ' + e.message); } };
  $('netReady').onclick = () => { localReady = true;
    peer?.sendControl({ t: 'ready', config: config() });
    status('pronto, in attesa dell avversario'); maybeStart(); };
  $('netClose').onclick = () => { peer?.close(); specPeer?.close();
    peer = specPeer = null; localReady = remoteReady = false;
    $('netReady').disabled = true; status('chiuso'); };
  const lobby = { el, config, applyConfig,
    get peer() { return peer; }, onNetMessage: null, onNetControl: null };
  return lobby;
}
