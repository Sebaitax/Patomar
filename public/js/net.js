// Conexión con el servidor relay (Server-Sent Events + POST).
// Identidad POR PESTAÑA (sessionStorage): sobrevive a recargar, pero dos pestañas abiertas
// nunca comparten identidad. Para retomar una partida guardada se usa setId().
const newId = () => Math.random().toString(36).slice(2, 10);
export let myId = sessionStorage.getItem('pt_tab_id') || newId();
sessionStorage.setItem('pt_tab_id', myId);
export function setId(id) { if (id) { myId = id; sessionStorage.setItem('pt_tab_id', id); } }

export async function createRoom(code) {
  const r = await fetch('/api/create', { method: 'POST', body: JSON.stringify({ id: myId, code }) });
  if (!r.ok) throw new Error('No se pudo crear la sala');
  return (await r.json()).code;
}

export async function roomExists(code) {
  const r = await fetch('/api/room?code=' + encodeURIComponent(code));
  return r.ok;
}

export async function serverInfo() {
  try { return await (await fetch('/api/info')).json(); } catch { return {}; }
}

// Long-polling: pide mensajes nuevos; el servidor responde apenas hay algo (o a los 25 s).
let room, session = 0, ctrl = null;
// Diferencia entre el reloj del servidor y el de este teléfono (ms). Los relojes de los
// celulares no coinciden: sin esto, una cuenta regresiva hecha con la hora del anfitrión
// aparece en 0 en un teléfono que va adelantado.
export let offset = 0;
let synced = false;
export function connect(code, name, onMsg, onStatus) {
  disconnect();
  room = code;
  const my = ++session;
  let ack = 0, status = '';
  const set = (s) => { if (s !== status) { status = s; onStatus?.(s); } };
  (async () => {
    while (my === session) {
      try {
        ctrl = new AbortController();
        const kill = setTimeout(() => ctrl.abort(), 40000);
        const r = await fetch(`/api/poll?room=${code}&id=${myId}&name=${encodeURIComponent(name || '')}&ack=${ack}`, { signal: ctrl.signal, cache: 'no-store' });
        clearTimeout(kill);
        if (my !== session) return;
        if (r.status === 404) { set('noroom'); await new Promise((res) => setTimeout(res, 2500)); continue; }
        if (!r.ok) throw new Error('http ' + r.status);
        const { msgs, now } = await r.json();
        if (now) { const o = now - Date.now(); offset = synced ? Math.round(offset * 0.7 + o * 0.3) : o; synced = true; }
        set('ok');
        for (const e of msgs) { ack = Math.max(ack, e.s); try { onMsg(e.m); } catch (err) { console.error(err); } }
      } catch {
        if (my !== session) return;
        set('reconnecting');
        await new Promise((res) => setTimeout(res, 1500));
      }
    }
  })();
}

export function disconnect() {
  session++;
  try { ctrl?.abort(); } catch {}
}

export function send(msg) {
  // sin keepalive: tiene un cupo de 64 KB en vuelo y descarta envíos en silencio cuando se llena
  return fetch('/api/send', { method: 'POST', body: JSON.stringify({ room, id: myId, msg }) }).catch(() => {});
}
