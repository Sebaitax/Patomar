// Efectos de sonido (sintetizados, sin archivos) + narración.
// Narración: si existe /audio/<clave>.mp3 se usa tu grabación; si no, voz sintética del navegador.

export const NARRATION = {
  bienvenida: '¡Bienvenidos a PaTomar, el juego pa\' tomar!',
  empieza: '¡Que empiece el carrete!',
  cat_yonunca: '¡Yo nunca nunca!',
  cat_toman: '¡Toman los...!',
  cat_reto: '¡Reto!',
  cat_probable: '¿Quién es más probable?',
  cat_cultura: '¡Cultura chupística!',
  cat_hot: '¡Pregunta hot!',
  cat_trivia: '¡Trivia!',
  cat_bomba: '¡Cuidado... la bomba!',
  cat_cancion: '¡Adivina la canción!',
  cat_regla: '¡Nueva regla!',
  cat_comodin: '¡Comodín!',
  cat_tragos: '¡A tomar!',
  boom: '¡Bum! ¡Te explotó, a tomar!',
  correcto: '¡Correcto!',
  incorrecto: '¡Error! A tomar.',
  trampa: '¡Carta trampa!',
  ataque: '¡Ataque! ¿Te vas a defender?',
  escudo: '¡Bloqueado!',
  espejo: '¡Rebotó!',
  nadie: 'Nadie la sacó... ¡toman todos!',
  ganador: '¡Tenemos ganador!',
};

let ctx;
const available = new Set();
// Revisa qué grabaciones existen apenas carga la página (antes del primer toque),
// para que la bienvenida ya sepa que hay grabación y no use la voz robot.
// Canciones (no son narración): campeones.mp3 suena cuando alguien gana.
const SONGS = ['campeones'];
const checks = {};
for (const k of [...Object.keys(NARRATION), ...SONGS])
  checks[k] = fetch(`/audio/${k}.mp3`, { method: 'HEAD', cache: 'no-cache' })
    .then((r) => { if (r.ok) available.add(k); })
    .catch(() => {})
    .finally(() => { checks[k] = null; });
export const prefs = {
  muted: JSON.parse(localStorage.getItem('pt_muted') ?? 'false'),
  sfx: JSON.parse(localStorage.getItem('pt_sfx') ?? 'true'),
  voice: JSON.parse(localStorage.getItem('pt_voice') ?? 'true'),
  tts: JSON.parse(localStorage.getItem('pt_tts') ?? 'true'),
  guestVoice: JSON.parse(localStorage.getItem('pt_guestVoice') ?? 'false'),
};
export function setPref(k, v) { prefs[k] = v; localStorage.setItem('pt_' + k, JSON.stringify(v)); }

/** Silencio total en este teléfono: efectos, narración (y la música, desde app.js). */
export function setMuted(v) {
  setPref('muted', v);
  if (v) {
    try { current?.pause(); } catch {}
    window.speechSynthesis?.cancel();
    stopSong();
  }
}

export function unlock() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {}
  window.speechSynthesis?.getVoices();
}

// ---------------------------------------------------------------------
//  Efectos de sonido sintetizados (sin archivos)
// ---------------------------------------------------------------------
const on = () => ctx && prefs.sfx && !prefs.muted;

function tone(freq, dur, type = 'sine', vol = 0.2, when = 0, slide) {
  if (!on()) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008); // ataque corto: evita el "click"
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + dur + 0.02);
}

/** Ruido filtrado. filter: lowpass | highpass | bandpass; sweep = frecuencia final del filtro. */
function noise(dur, vol = 0.5, { when = 0, filter = 'lowpass', freq = 900, sweep, q = 1, fadeIn = 0 } = {}) {
  if (!on()) return;
  const t = ctx.currentTime + when;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const x = i / len;
    const env = fadeIn ? Math.min(1, x / fadeIn) * Math.pow(1 - x, 1.5) : Math.pow(1 - x, 2);
    d[i] = (Math.random() * 2 - 1) * env;
  }
  const src = ctx.createBufferSource();
  const g = ctx.createGain();
  const f = ctx.createBiquadFilter();
  f.type = filter; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
  g.gain.value = vol;
  src.buffer = buf;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t);
}

/** "Cuac" de pato: sierra con formante, bajando de tono. */
function quack(when = 0, pitch = 1) {
  if (!on()) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(560 * pitch, t);
  o.frequency.exponentialRampToValueAtTime(340 * pitch, t + 0.16);
  f.type = 'bandpass'; f.frequency.value = 1200; f.Q.value = 3;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.35, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  o.connect(f).connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + 0.2);
}

let lastTap = 0;
export const sfx = {
  // interfaz
  tap() { const n = performance.now(); if (n - lastTap < 90) return; lastTap = n; tone(800, 0.035, 'sine', 0.07); },
  pop() { tone(520, 0.09, 'sine', 0.2, 0, 1250); tone(1250, 0.06, 'triangle', 0.08, 0.07); },
  unpop() { tone(900, 0.12, 'sine', 0.16, 0, 320); },
  quack() { quack(0); quack(0.2, 1.08); },
  // juego
  start() {
    [392, 523, 659, 784].forEach((f, i) => tone(f, 0.16, 'triangle', 0.17, i * 0.08));
    [523, 659, 784, 1046].forEach((f) => tone(f, 0.55, 'triangle', 0.08, 0.34));
    noise(0.7, 0.18, { when: 0.3, filter: 'highpass', freq: 2500, fadeIn: 0.15 });
  },
  turn() { tone(880, 0.16, 'sine', 0.14); tone(1318, 0.28, 'sine', 0.12, 0.11); },
  flip() {
    noise(0.16, 0.35, { filter: 'bandpass', freq: 1200, sweep: 4200, q: 0.8, fadeIn: 0.3 });
    tone(500, 0.08, 'triangle', 0.12, 0.05); tone(900, 0.1, 'triangle', 0.1, 0.11);
  },
  coin() { tone(988, 0.07, 'square', 0.07); tone(1319, 0.32, 'square', 0.07, 0.07); },
  lose() { tone(523, 0.16, 'triangle', 0.16); tone(392, 0.3, 'triangle', 0.16, 0.14, 330); },
  clink() { // brindis: dos vasos chocando
    for (const w of [0, 0.13]) {
      tone(2637, 0.45, 'sine', 0.09, w); tone(3520, 0.3, 'sine', 0.05, w); tone(4186, 0.2, 'sine', 0.035, w);
      noise(0.03, 0.15, { when: w, filter: 'highpass', freq: 5000 });
    }
  },
  count(last = false) { tone(last ? 1320 : 1000, 0.07, 'square', 0.07); },
  whoosh() { noise(0.28, 0.45, { filter: 'bandpass', freq: 400, sweep: 2600, q: 1.2, fadeIn: 0.5 }); },
  tick() { tone(1400, 0.04, 'square', 0.08); },
  boom() { noise(1.4, 0.9); tone(120, 0.9, 'sawtooth', 0.3, 0, 30); vibrate([400]); },
  buzz() { tone(220, 0.35, 'square', 0.25); vibrate([120]); },
  ok() { tone(660, 0.12, 'triangle', 0.2); tone(990, 0.2, 'triangle', 0.2, 0.1); },
  bad() { tone(300, 0.25, 'sawtooth', 0.15, 0, 150); },
  trap() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.12, 'square', 0.1, i * 0.07)); },
  shield() { // golpe metálico
    tone(196, 0.25, 'square', 0.12); tone(1568, 0.5, 'sine', 0.08, 0.01); tone(2350, 0.35, 'sine', 0.05, 0.01);
    noise(0.08, 0.3, { filter: 'bandpass', freq: 3000, q: 2 });
  },
  // "Adivina la canción": rasguño de DJ, redoble bajo la voz y platillo al cerrar
  scratch(when = 0) {
    noise(0.12, 0.55, { when, filter: 'bandpass', freq: 350, sweep: 2800, q: 5, fadeIn: 0.2 });
    noise(0.16, 0.55, { when: when + 0.13, filter: 'bandpass', freq: 2600, sweep: 450, q: 5, fadeIn: 0.2 });
  },
  /** Redoble que va subiendo. Devuelve una función para detenerlo. */
  roll() {
    let n = 0;
    const iv = setInterval(() => {
      const v = Math.min(0.04 + n * 0.0025, 0.16); // bajo, para no tapar la voz
      noise(0.07, v, { filter: 'bandpass', freq: 1900, q: 0.8 });
      if (n % 2 === 0) tone(185, 0.06, 'triangle', v * 0.6);
      n++;
    }, 55);
    return () => clearInterval(iv);
  },
  crash() {
    tone(95, 0.45, 'sine', 0.35, 0, 45); // bombo
    noise(0.25, 0.35, { filter: 'lowpass', freq: 400 });
    noise(1.8, 0.32, { filter: 'highpass', freq: 3800 }); // platillo
  },
  mirror() { tone(400, 0.18, 'sine', 0.16, 0, 1600); tone(1600, 0.22, 'sine', 0.14, 0.17, 400); },
  win() {
    [523, 659, 784, 659, 784, 1046].forEach((f, i) => tone(f, 0.2, 'triangle', 0.2, i * 0.13));
    for (let i = 0; i < 7; i++) noise(0.25, 0.25, { when: 0.85 + i * 0.11 + Math.random() * 0.05, filter: 'bandpass', freq: 1500 + Math.random() * 3000, q: 1.5 });
  },
};

export function vibrate(p) { try { navigator.vibrate?.(p); } catch {} }

let current;
/** Narra una frase. Devuelve una promesa que se cumple cuando termina de hablar (o si no habla). */
export function say(key, fallbackText) {
  if (!prefs.voice || prefs.muted) return Promise.resolve();
  if (checks[key]) return checks[key].then(() => say(key, fallbackText)); // aún no sabemos si hay grabación
  const text = NARRATION[key] || fallbackText;
  try { current?.pause(); } catch {}
  window.speechSynthesis?.cancel();
  if (available.has(key)) {
    const a = current = new Audio(`/audio/${key}.mp3`);
    return new Promise((done) => {
      const end = () => done();
      a.addEventListener('ended', end); a.addEventListener('error', end); a.addEventListener('pause', end);
      a.play().catch(end);
      setTimeout(end, 8000); // por si el navegador nunca avisa
    });
  }
  if (!prefs.tts || !text || !window.speechSynthesis) return Promise.resolve();
  const u = new SpeechSynthesisUtterance(text);
  const voices = speechSynthesis.getVoices();
  u.voice = voices.find((v) => v.lang === 'es-CL') || voices.find((v) => v.lang === 'es-US') || voices.find((v) => v.lang.startsWith('es')) || null;
  u.lang = u.voice?.lang || 'es-CL';
  u.rate = 1.05; u.pitch = 1.1;
  return new Promise((done) => {
    u.onend = u.onerror = () => done();
    speechSynthesis.speak(u);
    setTimeout(done, 6000);
  });
}

// ---------------------------------------------------------------------
//  Canción de victoria
// ---------------------------------------------------------------------
let song;
/** Toca una canción de /audio/ (si existe). Devuelve true si la va a tocar. */
export async function playSong(key) {
  if (checks[key]) await checks[key];
  if (prefs.muted || !available.has(key)) return false;
  stopSong();
  song = new Audio(`/audio/${key}.mp3`);
  song.play().catch(() => {});
  return true;
}
export function stopSong() {
  if (!song) return;
  try { song.pause(); } catch {}
  song = null;
}
