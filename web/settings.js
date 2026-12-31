// SF2HDweb Fase 4 — impostazioni launcher persistenti (solo locale).
// Puro e testabile in Node: storage iniettabile (localStorage nel browser).
export const SETTINGS_KEY = 'sf2hdweb-settings-v1';
export const LANGUAGES = ['it', 'en', 'es'];
export const DEFAULT_SETTINGS = Object.freeze({
  language: 'it', difficulty: 4, // 1..8 (DIP CPU: applicata quando il glue esporra' i DIP)
  musicMode: 'new', // new = MP3 importati, original = audio arcade, off
  musicVolume: 0.8, sfxVolume: 1, masterVolume: 1,
  lights: true, reflections: true, renderer: 'auto', // auto|webgpu|canvas2d
  fullscreenOnPlay: false, showFps: false,
  controls: { p1: { up:'ArrowUp',down:'ArrowDown',left:'ArrowLeft',right:'ArrowRight',
      lp:'KeyA',mp:'KeyS',hp:'KeyD',lk:'KeyZ',mk:'KeyX',hk:'KeyC',start:'Enter',coin:'Digit5' },
    p2: { up:'KeyI',down:'KeyK',left:'KeyJ',right:'KeyL',
      lp:'Digit1',mp:'Digit2',hp:'Digit3',lk:'Digit4',mk:'Digit6',hk:'Digit7',start:'NumpadEnter',coin:'Digit8' } },
});
const clamp01 = v => Math.min(1, Math.max(0, Number.isFinite(+v) ? +v : 0));
export function normalizeSettings(raw = {}) {
  const d = DEFAULT_SETTINGS, out = { ...structuredClone(d), ...(raw || {}) };
  out.language = LANGUAGES.includes(out.language) ? out.language : 'it';
  out.difficulty = Math.min(8, Math.max(1, Math.round(+out.difficulty) || d.difficulty));
  out.musicMode = ['new','original','off'].includes(out.musicMode) ? out.musicMode : 'new';
  out.renderer = ['auto','webgpu','canvas2d'].includes(out.renderer) ? out.renderer : 'auto';
  for (const k of ['musicVolume','sfxVolume','masterVolume']) out[k] = clamp01(out[k]);
  for (const k of ['lights','reflections','fullscreenOnPlay','showFps']) out[k] = !!out[k];
  out.controls = structuredClone(d.controls);
  for (const p of ['p1','p2']) for (const a of Object.keys(d.controls[p])) {
    const v = raw?.controls?.[p]?.[a];
    if (typeof v === 'string' && /^[A-Za-z0-9]+$/.test(v)) out.controls[p][a] = v;
  }
  return out;
}
export class SettingsStore {
  constructor(storage = globalThis.localStorage) { this.storage = storage;
    this.value = this.load(); this.listeners = new Set(); }
  load() { try { return normalizeSettings(JSON.parse(this.storage?.getItem(SETTINGS_KEY) || '{}')); }
    catch { return normalizeSettings(); } }
  save(patch = {}) { this.value = normalizeSettings({ ...this.value, ...patch,
      controls: patch.controls || this.value.controls });
    try { this.storage?.setItem(SETTINGS_KEY, JSON.stringify(this.value)); } catch {}
    for (const fn of this.listeners) fn(this.value); return this.value; }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
}
export const STRINGS = {
  it: { title:'SF2HDweb — Launcher', play:'Gioca', settings:'Impostazioni', language:'Lingua',
    difficulty:'Difficolta CPU', music:'Musica', musicNew:'Nuova (file importati)',
    musicOriginal:'Originale arcade', musicOff:'Disattivata', lights:'Luci dinamiche',
    reflections:'Riflessi', renderer:'Renderer', controls:'Controlli (clicca e premi un tasto)',
    importRom:'Importa ROM locale', importPackage:'Importa pacchetto locale',
    screens:'Schermate', select:'Selezione', globe:'Globo', vs:'VS', opening:'Opening',
    continue:'Continue', ranking:'Ranking', ending:'Finale', localOnly:'ROM e asset solo locali: niente upload.' },
  en: { title:'SF2HDweb — Launcher', play:'Play', settings:'Settings', language:'Language',
    difficulty:'CPU difficulty', music:'Music', musicNew:'New (imported files)',
    musicOriginal:'Original arcade', musicOff:'Off', lights:'Dynamic lights',
    reflections:'Reflections', renderer:'Renderer', controls:'Controls (click, then press a key)',
    importRom:'Import local ROM', importPackage:'Import local package',
    screens:'Screens', select:'Select', globe:'Globe', vs:'VS', opening:'Opening',
    continue:'Continue', ranking:'Ranking', ending:'Ending', localOnly:'ROM and assets stay local: no upload.' },
  es: { title:'SF2HDweb — Lanzador', play:'Jugar', settings:'Ajustes', language:'Idioma',
    difficulty:'Dificultad CPU', music:'Musica', musicNew:'Nueva (archivos importados)',
    musicOriginal:'Original arcade', musicOff:'Desactivada', lights:'Luces dinamicas',
    reflections:'Reflejos', renderer:'Renderer', controls:'Controles (clic y pulsa una tecla)',
    importRom:'Importar ROM local', importPackage:'Importar paquete local',
    screens:'Pantallas', select:'Seleccion', globe:'Globo', vs:'VS', opening:'Opening',
    continue:'Continue', ranking:'Ranking', ending:'Final', localOnly:'ROM y arte solo locales: sin subida.' },
};
export const t = (lang, key) => STRINGS[lang]?.[key] || STRINGS.it[key] || key;
