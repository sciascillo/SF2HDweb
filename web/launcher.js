// SF2HDweb Fase 4 — launcher/settings DOM + schermate su canvas overlay.
// Asset solo dallo storage locale importato; segnaposto originali altrimenti.
import { SettingsStore, t } from './settings.js';
import { ScreenFlow, drawScreen, screenAssets, SCREENS } from './screens.js';
import { decodeDDS } from './dds.js';

export async function loadScreenImages(store, flow, log = () => {}) {
  const images = {}; if (!store) return images;
  for (const [key, path] of Object.entries(screenAssets(flow))) {
    try { const blob = await store.get(path); if (!blob) continue;
      if (path.endsWith('.dds')) {
        const d = decodeDDS(new Uint8Array(await blob.arrayBuffer()));
        const c = document.createElement('canvas'); c.width = d.w; c.height = d.h;
        c.getContext('2d').putImageData(new ImageData(d.rgba, d.w, d.h), 0, 0);
        images[key] = c;
      } else images[key] = await createImageBitmap(blob);
    } catch (e) { log('asset schermata ' + path + ': ' + e.message + ' (segnaposto)'); }
  }
  return images;
}

export function mountLauncher(root, { settings = new SettingsStore(), store = null,
    music = null, onPlay = () => {}, onScreen = () => {}, log = () => {} } = {}) {
  const flow = new ScreenFlow(); let images = {}, raf = 0, lastContinue = 0;
  root.innerHTML = `
    <div class="launcher">
      <h2 data-i="title"></h2><p data-i="localOnly"></p>
      <div class="row" id="screenBtns"></div>
      <canvas id="screenCv" width="1536" height="896" tabindex="0"></canvas>
      <details open><summary data-i="settings"></summary>
        <label><span data-i="language"></span><select id="lang">
          <option value="it">Italiano</option><option value="en">English</option>
          <option value="es">Espanol</option></select></label>
        <label><span data-i="difficulty"></span>
          <input id="diff" type="range" min="1" max="8" step="1"><b id="diffV"></b></label>
        <label><span data-i="music"></span><select id="musicMode">
          <option value="new" data-i="musicNew"></option>
          <option value="original" data-i="musicOriginal"></option>
          <option value="off" data-i="musicOff"></option></select></label>
        <label>Volume musica <input id="mvol" type="range" min="0" max="1" step="0.05"></label>
        <label>Volume effetti <input id="svol" type="range" min="0" max="1" step="0.05"></label>
        <label><input id="lights" type="checkbox"> <span data-i="lights"></span></label>
        <label><input id="refl" type="checkbox"> <span data-i="reflections"></span></label>
        <label><span data-i="renderer"></span><select id="rend">
          <option value="auto">Auto</option><option value="webgpu">WebGPU</option>
          <option value="canvas2d">Canvas2D</option></select></label>
        <div id="controls"></div>
      </details>
      <button id="launcherPlay"></button>
    </div>`;
  const $ = id => root.querySelector('#' + id);
  const cv = $('screenCv'), ctx = cv.getContext('2d');
  function applyLabels() { const lang = settings.value.language;
    root.querySelectorAll('[data-i]').forEach(el => el.textContent = t(lang, el.dataset.i));
    $('launcherPlay').textContent = t(lang, 'play');
    const btns = $('screenBtns'); btns.innerHTML = '';
    for (const s of SCREENS.filter(x => x !== 'fight')) {
      const b = document.createElement('button'); b.textContent = t(lang, s) || s;
      b.onclick = () => show(s); btns.appendChild(b); }
  }
  function syncForm() { const v = settings.value;
    $('lang').value = v.language; $('diff').value = v.difficulty;
    $('diffV').textContent = v.difficulty; $('musicMode').value = v.musicMode;
    $('mvol').value = v.musicVolume; $('svol').value = v.sfxVolume;
    $('lights').checked = v.lights; $('refl').checked = v.reflections;
    $('rend').value = v.renderer; applyLabels(); buildControls(); }
  function buildControls() { const box = $('controls'); box.innerHTML =
      '<p>' + t(settings.value.language, 'controls') + '</p>';
    for (const p of ['p1','p2']) for (const [action, code] of
        Object.entries(settings.value.controls[p])) {
      const b = document.createElement('button');
      b.textContent = `${p.toUpperCase()} ${action}: ${code}`;
      b.onclick = () => { b.textContent = '…premi un tasto';
        const h = e => { e.preventDefault(); removeEventListener('keydown', h, true);
          const controls = structuredClone(settings.value.controls);
          controls[p][action] = e.code; settings.save({ controls }); syncForm(); };
        addEventListener('keydown', h, true); };
      box.appendChild(b); } }
  async function show(screen) { flow.screen = screen;
    images = await loadScreenImages(store, flow, log);
    music?.dispatch({ type:'screen', screen }); onScreen(screen, flow); }
  function frame(now) { raf = requestAnimationFrame(frame);
    if (flow.screen === 'continue' && now - lastContinue > 1000) {
      lastContinue = now; flow.tickContinue();
      if (flow.screen === 'ranking') music?.dispatch({type:'screen',screen:'gameover'}); }
    drawScreen(ctx, flow, cv.width, cv.height, images, now); }
  cv.addEventListener('keydown', e => {
    const map = { ArrowUp:'up', ArrowDown:'down', ArrowLeft:'left',
      ArrowRight:'right', Enter:'confirm', Escape:'back' };
    if (!map[e.code]) return; e.preventDefault();
    const before = flow.screen; flow.input(map[e.code], 0);
    if (flow.screen !== before) show(flow.screen);
    if (flow.screen === 'fight') onPlay(flow); });
  $('lang').onchange = e => { settings.save({ language: e.target.value }); syncForm(); };
  $('diff').oninput = e => { settings.save({ difficulty: +e.target.value });
    $('diffV').textContent = e.target.value; };
  $('musicMode').onchange = e => { settings.save({ musicMode: e.target.value });
    music?.setEnabled(e.target.value === 'new'); };
  $('mvol').oninput = e => { settings.save({ musicVolume: +e.target.value });
    music?.setVolume(+e.target.value * settings.value.masterVolume); };
  $('svol').oninput = e => settings.save({ sfxVolume: +e.target.value });
  $('lights').onchange = e => settings.save({ lights: e.target.checked });
  $('refl').onchange = e => settings.save({ reflections: e.target.checked });
  $('rend').onchange = e => settings.save({ renderer: e.target.value });
  $('launcherPlay').onclick = () => onPlay(flow);
  syncForm(); show('opening'); raf = requestAnimationFrame(frame);
  return { flow, settings, show,
    destroy() { cancelAnimationFrame(raf); root.innerHTML = ''; } };
}
