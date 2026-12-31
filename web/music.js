// SF2HDweb Fase 4 — musica sincronizzata da file LOCALI importati.
// Catalogo per nome file (sf2hd/musica/*.mp3 del pacchetto utente), eventi
// di gioco -> traccia, crossfade WebAudio, versione critica a vita bassa.
// Nessun brano nel repo; senza file importati: silenzio (o audio arcade).
export const STAGE_TRACKS = [ // stage escenario-N -> tema (ordine personaggi/stage SF2CE)
  '02-ryu-japon','09-honda-banos-japon','17-versus-mapa','04-chun-li-china',
  '06-blanka-brasil','08-zangief-urss','05-guile-base-aerea','07-dhalsim-india',
  '10-balrog-las-vegas','11-vega-espana','12-sagat-tailandia','13-bison-templo',
  '03-ken-puerto','17-versus-mapa','17-versus-mapa'];
export const CRITICAL_OF = { '02-ryu-japon':'23-ryu-japon-critico',
  '03-ken-puerto':'24-ken-puerto-critico', '04-chun-li-china':'25-chun-li-china-critico',
  '05-guile-base-aerea':'26-guile-base-aerea-critico', '06-blanka-brasil':'27-blanka-brasil-critico',
  '07-dhalsim-india':'28-dhalsim-india-critico', '08-zangief-urss':'29-zangief-urss-critico',
  '09-honda-banos-japon':'30-honda-banos-japon-critico', '10-balrog-las-vegas':'31-balrog-las-vegas-critico',
  '11-vega-espana':'32-vega-espana-critico', '12-sagat-tailandia':'33-sagat-tailandia-critico',
  '13-bison-templo':'34-bison-templo-critico' };
export const EVENT_TRACKS = { select:'01-seleccion-personaje', vs:'17-versus-mapa',
  globe:'17-versus-mapa', win:'14-victoria-y-derrota', lose:'14-victoria-y-derrota',
  continue:'15-continue', gameover:'16-game-over', opening:'01-seleccion-personaje',
  ranking:'01-seleccion-personaje', ending:'14-victoria-y-derrota' };
// Riduttore puro: stato + evento -> traccia desiderata (o null = ferma).
export function musicReducer(state, event) {
  const s = { ...state };
  switch (event.type) {
    case 'screen': s.screen = event.screen; s.critical = false;
      s.track = EVENT_TRACKS[event.screen] || null; break;
    case 'fight': s.stage = event.stage; s.critical = false;
      s.track = STAGE_TRACKS[event.stage] || null; break;
    case 'lowhp': // vita bassa: versione critica dello stage, se esiste
      if (s.stage != null && !s.critical) { const c = CRITICAL_OF[STAGE_TRACKS[s.stage]];
        if (c) { s.track = c; s.critical = true; } } break;
    case 'round': if (event.round > 1 && s.stage != null) { // nuovo round: tema normale
        s.track = STAGE_TRACKS[s.stage]; s.critical = false; } break;
    case 'stop': s.track = null; s.critical = false; break;
    default: break;
  }
  return s;
}
export const trackPath = name => 'sf2hd/musica/' + name + '.mp3';
// Motore: decode dai Blob dello storage locale, due deck con crossfade.
export class MusicEngine {
  constructor({ getBlob, createContext = () => new AudioContext(), volume = 0.8,
                fadeSeconds = 1.2, log = () => {} } = {}) {
    this.getBlob = getBlob; this.createContext = createContext;
    this.volume = volume; this.fade = fadeSeconds; this.log = log;
    this.state = { screen: null, stage: null, track: null, critical: false };
    this.ctx = null; this.decks = []; this.current = null; this.cache = new Map();
    this.enabled = true;
  }
  setVolume(v) { this.volume = v;
    for (const d of this.decks) if (d.gain) d.gain.gain.value = d === this.current ? v : 0; }
  setEnabled(on) { this.enabled = on; if (!on) this._fadeTo(null); }
  async _buffer(name) {
    if (this.cache.has(name)) return this.cache.get(name);
    const blob = await this.getBlob(trackPath(name));
    if (!blob) return null;
    const buf = await this.ctx.decodeAudioData(await blob.arrayBuffer());
    if (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(name, buf); return buf;
  }
  async dispatch(event) {
    const prev = this.state.track;
    this.state = musicReducer(this.state, event);
    if (!this.enabled || this.state.track === prev) return this.state;
    if (!this.state.track) { this._fadeTo(null); this.current = null; return this.state; }
    this.ctx ||= this.createContext();
    await this.ctx.resume?.();
    let buf = null;
    try { buf = await this._buffer(this.state.track); } catch (e) { this.log('musica: ' + e.message); }
    if (!buf) { this.log('musica assente in locale: ' + this.state.track + ' (silenzio)'); return this.state; }
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const gain = this.ctx.createGain(); gain.gain.value = 0;
    src.connect(gain); gain.connect(this.ctx.destination); src.start();
    const deck = { src, gain, name: this.state.track, startedAt: this.ctx.currentTime };
    this.decks.push(deck); this._fadeTo(deck); this.current = deck;
    return this.state;
  }

  // Fase 6: stato musica sincronizzato nel rollback (hook tipo
  // Sf2MusicNetSave/Load dell'originale). Si salva stato logico + offset
  // nella traccia; la posizione non viene riavvolta a ogni rollback, si
  // riallinea solo se traccia/critica divergono (desync o resync).
  netSave() {
    const offset = this.current && this.ctx
      ? Math.max(0, this.ctx.currentTime - this.current.startedAt) : 0;
    return { ...this.state, offset: Math.round(offset * 1000) / 1000 };
  }
  async netLoad(saved) {
    if (!saved) return this.state;
    const trackChanged = saved.track !== this.state.track;
    this.state = { screen: saved.screen ?? null, stage: saved.stage ?? null,
                   track: saved.track ?? null, critical: !!saved.critical };
    if (!this.enabled || !trackChanged) return this.state;
    if (!this.state.track) { this._fadeTo(null); this.current = null; return this.state; }
    try { this.ctx ||= this.createContext(); await this.ctx.resume?.(); }
    catch (e) { this.log('musica net: audio non disponibile (' + e.message + ')'); return this.state; }
    let buf = null;
    try { buf = await this._buffer(this.state.track); } catch (e) { this.log('musica net: ' + e.message); }
    if (!buf) return this.state;
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const gain = this.ctx.createGain(); gain.gain.value = 0;
    src.connect(gain); gain.connect(this.ctx.destination);
    src.start(0, buf.duration ? (saved.offset || 0) % buf.duration : 0);
    const deck = { src, gain, name: this.state.track,
                   startedAt: this.ctx.currentTime - (saved.offset || 0) };
    this.decks.push(deck); this._fadeTo(deck); this.current = deck;
    return this.state;
  }
  _fadeTo(next) {
    if (!this.ctx) return; const now = this.ctx.currentTime;
    for (const d of this.decks) {
      const target = d === next ? this.volume : 0;
      d.gain.gain.cancelScheduledValues(now);
      d.gain.gain.setValueAtTime(d.gain.gain.value, now);
      d.gain.gain.linearRampToValueAtTime(target, now + this.fade);
      if (d !== next) { try { d.src.stop(now + this.fade + 0.05); } catch {} }
    }
    this.decks = next ? [next] : [];
  }
}
