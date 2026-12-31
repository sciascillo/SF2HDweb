// SF2HDweb Fase 4 — schermate: selezione honeycomb, VS, globo/mappa,
// opening, continue, ranking, finali. Logica pura + disegno Canvas2D con
// segnaposto ORIGINALI (forme/testo a codice); se l'utente ha importato il
// pacchetto, le immagini locali (seleccion/versus/globo/lanzador, pak
// siempre via texture gia' decodificate) sostituiscono i segnaposto.
// Nessuna grafica Capcom nel repo.
import { CHARACTERS } from './pak-service.js';
export const SCREENS = ['opening','select','globe','vs','fight','continue','ranking','ending'];
export const NAMES = { ryu:'RYU', ken:'KEN', honda:'E.HONDA', chunli:'CHUN-LI',
  blanka:'BLANKA', zangief:'ZANGIEF', guile:'GUILE', dhalsim:'DHALSIM',
  balrog:'BALROG', vega:'VEGA', sagat:'SAGAT', bison:'M.BISON' };
// Paesi/stage per globo e mappa (coordinate lon/lat approssimate, dati nostri).
export const PLACES = [
  { ch:'ryu', country:'JAPAN', lon:138.25, lat:36.2 }, { ch:'ken', country:'USA', lon:-122.4, lat:37.8 },
  { ch:'honda', country:'JAPAN', lon:139.7, lat:35.7 }, { ch:'chunli', country:'CHINA', lon:116.4, lat:39.9 },
  { ch:'blanka', country:'BRAZIL', lon:-60, lat:-3.1 }, { ch:'zangief', country:'USSR', lon:37.6, lat:55.75 },
  { ch:'guile', country:'USA', lon:-84.4, lat:33.7 }, { ch:'dhalsim', country:'INDIA', lon:72.9, lat:19.1 },
  { ch:'balrog', country:'USA', lon:-115.1, lat:36.2 }, { ch:'vega', country:'SPAIN', lon:-3.7, lat:40.4 },
  { ch:'sagat', country:'THAILAND', lon:100.5, lat:13.75 }, { ch:'bison', country:'THAILAND', lon:101, lat:14.5 }];
// Layout honeycomb 13 celle (12 + random): righe sfalsate, coordinate normalizzate.
export function honeycombLayout() {
  const rows = [4, 5, 4], cells = []; let i = 0;
  rows.forEach((n, r) => { for (let c = 0; c < n; c++, i++)
    cells.push({ index: i, ch: i < 12 ? CHARACTERS[i] : 'random',
      x: 0.5 + (c - (n - 1) / 2) * 0.145, y: 0.38 + r * 0.17, r: 0.082 }); });
  return cells;
}
export function moveCursor(cur, dx, dy) { // navigazione griglia approssimata 13 celle
  const cells = honeycombLayout(), c = cells[cur]; let best = cur, bd = 1e9;
  for (const o of cells) { if (o.index === cur) continue;
    const vx = o.x - c.x, vy = o.y - c.y;
    if (dx && Math.sign(vx) !== dx) continue;
    if (dy && Math.sign(vy) !== dy) continue;
    const d = Math.abs(vx) + Math.abs(vy) * 1.4;
    if (d < bd) { bd = d; best = o.index; } }
  return best;
}
// Proiezione ortografica globo: lon/lat -> x/y normalizzati + visibilita'.
export function projectGlobe(lon, lat, rotLon, tilt = 0.35) {
  const la = lat * Math.PI / 180, lo = (lon - rotLon) * Math.PI / 180;
  const x = Math.cos(la) * Math.sin(lo);
  const y = Math.sin(la) * Math.cos(tilt) - Math.cos(la) * Math.cos(lo) * Math.sin(tilt);
  const z = Math.sin(la) * Math.sin(tilt) + Math.cos(la) * Math.cos(lo) * Math.cos(tilt);
  return { x, y, visible: z > 0 };
}
export class ScreenFlow {
  constructor({ rng = Math.random } = {}) { this.rng = rng; this.reset(); }
  reset() { this.screen = 'opening'; this.cursor = [0, 1]; this.picked = [null, null];
    this.continueCount = 9; this.winner = null; this.ranking = []; return this; }
  input(action, player = 0) { // action: up/down/left/right/confirm/back
    const dirs = { up:[0,-1], down:[0,1], left:[-1,0], right:[1,0] };
    if (this.screen === 'select' && dirs[action] && !this.picked[player])
      this.cursor[player] = moveCursor(this.cursor[player], ...dirs[action]);
    else if (action === 'confirm') this.confirm(player);
    else if (action === 'back' && this.screen === 'select') this.picked[player] = null;
    return this;
  }
  confirm(player = 0) {
    switch (this.screen) {
      case 'opening': this.screen = 'select'; break;
      case 'select': {
        let ch = honeycombLayout()[this.cursor[player]].ch;
        if (ch === 'random') ch = CHARACTERS[Math.floor(this.rng() * 12)];
        this.picked[player] = ch;
        if (this.picked[0] && this.picked[1]) this.screen = 'globe';
        else if (player === 0 && !this.picked[1]) { /* CPU: sceglie a caso */ 
          this.picked[1] = CHARACTERS[Math.floor(this.rng() * 12)]; this.screen = 'globe'; }
        break; }
      case 'globe': this.screen = 'vs'; break;
      case 'vs': this.screen = 'fight'; break;
      case 'continue': this.continueCount = 9; this.screen = 'select';
        this.picked = [null, null]; break;
      case 'ranking': case 'ending': this.reset(); break;
    }
    return this;
  }
  fightEnded(winner, score = 0) { this.winner = winner;
    if (winner === 0) { this.ranking = [...this.ranking,
        { ch: this.picked[0], score }].sort((a,b)=>b.score-a.score).slice(0, 10);
      this.screen = 'ending'; }
    else { this.continueCount = 9; this.screen = 'continue'; }
    return this; }
  tickContinue() { if (this.screen !== 'continue') return this;
    if (--this.continueCount < 0) this.screen = 'ranking'; return this; }
}
// Percorsi asset locali attesi nel pacchetto importato (per schermata).
export function screenAssets(flow) {
  const idx = ch => String(CHARACTERS.indexOf(ch)).padStart(2, '0');
  const a = { poster:'sf2hd/lanzador/poster.jpg', logo:'sf2hd/lanzador/logo.png',
    colmena:'sf2hd/seleccion/colmena.dds', earth:'sf2hd/globo/tierra-color.dds',
    clouds:'sf2hd/globo/nubes.dds', sheet:'sf2hd/globo/hoja.dds' };
  if (flow.picked[0]) { a.bust1 = `sf2hd/versus/busto-${idx(flow.picked[0])}-n.jpg`;
    a.eyes1 = `sf2hd/versus/ojos-${idx(flow.picked[0])}-n.jpg`; }
  if (flow.picked[1]) { a.bust2 = `sf2hd/versus/busto-${idx(flow.picked[1])}-n.jpg`;
    a.eyes2 = `sf2hd/versus/ojos-${idx(flow.picked[1])}-n.jpg`; }
  return a;
}
// --- disegno segnaposto originale (Canvas2D) ------------------------------
const COLORS = ['#c0392b','#e67e22','#2980b9','#27ae60','#8e44ad','#d4ac0d',
  '#16a085','#7d3c98','#b03a2e','#1a5276','#935116','#616a6b'];
export function drawScreen(ctx, flow, W, H, images = {}, time = 0) {
  ctx.fillStyle = '#0b0d1a'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.fillStyle = '#ffd75e';
  const title = (s, y, size = 54) => { ctx.font = `bold ${size}px system-ui`;
    ctx.fillText(s, W/2, y); };
  const img = (key, x, y, w, h) => { const im = images[key];
    if (im) { ctx.drawImage(im, x, y, w, h); return true; } return false; };
  switch (flow.screen) {
    case 'opening':
      if (!img('poster', 0, 0, W, H)) { title('SF2HDweb', H*0.42, 92);
        ctx.fillStyle = '#eee'; ctx.font = '28px system-ui';
        ctx.fillText('PUSH START', W/2, H*0.62 + Math.sin(time/300)*4); }
      img('logo', W*0.3, H*0.08, W*0.4, H*0.16); break;
    case 'select': {
      title('PLAYER SELECT', H*0.14);
      if (!img('colmena', W*0.18, H*0.2, W*0.64, H*0.64))
        for (const c of honeycombLayout()) {
          const x = c.x*W, y = c.y*H, r = c.r*Math.min(W,H);
          ctx.beginPath();
          for (let k = 0; k < 6; k++) { const a = Math.PI/3*k + Math.PI/6;
            const px = x + r*Math.cos(a), py = y + r*Math.sin(a);
            k ? ctx.lineTo(px,py) : ctx.moveTo(px,py); }
          ctx.closePath();
          ctx.fillStyle = c.ch === 'random' ? '#333' : COLORS[c.index % 12];
          ctx.fill(); ctx.strokeStyle = '#ffd75e'; ctx.lineWidth = 3; ctx.stroke();
          ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.max(14,r*0.32)}px system-ui`;
          ctx.fillText(c.ch === 'random' ? '?' : NAMES[c.ch], x, y + 6); }
      flow.cursor.forEach((cur, p) => { const c = honeycombLayout()[cur];
        ctx.beginPath(); ctx.arc(c.x*W, c.y*H, c.r*Math.min(W,H)*1.12, 0, 7);
        ctx.strokeStyle = p ? '#4da3ff' : '#ff4d4d'; ctx.lineWidth = 6; ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle; ctx.font = 'bold 26px system-ui';
        ctx.fillText((p+1)+'P', c.x*W, c.y*H - c.r*Math.min(W,H)*1.25); });
      break; }
    case 'globe': {
      title('BATTLE', H*0.12);
      const cx = W/2, cy = H*0.55, R = Math.min(W,H)*0.34, rot = time/60 % 360;
      const grad = ctx.createRadialGradient(cx-R*0.4, cy-R*0.4, R*0.1, cx, cy, R);
      grad.addColorStop(0, '#3d7ac8'); grad.addColorStop(1, '#10294d');
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fillStyle = grad; ctx.fill();
      if (!img('earth', cx-R, cy-R, R*2, R*2)) {
        ctx.strokeStyle = 'rgba(255,255,255,.25)';
        for (let i = -2; i <= 2; i++) { ctx.beginPath();
          ctx.ellipse(cx, cy, R*Math.abs(Math.cos(i*0.5)), R, 0, 0, 7); ctx.stroke(); } }
      for (const pl of PLACES) { const p = projectGlobe(pl.lon, pl.lat, rot);
        if (!p.visible) continue;
        const active = flow.picked.includes(pl.ch);
        ctx.beginPath(); ctx.arc(cx+p.x*R, cy-p.y*R, active?9:5, 0, 7);
        ctx.fillStyle = active ? '#ffd75e' : '#fff'; ctx.fill();
        if (active) { ctx.font = 'bold 24px system-ui'; ctx.fillText(pl.country, cx+p.x*R, cy-p.y*R-16); } }
      break; }
    case 'vs': {
      const [a,b] = flow.picked;
      if (!img('bust1', W*0.04, H*0.18, W*0.38, H*0.62)) {
        ctx.fillStyle = COLORS[CHARACTERS.indexOf(a)] || '#444';
        ctx.fillRect(W*0.04, H*0.18, W*0.38, H*0.62); }
      if (!img('bust2', W*0.58, H*0.18, W*0.38, H*0.62)) {
        ctx.fillStyle = COLORS[CHARACTERS.indexOf(b)] || '#444';
        ctx.fillRect(W*0.58, H*0.18, W*0.38, H*0.62); }
      ctx.fillStyle = '#fff'; ctx.font = 'bold 44px system-ui';
      ctx.fillText(NAMES[a]||'', W*0.23, H*0.9); ctx.fillText(NAMES[b]||'', W*0.77, H*0.9);
      title('VS', H*0.55, 110); break; }
    case 'continue':
      title('CONTINUE?', H*0.4, 72);
      title(String(Math.max(0, flow.continueCount)), H*0.62, 120); break;
    case 'ranking':
      title('RANKING', H*0.16);
      ctx.fillStyle = '#eee'; ctx.font = '30px system-ui';
      (flow.ranking.length ? flow.ranking : [{ch:'ryu',score:0}]).forEach((r,i) =>
        ctx.fillText(`${i+1}. ${NAMES[r.ch]||r.ch}  ${r.score}`, W/2, H*0.3 + i*44)); break;
    case 'ending':
      title('CONGRATULATIONS', H*0.36, 64);
      ctx.fillStyle = '#eee'; ctx.font = '32px system-ui';
      ctx.fillText((NAMES[flow.picked[0]]||'') + ' WINS THE TOURNAMENT', W/2, H*0.55); break;
    default: title(flow.screen.toUpperCase(), H/2);
  }
}
