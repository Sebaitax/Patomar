import { Game } from './engine.js';
import { CATEGORIES, TRAPS, POINTS, LEVELS } from './cards.js';
import * as net from './net.js';
import * as music from './music.js';
import { sfx, say, unlock, prefs, setPref, setMuted, vibrate, playSong, stopSong } from './audio.js';

const $app = document.getElementById('app');
const $toast = document.getElementById('toast');
let myId = net.myId;
const useId = (id) => { net.setId(id); myId = net.myId; };

let role = null;   // 'local' | 'host' | 'guest'
let game = null;   // instancia del motor (local / host)
let state = null;  // último estado (copia)
const ui = {
  view: 'home', modal: null, pendingTrap: null, trapWho: null, conn: 'ok', error: '',
  name: localStorage.getItem('pt_name') || '', code: '', link: '',
};

// ===================================================================== utilidades
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const P = (id) => state?.players.find((p) => p.id === id);
const nm = (id) => esc(P(id)?.name || '?');
const isMine = (id) => role === 'local' || id === myId;
// igual que Game.can(): solo el dueño; el anfitrión solo si ese teléfono está desconectado
const canAct = (id) => role === 'local' || id === myId || (role === 'host' && P(id) && !P(id).online);
const cur = () => state?.players[state.turn % Math.max(1, state.players.length)];
const narrates = () => role !== 'guest' || prefs.guestVoice;
const narrate = (k) => (narrates() ? say(k) : Promise.resolve());

function dispatch(action) {
  sfx.tap();
  if (role === 'guest') net.send({ type: 'act', action });
  else game?.act(action, role === 'local' ? 'local' : myId);
}

function save() {
  if (role === 'local' || role === 'host') localStorage.setItem('pt_save', JSON.stringify({ role, state: game.state, t: Date.now() }));
}
function savedGame() {
  try {
    const s = JSON.parse(localStorage.getItem('pt_save'));
    if (s && Date.now() - s.t < 12 * 3600e3 && s.state.phase !== 'lobby') return s;
  } catch {}
  return null;
}

// ===================================================================== arranque de modos
const hooks = {
  change(s) {
    save();
    if (role === 'host') sendState(s);
    onState(JSON.parse(JSON.stringify(s)));
  },
  music: {
    playRandom: (pl) => music.playRandom(pl),
    pause: music.pause, resume: music.resume, stop: music.stop,
  },
  // "Adivina la canción": rasguño + redoble bajo tu voz, platillo, y recién ahí la música
  async songIntro() {
    sfx.scratch(0.12);
    const stopRoll = sfx.roll();
    await narrate('cat_cancion');
    stopRoll();
    sfx.crash();
    await new Promise((r) => setTimeout(r, 450));
  },
};

function startLocal(saved) {
  role = 'local';
  keepAwake();
  game = new Game('local', hooks, saved);
  game.commit();
}

async function startHost(saved) {
  role = 'host';
  try {
    const code = await net.createRoom(saved?.room);
    game = new Game('online', hooks, saved);
    const s = game.state;
    s.room = code; s.hostId = myId;
    if (saved) for (const p of s.players) p.online = p.id === myId;
    game.act({ type: 'join', id: myId, name: ui.name }, myId);
    await buildLink(code);
    keepAwake();
    render();
    net.connect(code, ui.name, onHostMsg, (st) => {
      ui.conn = st;
      if (st === 'ok') game.commit();
      if (st === 'noroom') net.createRoom(game.state.room).catch(() => {}); // el servidor se reinició: recrear la sala
    });
  } catch (e) {
    role = null; ui.error = e.message; render();
  }
}

// Reenvío periódico del estado: si un envío se perdió, los demás se ponen al día solos.
setInterval(() => { if (role === 'host' && game) sendState(game.state); }, 5000);
// skew = desfase del reloj del anfitrión respecto al servidor, para que cada invitado convierta los plazos
function sendState(s) { net.send({ type: 'state', state: { ...s, skew: net.offset } }); }
// hora "del anfitrión" vista desde este teléfono (las cuentas regresivas usan su reloj)
const hostNow = () => Date.now() + (role === 'guest' && state ? net.offset - (state.skew || 0) : 0);

// Mantener la pantalla encendida: si el teléfono anfitrión se bloquea, el navegador lo congela.
let wakeLock = null;
async function keepAwake() {
  try { if (!wakeLock && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && role) keepAwake(); });

function onHostMsg(m) {
  if (m.type === 'join') game.act({ type: 'join', id: m.id, name: m.name }, myId);
  else if (m.type === 'leave') game.act({ type: 'leave', id: m.id }, myId);
  else if (m.type === 'act' && m.from) game.act(m.action, m.from);
}

async function startGuest(code, name) {
  code = code.toUpperCase().trim();
  if (!(await net.roomExists(code))) { ui.error = `La sala ${code} no existe`; return render(); }
  role = 'guest'; state = null; ui.error = '';
  localStorage.setItem('pt_guest', JSON.stringify({ code, name, id: myId, t: Date.now() }));
  keepAwake();
  net.connect(code, name, (m) => {
    // ignorar estados más viejos que el que ya tenemos (pueden llegar desordenados)
    if (m.type === 'state' && (!state || m.state.v > state.v)) onState(m.state);
  }, (st) => { ui.conn = st; render(); });
  render();
}

async function buildLink(code) {
  let origin = location.origin;
  if (['localhost', '127.0.0.1'].includes(location.hostname)) {
    const info = await net.serverInfo();
    if (info.ips?.length) origin = `${location.protocol}//${info.ips[0]}:${location.port || 80}`;
  }
  ui.link = `${origin}/?sala=${code}`;
}

function exitToHome() {
  net.disconnect(); music.stop(); stopSong(); game?.clearTimers(); clearTimeout(game?.attackTimer);
  if (role === 'guest') localStorage.removeItem('pt_guest');
  role = null; game = null; state = null; ui.view = 'home'; ui.modal = null;
  history.replaceState(null, '', '/');
  render();
}

// ===================================================================== efectos (sonidos/narración) al cambiar estado
let bombIv = null;
function onState(next) {
  const prev = state;
  state = next;
  const pc = prev?.card, c = next.card;

  if (prev?.phase !== 'playing' && next.phase === 'playing') { if (prev) sfx.start(); narrate('empieza'); }
  // jugadores que entran/salen del lobby
  if (prev?.phase === 'lobby' && next.phase === 'lobby') {
    if (next.players.length > prev.players.length) sfx.pop();
    else if (next.players.length < prev.players.length) sfx.unpop();
  }
  // puntos: moneda si alguien sube, sonido de pérdida si alguien baja
  if (prev?.phase === 'playing' && next.phase === 'playing') {
    let up = false, down = false;
    for (const p of next.players) {
      const o = prev.players.find((x) => x.id === p.id);
      if (o && p.pts > o.pts) up = true; else if (o && p.pts < o.pts) down = true;
    }
    if (up) sfx.coin(); else if (down) sfx.lose();
    if (prev.turn !== next.turn && !c) sfx.turn();
  }
  if (next.phase === 'end' && prev?.phase !== 'end') {
    sfx.win();
    // "¡Tenemos ganador!" y luego la canción de victoria (donde suena la narración)
    narrate('ganador').then(() => { if (state?.phase === 'end' && narrates()) playSong('campeones'); });
  }
  if (prev?.phase === 'end' && next.phase !== 'end') stopSong();
  if (c && c.n !== pc?.n) {
    sfx.flip();
    // en el teléfono que maneja el juego, la canción se presenta en hooks.songIntro
    if (!(c.cat === 'cancion' && role !== 'guest')) narrate('cat_' + c.cat);
  }
  if (next.toast && next.toast.n !== prev?.toast?.n && prev) {
    const tx = next.toast.text || '';
    showToast(next.toast, tx.includes('bloqueó') ? 'shield' : tx.includes('devolvió') ? 'mirror' : 'trap');
  }

  if (role !== 'local' && prev && cur()?.id === myId && prev.turn !== next.turn && !c) vibrate([80, 60, 80]);

  if (c?.cat === 'trivia' && c.stage === 'reveal' && pc?.stage === 'ask') {
    const mine = role === 'local' ? c.right?.length : c.right?.includes(myId);
    mine ? (sfx.ok(), narrate('correcto')) : (sfx.bad(), narrate('incorrecto'));
  }
  if (c?.cat === 'bomba') {
    if (c.stage === 'live' && !bombIv) startTicking(c);
    if (c.stage === 'live' && c.holder !== pc?.holder && isMine(c.holder)) vibrate(60);
    if (c.stage === 'live' && pc?.stage === 'live' && c.holder !== pc.holder) sfx.whoosh();
    if (c.stage === 'boom' && pc?.stage === 'live') { sfx.boom(); narrate('boom'); }
  }
  if (!(c?.cat === 'bomba' && c.stage === 'live')) { clearInterval(bombIv); bombIv = null; }
  if (c?.cat === 'cancion') {
    if (c.stage === 'buzz' && pc?.stage !== 'buzz') sfx.buzz();
    if (c.stage === 'reveal' && pc?.stage !== 'reveal') c.nobody ? narrate('nadie') : sfx.ok();
    if (c.msg && c.msg !== pc?.msg && c.stage === 'playing') sfx.bad();
  }
  if (next.toast?.n !== prev?.toast?.n && prev) {
    const tx = next.toast?.text || '';
    if (tx.includes('bloqueó')) narrate('escudo');
    else if (tx.includes('devolvió')) narrate('espejo');
    else if (tx.includes('usó') || tx.includes('robó')) narrate('trampa');
  }
  if (next.attack && next.attack.n !== prev?.attack?.n) narrate('ataque');
  if (next.attack && next.attack.n !== prev?.attack?.n && (role === 'local' || next.attack.target === myId)) { sfx.trap(); vibrate([120, 60, 120, 60, 120]); }
  render();
}

function startTicking(card) {
  const t0 = Date.now();
  let nextAt = 0;
  bombIv = setInterval(() => {
    const el = Date.now() - t0;
    const gap = Math.max(140, 700 - el / 50);
    if (el >= nextAt) { sfx.tick(); nextAt = el + gap; }
  }, 50);
}

let toastT;
function showToast(t, sound = 'trap') {
  sfx[sound]?.();
  $toast.innerHTML = `<span class="toast-emoji">${t.emoji}</span><span>${esc(t.text)}</span>`;
  $toast.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => $toast.classList.remove('show'), 3500);
}

// ===================================================================== render
function render() {
  const focus = document.activeElement?.id;
  const selStart = document.activeElement?.selectionStart;
  $app.innerHTML = view() + modal();
  if (focus) {
    const el = document.getElementById(focus);
    if (el) { el.focus(); try { el.setSelectionRange(selStart, selStart); } catch {} }
  }
  if (ui.link && document.getElementById('qr')) drawQR(ui.link);
  tickClocks();
}

function view() {
  if (!role) {
    if (ui.view === 'hostName') return vHostName();
    if (ui.view === 'join') return vJoin();
    return vHome();
  }
  if (role === 'guest' && !state) return vWait('Conectando a la sala…');
  if (role === 'guest' && !P(myId)) return vWait('Entrando a la sala…', true);
  if (state.phase === 'lobby') return role === 'local' ? vSetupLocal() : vLobbyOnline();
  if (state.phase === 'end') return vEnd();
  return vGame();
}

// ---------------------------------------------------------------- inicio
function vHome() {
  const sv = savedGame();
  let guest = null;
  try { guest = JSON.parse(localStorage.getItem('pt_guest')); if (Date.now() - guest.t > 12 * 3600e3) guest = null; } catch {}
  return `<div class="screen home">
    <div class="hero">
      <img class="mascot" src="/img/pato.png" alt="Pato" data-act="quack">
      <h1 class="wordmark">PATOMAR</h1>
      <p class="tagline">¡El juego pa' tomar!</p>
    </div>
    <div class="stack">
      <button class="btn big primary" data-act="goLocal">📱 Jugar en este teléfono</button>
      <button class="btn big secondary" data-act="goHost">📲 Crear sala <small>varios teléfonos</small></button>
      <button class="btn ghost" data-act="goJoin">🔗 Unirme a una sala</button>
      ${sv ? `<button class="btn ghost" data-act="resume">↩ Continuar partida ${sv.role === 'host' ? 'online' : ''}</button>` : ''}
      ${guest ? `<button class="btn ghost" data-act="rejoin">↩ Volver a la sala ${esc(guest.code)}</button>` : ''}
    </div>
    ${ui.error ? `<p class="err">${esc(ui.error)}</p>` : ''}
    <p class="fine">+18 · Toma con responsabilidad · Agua entre tragos 💧</p>
  </div>`;
}

function vHostName() {
  return `<div class="screen form">
    ${back('home')}
    <h2>Crear sala</h2>
    <p class="muted">Este teléfono será el anfitrión: aquí suena la música y la narración.</p>
    <label>Tu nombre</label>
    <input id="nameInput" maxlength="16" value="${esc(ui.name)}" placeholder="Ej: Seba" autocomplete="off">
    <button class="btn big primary" data-act="createRoom">Crear sala 🦆</button>
    ${ui.error ? `<p class="err">${esc(ui.error)}</p>` : ''}
  </div>`;
}

function vJoin() {
  return `<div class="screen form">
    ${back('home')}
    <h2>Unirme a una sala</h2>
    <label>Código de sala</label>
    <input id="codeInput" class="code-input" maxlength="4" value="${esc(ui.code)}" placeholder="ABCD" autocomplete="off" autocapitalize="characters">
    <label>Tu nombre</label>
    <input id="nameInput" maxlength="16" value="${esc(ui.name)}" placeholder="Ej: Cata" autocomplete="off">
    <button class="btn big primary" data-act="joinRoom">Entrar 🍻</button>
    ${ui.error ? `<p class="err">${esc(ui.error)}</p>` : ''}
  </div>`;
}

function vWait(msg, rejoin) {
  return `<div class="screen center">
    <img class="mascot small bob" src="/img/pato.png" alt="">
    <p class="big-msg">${msg}</p>
    ${ui.conn !== 'ok' ? '<p class="muted">Reconectando…</p>' : ''}
    <button class="btn ghost" data-act="exit">Salir</button>
  </div>`;
}

const back = (to) => `<button class="back" data-act="nav" data-to="${to}">‹ Volver</button>`;

// ---------------------------------------------------------------- configuración
function vSettings(editable) {
  const s = state.settings;
  const cats = Object.entries(CATEGORIES).map(([k, c]) =>
    `<button class="chip cat ${s.cats[k] ? 'on' : ''}" style="--c:${c.color}" ${editable ? `data-act="toggleCat" data-k="${k}"` : 'disabled'}>${c.emoji} ${c.name}</button>`).join('');
  const targets = [10, 15, 20, 30].map((n) =>
    `<button class="chip ${s.target === n ? 'on' : ''}" ${editable ? `data-act="target" data-n="${n}"` : 'disabled'}>${n}</button>`).join('');
  const lvl = s.level || 'normal';
  const levels = Object.entries(LEVELS).map(([k, l]) =>
    `<button class="chip ${lvl === k ? 'on' : ''}" ${editable ? `data-act="level" data-k="${k}"` : 'disabled'}>${l.emoji} ${l.name}</button>`).join('');
  return `<section class="settings">
    <h3>Nivel de tragos</h3>
    <div class="chips">${levels}</div>
    <p class="muted small">${lvl === 'suave' ? 'Hasta 3 tragos, sin shots ni al seco.' : lvl === 'pesado' ? 'Todo sube un escalón: más shots y vasos al seco. 💀' : '1 trago a vaso al seco según la carta.'}</p>
    <h3>Categorías</h3>
    <div class="chips">${cats}</div>
    <h3>Puntos para ganar</h3>
    <div class="chips">${targets}</div>
    ${editable && s.cats.cancion ? `<h3>Playlist de YouTube <small>(adivina la canción)</small></h3>
      <input id="playlistInput" value="${esc(s.playlist)}" placeholder="Link o ID de la playlist">` : ''}
  </section>`;
}

function vSetupLocal() {
  const list = state.players.map((p) =>
    `<li class="pitem"><span>${esc(p.name)}</span><button class="x" data-act="removePlayer" data-id="${p.id}">×</button></li>`).join('');
  return `<div class="screen setup">
    <button class="back" data-act="exit">‹ Inicio</button>
    <h2>¿Quiénes juegan?</h2>
    <div class="addrow">
      <input id="newPlayer" maxlength="16" placeholder="Nombre del jugador" autocomplete="off" enterkeyhint="done">
      <button class="btn add" data-act="addPlayer">+</button>
    </div>
    <ul class="plist">${list || '<li class="muted">Agrega al menos 2 jugadores</li>'}</ul>
    ${vSettings(true)}
    <div class="sticky-bottom">
      <button class="btn big primary" data-act="start" ${state.players.length < 2 ? 'disabled' : ''}>¡A tomar! 🍻</button>
    </div>
  </div>`;
}

function vLobbyOnline() {
  const host = role === 'host';
  const list = state.players.map((p) => `<li class="pitem">
      <span class="dot ${p.online ? 'on' : ''}"></span><span>${esc(p.name)}${p.id === state.hostId ? ' 👑' : ''}${p.id === myId ? ' <small>(tú)</small>' : ''}</span>
      ${host && p.id !== myId ? `<button class="x" data-act="removePlayer" data-id="${p.id}">×</button>` : ''}
    </li>`).join('');
  return `<div class="screen setup">
    <button class="back" data-act="exit">‹ Salir</button>
    <div class="room-box">
      <div class="muted">Sala</div>
      <div class="room-code">${esc(state.room)}</div>
      ${host ? `<div id="qr" class="qr"></div>
        <div class="link">${esc(ui.link)}</div>
        <div class="row"><button class="btn small" data-act="share">📤 Compartir link</button><button class="btn small" data-act="copy">📋 Copiar</button></div>` : ''}
    </div>
    <h3>Jugadores (${state.players.length})</h3>
    <ul class="plist">${list}</ul>
    ${vSettings(host)}
    <div class="sticky-bottom">
      ${host ? `<button class="btn big primary" data-act="start" ${state.players.length < 2 ? 'disabled' : ''}>¡Empezar! 🍻</button>`
        : `<p class="waiting">Esperando que ${nm(state.hostId)} empiece el juego… <span class="dots"></span></p>`}
    </div>
  </div>`;
}

// ---------------------------------------------------------------- juego
function vGame() {
  const me = role === 'local' ? null : P(myId);
  const scores = [...state.players].map((p) => `<div class="score ${p.id === cur()?.id ? 'now' : ''} ${role !== 'local' && !p.online ? 'off' : ''}">
      <span class="sname">${esc(p.name)}${p.id === myId && role !== 'local' ? ' (tú)' : ''}</span><span class="spts">${p.pts}</span>
    </div>`).join('');
  const nTraps = role === 'local' ? state.players.reduce((t, p) => t + p.traps.length, 0) : me?.traps.length || 0;
  return `<div class="game">
    <div class="topbar">
      <div class="scores">${scores}</div>
      <button class="iconbtn" data-act="menu">☰</button>
    </div>
    ${state.rule ? `<div class="rule">📜 ${esc(state.rule)}</div>` : ''}
    <div class="stage">${state.card ? vCard(state.card) : vTurn()}</div>
    <div class="bottombar">
      <button class="btn trapsbtn" data-act="openTraps">🃏 Trampas ${nTraps ? `<span class="badge">${nTraps}</span>` : ''}</button>
      <div class="meta">Meta: <b>${state.settings.target}</b> pts</div>
    </div>
    ${role !== 'local' && ui.conn !== 'ok' ? '<div class="conn">Reconectando…</div>' : ''}
  </div>`;
}

function vTurn() {
  const p = cur();
  const mine = isMine(p.id);
  const forced = state.nextCat ? `<div class="forced">Próxima carta: ${CATEGORIES[state.nextCat].emoji} ${CATEGORIES[state.nextCat].name}</div>` : '';
  const extra = state.extra[p.id] ? `<div class="forced">✌️ Saca ${state.extra[p.id] + 1} cartas este turno</div>` : '';
  return `<div class="turn">
    <div class="turn-label">${mine && role !== 'local' ? '¡Es tu turno!' : 'Turno de'}</div>
    <div class="turn-name">${esc(p.name)}</div>
    ${forced}${extra}
    <button class="deck ${canAct(p.id) ? '' : 'locked'}" ${canAct(p.id) ? 'data-act="draw"' : ''}>
      <span class="deck-card c3"></span><span class="deck-card c2"></span>
      <span class="deck-card c1"><img src="/img/icon-192.png" alt=""><b>${canAct(p.id) ? 'Saca una carta' : 'Esperando…'}</b></span>
    </button>
    ${!mine && canAct(p.id) && role === 'host' ? `<p class="muted">${esc(p.name)} está desconectado: la sacas tú</p>` : ''}
    ${!canAct(p.id) ? `<p class="muted">Esperando que ${esc(p.name)} saque una carta en su teléfono</p>` : ''}
  </div>`;
}

let poppedN = null;
function vCard(c) {
  const cat = CATEGORIES[c.cat];
  const body = (CARD_VIEWS[c.cat] || CARD_VIEWS.simple)(c);
  const pop = c.n !== poppedN ? 'pop' : '';
  poppedN = c.n;
  return `<div class="card ${pop}" style="--c:${cat.color}" data-n="${c.n}">
    <div class="card-head"><span class="cemoji">${cat.emoji}</span><span>${cat.name}</span></div>
    <div class="card-sub">Carta de ${nm(c.by)}</div>
    ${body}
  </div>`;
}

const nextBtn = (c, label = 'Siguiente ➜') => canAct(c.by) ? `<button class="btn big primary" data-act="next">${label}</button>` : `<p class="muted">Esperando a ${nm(c.by)}…</p>`;
const hostBtn = (act, label) => role === 'host' ? `<button class="btn small ghost" data-act="${act}">${label}</button>` : '';
const clock = (deadline) => deadline ? `<div class="clock" data-deadline="${deadline}"></div>` : '';
const names = (ids) => ids.map((id) => nm(id)).join(', ');

const drinkTag = (label, d) => `<div class="drink"><span>${label}</span><b>🍺 ${esc(d)}</b></div>`;

const HINT = {
  yonunca: (c) => drinkTag('Los que SÍ lo han hecho toman', c.drink),
  toman: (c) => drinkTag('Cada uno toma', c.drink),
  cultura: (c) => `<div class="hint">Empieza el de turno y sigue hacia la derecha. El que repite, se demora o se equivoca, pierde.</div>${drinkTag('El que pierde toma', c.drink)}`,
  regla: (c) => `<div class="hint">Esta regla dura hasta que salga otra.</div>${drinkTag('Quien la rompa toma', c.drink)}`,
  probable: (c) => `<div class="hint">A la cuenta de 3 todos apuntan.</div>${drinkTag('El más apuntado toma', c.drink)}`,
};

const CARD_VIEWS = {
  simple: (c) => `<div class="card-text">${esc(c.text)}</div>
    ${HINT[c.cat] ? HINT[c.cat](c) : ''}
    <div class="actions">${nextBtn(c)}</div>`,

  tragos: (c) => `<div class="glass">🍻</div><div class="card-text">${esc(c.text)}</div><div class="actions">${nextBtn(c, '¡Salud! ➜')}</div>`,

  comodin: (c) => `<div class="card-text">${esc(c.text)}</div>
    ${c.trap ? `<div class="hint">${TRAPS[c.trap].desc}<br>${TRAPS[c.trap].defense ? 'Te va a aparecer cuando alguien te ataque.' : 'Úsala en tu turno desde 🃏 Trampas.'}</div>` : ''}
    <div class="actions">${nextBtn(c)}</div>`,

  reto: (c) => resolveView(c, `✅ Cumplió (+${POINTS.reto})`, `🍺 No, toma ${c.drink}`),
  hot: (c) => resolveView(c, `✅ Respondió (+${POINTS.hot})`, `🍺 No, toma ${c.drink}`),

  trivia(c) {
    const answered = role !== 'local' && c.answers[myId];
    const opts = c.o.map((o, i) => {
      let cls = '';
      if (c.stage === 'reveal') cls = i === c.a ? 'right' : (Object.values(c.answers).some((a) => a.i === i) ? 'wrong' : 'dim');
      else if (answered && answered.i === i) cls = 'picked';
      const can = c.stage === 'ask' && !answered && (role !== 'local' || true);
      return `<button class="opt ${cls}" ${can ? `data-act="answer" data-i="${i}"` : 'disabled'}>${esc(o)}</button>`;
    }).join('');
    let foot = '';
    if (c.stage === 'ask') {
      if (role === 'local') foot = `<div class="hint">Responde ${nm(c.by)}. Si aciertas +${POINTS.triviaLocal}.</div>${drinkTag('Si te equivocas', c.drink)}`;
      else foot = `${clock(c.deadline)}<div class="hint">${answered ? 'Respuesta enviada. ' : 'Todos responden. El más rápido en acertar gana +3. '}(${Object.keys(c.answers).length}/${state.players.filter((p) => p.online).length})</div>${hostBtn('reveal', 'Cerrar respuestas')}`;
    } else {
      foot = `<div class="result">
        ${c.right.length ? `<div>🏆 ${role === 'local' ? `¡Correcto! +${POINTS.triviaLocal}` : `${nm(c.right[0])} +${POINTS.triviaFirst}${c.right.length > 1 ? ` · también acertaron: ${names(c.right.slice(1))} (+1)` : ''}`}</div>` : ''}
        ${c.wrong.length ? `<div>🍺 ${role === 'local' ? `¡Error! Toma ${esc(c.drink)}` : `Toman ${esc(c.drink)}: ${names(c.wrong)}`}</div>` : ''}
      </div><div class="actions">${nextBtn(c)}</div>`;
    }
    return `<div class="card-text q">${esc(c.q)}</div><div class="opts">${opts}</div>${foot}`;
  },

  probable(c) {
    if (c.stage === 'show') return CARD_VIEWS.simple(c);
    if (c.stage === 'vote') {
      const voted = c.votes[myId];
      const btns = state.players.filter((p) => p.online).map((p) =>
        `<button class="opt ${voted === p.id ? 'picked' : ''}" data-act="vote" data-id="${p.id}">${esc(p.name)}</button>`).join('');
      return `<div class="card-text">${esc(c.text)}</div>
        <div class="hint">Voto secreto 🤫 ${voted ? '— puedes cambiarlo' : ''} (${Object.keys(c.votes).length}/${state.players.filter((p) => p.online).length})</div>
        <div class="opts grid">${btns}</div>${hostBtn('reveal', 'Cerrar votación')}`;
    }
    const max = Math.max(1, ...Object.values(c.count));
    const bars = Object.entries(c.count).sort((a, b) => b[1] - a[1]).map(([id, n]) =>
      `<div class="bar"><span class="bname">${nm(id)}</span><span class="bfill" style="width:${(n / max) * 100}%"></span><span class="bn">${n}</span></div>`).join('');
    return `<div class="card-text">${esc(c.text)}</div><div class="bars">${bars}</div>
      <div class="result">🍺 Toma${c.losers.length > 1 ? 'n' : ''} ${esc(c.drink)}: ${names(c.losers)}</div><div class="actions">${nextBtn(c)}</div>`;
  },

  bomba(c) {
    if (c.stage === 'ready') return `<div class="card-text">${esc(c.topic)}</div>
      <div class="hint">Cada uno dice algo del tema y pasa la bomba. Los que sobreviven +${POINTS.bombaSurvive}.</div>
      ${drinkTag('Al que le explote toma', c.drink)}
      <div class="actions">${canAct(c.by) ? '<button class="btn big danger" data-act="bombStart">💣 Encender la mecha</button>' : `<p class="muted">Esperando que ${nm(c.by)} encienda la bomba…</p>`}</div>`;
    if (c.stage === 'live') {
      const mine = isMine(c.holder);
      return `<div class="topic">${esc(c.topic)}</div>
        <div class="bomb ${mine ? 'hot' : ''}">💣</div>
        <div class="holder">${role === 'local' ? `La tiene <b>${nm(c.holder)}</b>` : mine ? '<b>¡LA TIENES TÚ!</b>' : `La tiene <b>${nm(c.holder)}</b>`}</div>
        ${canAct(c.holder) ? '<button class="btn huge danger" data-act="bombPass">PASAR ➜</button>' : ''}`;
    }
    return `<div class="boom">💥</div><div class="card-text">¡BUM! ${nm(c.holder)} toma ${esc(c.drink)} 🍺</div>
      <div class="hint">Pasó ${c.passes} veces. Todos los demás +${POINTS.bombaSurvive}.</div><div class="actions">${nextBtn(c)}</div>`;
  },

  cancion(c) {
    const head = `<div class="round">Canción ${c.round} de 3</div>`;
    const isHostDev = role === 'local' || role === 'host';
    if (c.stage === 'intro') return `${head}<div class="eq"><span></span><span></span><span></span><span></span></div><div class="hint">🎧 ¡Prepárense!</div>`;
    if (c.stage === 'loading') return `${head}<div class="eq"><span></span><span></span><span></span><span></span></div><div class="hint">Cargando canción…</div>`;
    if (c.stage === 'blocked') return `${head}<div class="hint">${esc(c.msg)}</div>
      ${isHostDev ? `<div class="actions"><button class="btn big primary" data-act="songPlay">▶ Reproducir</button><button class="btn ghost" data-act="songLocal">Saltar</button></div>` : '<p class="muted">El anfitrión tiene que tocar ▶</p>'}`;
    if (c.stage === 'playing') {
      const eq = `<div class="eq playing"><span></span><span></span><span></span><span></span><span></span></div>`;
      if (role === 'local') {
        const btns = state.players.map((p) => `<button class="opt" data-act="songLocal" data-id="${p.id}">${esc(p.name)}</button>`).join('');
        return `${head}${eq}${clock(c.deadline)}<div class="hint">¡El primero que la cante o diga el nombre gana +${POINTS.cancion}! ¿Quién la sacó?</div>
          <div class="opts grid">${btns}</div><button class="btn ghost" data-act="songLocal">Nadie 🤷</button>`;
      }
      const out = c.excluded.includes(myId);
      return `${head}${eq}${clock(c.deadline)}${c.msg ? `<div class="hint warn">${esc(c.msg)}</div>` : ''}
        ${out ? '<p class="muted">Ya fallaste esta canción 😅</p>' : `<button class="buzzer" data-act="songBuzz">¡LA SÉ!</button>`}
        ${hostBtn('songLocal', 'Saltar canción')}`;
    }
    if (c.stage === 'buzz') {
      if (c.buzzer === myId) return `${head}<div class="buzzed">🎤</div><div class="card-text">¡Apretaste! Di el nombre o cántala</div><div class="hint">Los demás están votando si te la sabías…</div>${hostBtn('reveal', 'Cerrar votos')}`;
      const voted = myId in c.verdicts;
      return `${head}<div class="card-text"><b>${nm(c.buzzer)}</b> apretó primero 🎤</div>
        <div class="answer">Respuesta: <b>${esc(c.title)}</b></div>
        ${voted ? `<p class="muted">Votaste. Esperando al resto (${Object.keys(c.verdicts).length})</p>`
          : `<div class="hint">¿Se la sabía?</div><div class="verdict"><button class="vbtn yes" data-act="verdict" data-ok="1">✓</button><button class="vbtn no" data-act="verdict" data-ok="0">✗</button></div>`}
        ${hostBtn('reveal', 'Cerrar votos')}`;
    }
    return `${head}<div class="answer big">🎵 ${esc(c.title || '???')}</div>
      <div class="result">${c.nobody ? `Nadie la sacó… ¡todos toman ${esc(c.drinkAll || '1 trago')}! 🍻` : `🏆 ${nm(c.winner)} +${POINTS.cancion}`}</div>
      <div class="actions">${canAct(c.by) ? `<button class="btn big primary" data-act="songNext">${c.round >= 3 ? 'Terminar ➜' : 'Siguiente canción 🎵'}</button>` : ''}</div>`;
  },
};

function resolveView(c, okLabel, noLabel) {
  if (c.stage === 'ask') return `<div class="card-text">${esc(c.text)}</div>
    <div class="actions">${canAct(c.by) ? `<button class="btn big primary" data-act="resolve" data-ok="1">${okLabel}</button><button class="btn big ghost" data-act="resolve" data-ok="0">${noLabel}</button>` : `<p class="muted">Esperando a ${nm(c.by)}…</p>`}</div>`;
  return `<div class="card-text">${esc(c.text)}</div><div class="result">${c.ok ? '✅ ¡Bien ahí!' : '🍺 ¡A tomar!'}</div><div class="actions">${nextBtn(c)}</div>`;
}

// ---------------------------------------------------------------- final
function vEnd() {
  const rank = [...state.players].sort((a, b) => b.pts - a.pts);
  const medals = ['🥇', '🥈', '🥉'];
  return `<div class="screen center end">
    <img class="mascot bob" src="/img/pato.png" alt="">
    <div class="confetti">🎉</div>
    <h2 class="winner">¡Ganó ${nm(state.winner)}!</h2>
    <p class="muted">El resto… ¡toma al seco! 🍻</p>
    <ol class="ranking">${rank.map((p, i) => `<li><span>${medals[i] || i + 1 + '.'} ${esc(p.name)}</span><b>${p.pts}</b></li>`).join('')}</ol>
    ${role !== 'guest' ? '<button class="btn big primary" data-act="restart">Jugar otra vez 🔁</button>' : '<p class="muted">Esperando al anfitrión…</p>'}
    <button class="btn ghost" data-act="exit">Salir</button>
  </div>`;
}

// ---------------------------------------------------------------- modales
function modal() {
  if (state?.phase === 'playing' && state.attack) {
    const at = state.attack;
    if (role === 'local' || at.target === myId) return vDefend(at);
    return `<div class="attack-banner">${TRAPS[at.trap].emoji} ${nm(at.by)} le tiró <b>${TRAPS[at.trap].name}</b> a ${nm(at.target)}… ¿se defenderá? ${clock(at.deadline)}</div>`;
  }
  if (!ui.modal || !state) return '';
  if (ui.modal === 'menu') return sheet('Menú', `
    <label class="toggle"><input type="checkbox" data-pref="sfx" ${prefs.sfx ? 'checked' : ''}> Efectos de sonido</label>
    ${role === 'guest'
      ? `<label class="toggle"><input type="checkbox" data-pref="guestVoice" ${prefs.guestVoice ? 'checked' : ''}> Narrador en este teléfono</label>`
      : `<label class="toggle"><input type="checkbox" data-pref="voice" ${prefs.voice ? 'checked' : ''}> Narrador</label>`}
    <label class="toggle"><input type="checkbox" data-pref="tts" ${prefs.tts ? 'checked' : ''}> Voz robot si falta una grabación</label>
    <div class="help">
      <h4>Puntos</h4>
      <p>Reto cumplido +${POINTS.reto} · Hot respondida +${POINTS.hot} · Trivia +${POINTS.triviaLocal}/+${POINTS.triviaFirst} · Canción +${POINTS.cancion} · Sobrevivir la bomba +${POINTS.bombaSurvive}</p>
      <p>Gasta puntos en 🃏 cartas trampa… pero ojo, se restan de tu marcador. Gana el primero que llegue a ${state.settings.target}.</p>
      <p>Las trampas de ataque se usan en tu turno. Si te atacan, te pregunta si te defiendes con 🛡️ Escudo (la bloqueas) o 🪞 Espejo (la devuelves).</p>
    </div>
    ${role !== 'guest' && state.phase === 'playing' ? '<button class="btn ghost" data-act="restart">Terminar partida (volver al lobby)</button>' : ''}
    <button class="btn danger" data-act="exit">Salir al inicio</button>`);
  if (ui.modal === 'traps') return vTraps();
  return '';
}

const sheet = (title, html) => `<div class="modal" data-act="closeModal"><div class="sheet" data-stop>
  <div class="sheet-head"><h3>${title}</h3><button class="x" data-act="closeModal">×</button></div>${html}</div></div>`;

// Te tiraron una trampa: ¿te defiendes?
function vDefend(at) {
  const me = P(at.target), t = TRAPS[at.trap];
  const opt = (k) => {
    const d = TRAPS[k], has = me.traps.filter((x) => x === k).length;
    const label = has ? `Usar${has > 1 ? ` (tienes ${has})` : ''}` : `Comprar · ${d.cost} pts`;
    const can = has || me.pts >= d.cost;
    return `<div class="trap ${has ? 'owned' : ''}"><div class="temoji">${d.emoji}</div><div class="tinfo"><b>${d.name}</b><small>${k === 'escudo' ? 'La bloqueas.' : `Se la devuelves a ${nm(at.by)}.`}</small></div>
      <button class="btn small ${has ? 'primary' : ''}" data-act="defend" data-k="${k}" ${can ? '' : 'disabled'}>${label}</button></div>`;
  };
  return `<div class="modal"><div class="sheet defend">
    <div class="sheet-head"><h3>🚨 ${role === 'local' ? `${esc(me.name)}, ¡te atacan!` : '¡Te atacan!'}</h3>${clock(at.deadline)}</div>
    <div class="attack-card"><div class="temoji big">${t.emoji}</div>
      <div><b>${nm(at.by)}</b> te tiró <b>${t.name}</b>${at.mirror ? ' (rebotada con Espejo 🪞)' : ''}<br><small>${t.desc}</small></div></div>
    <h4>¿Te defiendes?</h4>${opt('escudo')}${opt('espejo')}
    <div class="wallet">${role === 'local' ? esc(me.name) + ' tiene' : 'Tienes'} <b>${me.pts}</b> puntos</div>
    <button class="btn big ghost" data-act="defend" data-k="">Aceptar 😩</button>
  </div></div>`;
}

function vTraps() {
  const local = role === 'local';
  const whoId = local ? (ui.trapWho && P(ui.trapWho) ? ui.trapWho : cur().id) : myId;
  const who = P(whoId);
  if (!who) return '';
  if (ui.pendingTrap) {
    const t = TRAPS[ui.pendingTrap];
    const opts = t.target === 'cat'
      ? Object.entries(CATEGORIES).filter(([k]) => state.settings.cats[k] && k !== 'comodin').map(([k, c]) => `<button class="opt" data-act="useTarget" data-t="${k}">${c.emoji} ${c.name}</button>`).join('')
      : state.players.filter((p) => p.id !== whoId).map((p) => `<button class="opt" data-act="useTarget" data-t="${p.id}">${esc(p.name)}</button>`).join('');
    return sheet(`${t.emoji} ${t.name}`, `<p class="muted">${t.desc}</p><h4>${t.target === 'cat' ? 'Elige la categoría' : '¿A quién?'}</h4>
      <div class="opts grid">${opts}</div><button class="btn ghost" data-act="cancelTrap">Cancelar</button>`);
  }
  const tabs = local ? `<div class="chips tabs">${state.players.map((p) => `<button class="chip ${p.id === whoId ? 'on' : ''}" data-act="trapWho" data-id="${p.id}">${esc(p.name)}</button>`).join('')}</div>` : '';
  const myTurn = cur()?.id === whoId && !state.attack;
  const counts = {};
  for (const k of who.traps) counts[k] = (counts[k] || 0) + 1;
  const owned = Object.entries(counts).map(([k, n]) => {
    const t = TRAPS[k];
    const btn = t.defense ? '<small class="muted">Se usa cuando te atacan</small>'
      : `<button class="btn small primary" data-act="useTrap" data-k="${k}" ${!myTurn || (k === 'paso' && state.card?.by !== whoId) ? 'disabled' : ''}>Usar</button>`;
    return `<div class="trap owned"><div class="temoji">${t.emoji}</div><div class="tinfo"><b>${t.name}${n > 1 ? ` ×${n}` : ''}</b><small>${t.desc}</small></div>${btn}</div>`;
  }).join('');
  const turnNote = myTurn ? '' : `<p class="hint">Las trampas de ataque se usan solo en ${local ? 'el turno de ' + esc(who.name) : 'tu turno'}. Puedes comprar cuando quieras.</p>`;
  const shop = Object.entries(TRAPS).map(([k, t]) => `<div class="trap"><div class="temoji">${t.emoji}</div><div class="tinfo"><b>${t.name}</b><small>${t.desc}</small></div>
      <button class="btn small" data-act="buy" data-k="${k}" ${who.pts < t.cost ? 'disabled' : ''}>${t.cost} pts</button></div>`).join('');
  return sheet('🃏 Cartas trampa', `${tabs}
    <div class="wallet">${local ? esc(who.name) + ' tiene' : 'Tienes'} <b>${who.pts}</b> puntos</div>
    ${owned ? `<h4>Tus cartas</h4>${turnNote}${owned}` : ''}
    <h4>Tienda</h4><p class="muted small">Los puntos que gastas se restan de tu marcador.</p>${shop}`);
}

// ===================================================================== eventos
const ACTIONS = {
  nav: (d) => { ui.view = d.to; ui.error = ''; render(); },
  goLocal: () => { unlock(); narrate('bienvenida'); startLocal(); },
  goHost: () => { unlock(); ui.view = 'hostName'; ui.error = ''; render(); },
  goJoin: () => { unlock(); ui.view = 'join'; ui.error = ''; render(); },
  createRoom: () => {
    const name = document.getElementById('nameInput').value.trim();
    if (!name) { ui.error = 'Escribe tu nombre'; return render(); }
    ui.name = name; localStorage.setItem('pt_name', name);
    narrate('bienvenida');
    music.init().catch(() => {}); // crear el reproductor dentro del toque (desbloquea audio en móviles)
    startHost();
  },
  joinRoom: () => {
    const code = document.getElementById('codeInput').value.trim().toUpperCase();
    const name = document.getElementById('nameInput').value.trim();
    ui.code = code; ui.name = name;
    if (code.length !== 4 || !name) { ui.error = 'Completa el código y tu nombre'; return render(); }
    localStorage.setItem('pt_name', name);
    startGuest(code, name);
  },
  resume: () => {
    unlock();
    const sv = savedGame();
    if (!sv) return;
    if (sv.role === 'host') { useId(sv.state.hostId); ui.name = sv.state.players.find((p) => p.id === myId)?.name || ui.name || 'Anfitrión'; music.init().catch(() => {}); startHost(sv.state); }
    else startLocal(sv.state);
  },
  rejoin: () => {
    unlock();
    const g = JSON.parse(localStorage.getItem('pt_guest'));
    useId(g.id);
    startGuest(g.code, g.name);
  },
  exit: () => { if (role && state?.phase === 'playing' && !confirm('¿Salir de la partida?')) return; if (role !== 'guest') localStorage.removeItem('pt_save'); exitToHome(); },
  addPlayer: () => {
    const el = document.getElementById('newPlayer');
    if (!el.value.trim()) return;
    dispatch({ type: 'addPlayer', name: el.value });
    document.getElementById('newPlayer')?.focus();
  },
  removePlayer: (d) => dispatch({ type: 'removePlayer', id: d.id }),
  toggleCat: (d) => dispatch({ type: 'settings', settings: { cats: { ...state.settings.cats, [d.k]: !state.settings.cats[d.k] } } }),
  target: (d) => dispatch({ type: 'settings', settings: { target: +d.n } }),
  level: (d) => dispatch({ type: 'settings', settings: { level: d.k } }),
  start: () => {
    unlock();
    if (state.settings.cats.cancion && role !== 'guest') music.init().catch(() => {});
    dispatch({ type: 'start' });
  },
  restart: () => { ui.modal = null; dispatch({ type: 'restart' }); },
  draw: () => { unlock(); dispatch({ type: 'draw' }); },
  next: () => { if (state?.card?.cat === 'tragos') sfx.clink(); dispatch({ type: 'next' }); },
  resolve: (d) => { if (d.ok !== '1') sfx.clink(); dispatch({ type: 'resolve', ok: d.ok === '1' }); },
  quack: () => { unlock(); sfx.quack(); },
  answer: (d) => dispatch({ type: 'answer', i: +d.i }),
  vote: (d) => dispatch({ type: 'vote', target: d.id }),
  reveal: () => dispatch({ type: 'reveal' }),
  bombStart: () => { unlock(); dispatch({ type: 'bombStart' }); },
  bombPass: () => dispatch({ type: 'bombPass' }),
  songPlay: () => dispatch({ type: 'songPlay' }),
  songBuzz: () => { sfx.buzz(); dispatch({ type: 'songBuzz' }); },
  songLocal: (d) => dispatch({ type: 'songLocal', id: d.id || null }),
  songNext: () => dispatch({ type: 'songNext' }),
  verdict: (d) => dispatch({ type: 'songVerdict', ok: d.ok === '1' }),
  menu: () => { ui.modal = 'menu'; render(); },
  openTraps: () => { ui.modal = 'traps'; ui.pendingTrap = null; ui.trapWho = null; render(); },
  closeModal: () => { ui.modal = null; ui.pendingTrap = null; render(); },
  trapWho: (d) => { ui.trapWho = d.id; render(); },
  buy: (d) => dispatch({ type: 'buy', trap: d.k, who: trapWhoId() }),
  useTrap: (d) => {
    if (TRAPS[d.k].target) { ui.pendingTrap = d.k; return render(); }
    dispatch({ type: 'useTrap', trap: d.k, who: trapWhoId() });
    ui.modal = null; render();
  },
  useTarget: (d) => {
    dispatch({ type: 'useTrap', trap: ui.pendingTrap, who: trapWhoId(), target: d.t });
    ui.modal = null; ui.pendingTrap = null; render();
  },
  cancelTrap: () => { ui.pendingTrap = null; render(); },
  defend: (d) => dispatch({ type: 'defend', use: d.k || null }),
  share: async () => {
    try { await navigator.share({ title: 'PaTomar', text: `¡Únete a mi sala de PaTomar! Código ${state.room}`, url: ui.link }); }
    catch { ACTIONS.copy(); }
  },
  copy: async () => {
    try { await navigator.clipboard.writeText(ui.link); showToast({ text: 'Link copiado', emoji: '📋' }, 'pop'); }
    catch { prompt('Copia el link:', ui.link); }
  },
};
const trapWhoId = () => (role === 'local' ? (ui.trapWho && P(ui.trapWho) ? ui.trapWho : cur().id) : myId);

$app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.classList.contains('modal') && e.target.closest('[data-stop]')) return;
  if (el.disabled) return;
  if (el.dataset.act !== 'quack') sfx.tap();
  ACTIONS[el.dataset.act]?.(el.dataset);
});
$app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'newPlayer') ACTIONS.addPlayer();
  if (e.target.id === 'nameInput' && ui.view === 'hostName') ACTIONS.createRoom();
  if (e.target.id === 'nameInput' && ui.view === 'join') ACTIONS.joinRoom();
});
$app.addEventListener('change', (e) => {
  if (e.target.dataset.pref) { setPref(e.target.dataset.pref, e.target.checked); return; }
  if (e.target.id === 'playlistInput') dispatch({ type: 'settings', settings: { playlist: music.parsePlaylist(e.target.value) } });
});
$app.addEventListener('input', (e) => {
  if (e.target.id === 'codeInput') { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); ui.code = e.target.value; }
  if (e.target.id === 'nameInput') ui.name = e.target.value;
});

// relojes de cuenta regresiva (pitido en los últimos 5 segundos)
let lastBeep = '';
function tickClocks() {
  for (const el of document.querySelectorAll('[data-deadline]')) {
    const s = Math.max(0, Math.ceil((+el.dataset.deadline - hostNow()) / 1000));
    el.textContent = `⏱ ${s}s`;
    el.classList.toggle('low', s <= 5);
    const key = el.dataset.deadline + ':' + s;
    if (s >= 1 && s <= 5 && key !== lastBeep) { lastBeep = key; sfx.count(s === 1); }
  }
}
setInterval(tickClocks, 250);

// QR (librería cargada desde CDN; si falla, solo se muestra el link)
let qrLib;
function drawQR(text) {
  const box = document.getElementById('qr');
  const go = () => {
    const q = window.qrcode(0, 'M'); q.addData(text); q.make();
    box.innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
  };
  if (window.qrcode) return go();
  if (!qrLib) {
    qrLib = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';
      s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }
  qrLib.then(() => { const b = document.getElementById('qr'); if (b) go(); }).catch(() => {});
}

// ===================================================================== botón de silencio
const $mute = document.getElementById('muteBtn');
function paintMute() {
  $mute.textContent = prefs.muted ? '🔇' : '🔊';
  $mute.classList.toggle('off', prefs.muted);
  $mute.setAttribute('aria-label', prefs.muted ? 'Activar sonido' : 'Silenciar');
  $mute.title = prefs.muted ? 'Activar sonido' : 'Silenciar todo';
}
$mute.addEventListener('click', () => {
  unlock();
  setMuted(!prefs.muted);
  music.setMuted(prefs.muted);
  paintMute();
  if (!prefs.muted) sfx.pop();
});
music.setMuted(prefs.muted);
paintMute();

// ===================================================================== inicio
const params = new URLSearchParams(location.search);
if (params.get('sala')) { ui.view = 'join'; ui.code = params.get('sala').toUpperCase(); }
render();
