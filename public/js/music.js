// Reproductor oculto de YouTube para "Adivina la canción". Solo suena en el teléfono anfitrión.
let apiPromise, player, readyPromise;
let ids = [];
let listId = null;
const usedIds = new Set();
let lastErr = null;
let muted = false;

function loadApi() {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve();
    window.onYouTubeIframeAPIReady = () => resolve();
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiPromise = null; reject(new Error('No se pudo cargar YouTube (¿sin internet?)')); };
    document.head.appendChild(s);
  });
  return apiPromise;
}

export function parsePlaylist(v) {
  const m = String(v || '').match(/[?&]list=([\w-]+)/);
  return m ? m[1] : String(v || '').trim();
}

/** Crear el reproductor. Llamar desde un toque del usuario (para desbloquear audio en móviles). */
export function init() {
  if (readyPromise) return readyPromise;
  readyPromise = loadApi().then(() => new Promise((resolve) => {
    const host = document.createElement('div');
    host.id = 'yt-hidden';
    host.innerHTML = '<div id="yt-player"></div>';
    document.body.appendChild(host);
    player = new YT.Player('yt-player', {
      width: 200, height: 200,
      playerVars: { playsinline: 1, controls: 0, disablekb: 1, rel: 0, modestbranding: 1 },
      events: {
        onReady: () => resolve(player),
        onError: (e) => { lastErr = e.data; },
      },
    });
  }));
  readyPromise.catch(() => { readyPromise = null; });
  return readyPromise;
}

async function loadIds(list) {
  if (listId === list && ids.length) return ids;
  await init();
  listId = list; ids = []; usedIds.clear();
  player.cuePlaylist({ listType: 'playlist', list });
  for (let i = 0; i < 40 && !ids.length; i++) {
    await new Promise((r) => setTimeout(r, 150));
    ids = player.getPlaylist?.() || [];
  }
  if (!ids.length) throw new Error('No se pudo leer la playlist (¿es pública?)');
  return ids;
}

function waitPlaying(ms) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      const st = player.getPlayerState?.();
      if (st === 1) { clearInterval(iv); resolve(); }
      else if (lastErr != null) { clearInterval(iv); reject(new Error('embed:' + lastErr)); }
      else if (Date.now() - t0 > ms) { clearInterval(iv); reject(new Error('El navegador bloqueó el audio: toca ▶ para reproducir')); }
    }, 120);
  });
}

function cleanTitle(t) {
  return (t || '')
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/\b(official|video|oficial|lyrics?|letra|audio|hd|4k|videoclip)\b/gi, '')
    .replace(/\s{2,}/g, ' ').replace(/[\s\-|]+$/, '').trim();
}

/** Reproduce una canción al azar de la playlist, desde un punto aleatorio. Devuelve el título. */
export async function playRandom(list) {
  list = parsePlaylist(list);
  await loadIds(list);
  for (let attempt = 0; attempt < 4; attempt++) {
    let pool = ids.filter((id) => !usedIds.has(id));
    if (!pool.length) { usedIds.clear(); pool = ids; }
    const vid = pool[Math.floor(Math.random() * pool.length)];
    usedIds.add(vid);
    lastErr = null;
    player.setVolume(100);
    if (muted) player.mute(); else player.unMute();
    player.loadVideoById({ videoId: vid, startSeconds: 25 + Math.floor(Math.random() * 40) });
    try {
      await waitPlaying(6000);
      return cleanTitle(player.getVideoData()?.title) || '(sin título)';
    } catch (e) {
      if (!String(e.message).startsWith('embed:')) throw e; // bloqueo de autoplay: no seguir intentando
    }
  }
  throw new Error('Esos videos no se pueden reproducir fuera de YouTube');
}

export function pause() { try { player?.pauseVideo(); } catch {} }
export function resume() { try { player?.playVideo(); } catch {} }
/** Silenciar/activar la música (botón 🔇). */
export function setMuted(m) {
  muted = m;
  try { m ? player?.mute() : player?.unMute(); } catch {}
}
export function stop() { try { player?.stopVideo(); } catch {} }
