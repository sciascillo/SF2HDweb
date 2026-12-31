// SF2HDweb Fase 6 — trasporto WebRTC DataChannel P2P, signaling manuale
// copia/incolla (nessun server nostro, niente Fightcade). Due canali:
// 'inputs' non ordinato/non affidabile (la ridondanza del netcode copre le
// perdite), 'control' affidabile (config, ready, ping, resync, spettatori).
export const DEFAULT_STUN = ['stun:stun.l.google.com:19302',
                             'stun:stun1.l.google.com:19302'];
export function encodeCode(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodeCode(code) {
  const s = String(code).trim().replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - s.length % 4) % 4));
  const obj = JSON.parse(new TextDecoder().decode(
    Uint8Array.from(bin, c => c.charCodeAt(0))));
  if (obj.v !== 1 || !obj.sdp || !['offer', 'answer'].includes(obj.kind))
    throw new Error('codice stanza non valido');
  return obj;
}
export class PeerTransport {
  constructor({ stun = DEFAULT_STUN, iceTimeoutMs = 5000,
                onMessage = () => {}, onControl = () => {},
                onState = () => {}, log = () => {},
                RTC = globalThis.RTCPeerConnection } = {}) {
    if (!RTC) throw new Error('WebRTC non disponibile in questo browser');
    Object.assign(this, { onMessage, onControl, onState, log, iceTimeoutMs });
    this.pc = new RTC({ iceServers: stun.filter(Boolean).map(urls => ({ urls })) });
    this.inputs = null; this.control = null; this.isHost = null;
    this._pingSeq = 0; this._pings = new Map(); this.pingMs = null;
    this.pc.onconnectionstatechange = () => {
      this.log('webrtc: ' + this.pc.connectionState);
      this.onState(this.pc.connectionState);
    };
    this.pc.ondatachannel = e => this._bind(e.channel);
  }
  _bind(ch) {
    if (ch.label === 'inputs') this.inputs = ch; else this.control = ch;
    ch.onmessage = e => {
      let msg; try { msg = JSON.parse(e.data); } catch { return; }
      if (ch.label === 'inputs') this.onMessage(msg);
      else this._control(msg);
    };
    ch.onopen = () => { this.log('webrtc: canale ' + ch.label + ' aperto');
      this.onState('channel-open:' + ch.label); };
  }
  _control(msg) {
    if (msg.t === 'ping') return this.sendControl({ t: 'pong', id: msg.id });
    if (msg.t === 'pong') {
      const t0 = this._pings.get(msg.id);
      if (t0 != null) { this.pingMs = performance.now() - t0; this._pings.delete(msg.id); }
      return;
    }
    this.onControl(msg);
  }
  async _waitIce() { // signaling manuale: SDP deve contenere i candidati
    if (this.pc.iceGatheringState === 'complete') return;
    await new Promise(res => {
      const done = () => { clearTimeout(t); res(); };
      const t = setTimeout(done, this.iceTimeoutMs);
      this.pc.onicegatheringstatechange = () => {
        if (this.pc.iceGatheringState === 'complete') done(); };
    });
  }
  async createOffer() {
    this.isHost = true;
    this._bind(this.pc.createDataChannel('inputs',
      { ordered: false, maxRetransmits: 0 }));
    this._bind(this.pc.createDataChannel('control', { ordered: true }));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await this._waitIce();
    return encodeCode({ v: 1, kind: 'offer', sdp: this.pc.localDescription.sdp });
  }
  async acceptOffer(code) {
    const obj = decodeCode(code);
    if (obj.kind !== 'offer') throw new Error('serve un codice offerta (host)');
    this.isHost = false;
    await this.pc.setRemoteDescription({ type: 'offer', sdp: obj.sdp });
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await this._waitIce();
    return encodeCode({ v: 1, kind: 'answer', sdp: this.pc.localDescription.sdp });
  }
  async acceptAnswer(code) {
    const obj = decodeCode(code);
    if (obj.kind !== 'answer') throw new Error('serve un codice risposta (guest)');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: obj.sdp });
  }
  send(msg) { // input: se il canale e' congestionato si salta, c'e' ridondanza
    if (this.inputs?.readyState === 'open' && this.inputs.bufferedAmount < 65536)
      this.inputs.send(JSON.stringify(msg));
  }
  sendControl(msg) {
    if (this.control?.readyState === 'open')
      this.control.send(JSON.stringify(msg));
  }
  async ping(samples = 5) {
    const vals = [];
    for (let i = 0; i < samples; i++) {
      const id = ++this._pingSeq;
      this._pings.set(id, performance.now());
      this.sendControl({ t: 'ping', id });
      await new Promise(r => setTimeout(r, 120));
      if (this.pingMs != null) vals.push(this.pingMs);
    }
    if (!vals.length) return null;
    vals.sort((a, b) => a - b);
    return { pingMs: vals[Math.floor(vals.length / 2)],
             jitterMs: vals[vals.length - 1] - vals[0] };
  }
  get connected() {
    return this.inputs?.readyState === 'open' && this.control?.readyState === 'open';
  }
  close() { try { this.inputs?.close(); this.control?.close(); this.pc.close(); } catch {} }
}
