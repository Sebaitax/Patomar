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
let checked = false;
export const prefs = {
  sfx: JSON.parse(localStorage.getItem('pt_sfx') ?? 'true'),
  voice: JSON.parse(localStorage.getItem('pt_voice') ?? 'true'),
  tts: JSON.parse(localStorage.getItem('pt_tts') ?? 'true'),
  guestVoice: JSON.parse(localStorage.getItem('pt_guestVoice') ?? 'false'),
};
export function setPref(k, v) { prefs[k] = v; localStorage.setItem('pt_' + k, JSON.stringify(v)); }

export function unlock() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {}
  if (!checked) {
    checked = true;
    for (const k of Object.keys(NARRATION))
      fetch(`/audio/${k}.mp3`, { method: 'HEAD' }).then((r) => r.ok && available.add(k)).catch(() => {});
    window.speechSynthesis?.getVoices();
  }
}

function tone(freq, dur, type = 'sine', vol = 0.2, when = 0, slide) {
  if (!ctx || !prefs.sfx) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + dur);
}
function noise(dur, vol = 0.5) {
  if (!ctx || !prefs.sfx) return;
  const len = ctx.sampleRate * dur;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const src = ctx.createBufferSource();
  const g = ctx.createGain();
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = 900;
  g.gain.value = vol;
  src.buffer = buf;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start();
}

export const sfx = {
  flip() { tone(500, 0.08, 'triangle', 0.15); tone(900, 0.1, 'triangle', 0.12, 0.06); },
  tick() { tone(1400, 0.04, 'square', 0.08); },
  boom() { noise(1.4, 0.9); tone(120, 0.9, 'sawtooth', 0.3, 0, 30); vibrate([400]); },
  buzz() { tone(220, 0.35, 'square', 0.25); vibrate([120]); },
  ok() { tone(660, 0.12, 'triangle', 0.2); tone(990, 0.2, 'triangle', 0.2, 0.1); },
  bad() { tone(300, 0.25, 'sawtooth', 0.15, 0, 150); },
  trap() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.12, 'square', 0.1, i * 0.07)); },
  win() { [523, 659, 784, 659, 784, 1046].forEach((f, i) => tone(f, 0.2, 'triangle', 0.2, i * 0.13)); },
  tap() { tone(800, 0.03, 'sine', 0.08); },
};

export function vibrate(p) { try { navigator.vibrate?.(p); } catch {} }

let current;
export function say(key, fallbackText) {
  if (!prefs.voice) return;
  const text = NARRATION[key] || fallbackText;
  try { current?.pause(); } catch {}
  window.speechSynthesis?.cancel();
  if (available.has(key)) {
    current = new Audio(`/audio/${key}.mp3`);
    current.play().catch(() => {});
    return;
  }
  if (!prefs.tts || !text || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text);
  const voices = speechSynthesis.getVoices();
  u.voice = voices.find((v) => v.lang === 'es-CL') || voices.find((v) => v.lang === 'es-US') || voices.find((v) => v.lang.startsWith('es')) || null;
  u.lang = u.voice?.lang || 'es-CL';
  u.rate = 1.05; u.pitch = 1.1;
  speechSynthesis.speak(u);
}
