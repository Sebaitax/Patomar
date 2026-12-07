// PaTomar - servidor de desarrollo sin dependencias.
// Sirve /public y hace de "relay" entre teléfonos de una misma sala.
// El teléfono anfitrión ejecuta toda la lógica del juego; el servidor solo reenvía mensajes.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.webmanifest': 'application/manifest+json',
};

// Transporte: long-polling (funciona detrás de túneles/proxies que no dejan pasar SSE ni WebSockets).
// Cada cliente tiene una cola de mensajes; hace GET /api/poll?ack=N y el servidor responde
// apenas hay algo nuevo (o a los 25 s vacío). Si un cliente deja de preguntar ~12 s, queda offline.
/** rooms: code -> { hostId, clients: Map(id -> Client), lastState, touched }
 *  Client: { name, queue: [{s, m}], seq, waiter: res|null, timer, last, online } */
const rooms = new Map();
const POLL_HOLD = 25000;
const OFFLINE_AFTER = 12000;

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join(''); } while (rooms.has(c));
  return c;
}

function flush(c) {
  if (!c.waiter || !c.queue.length) return;
  clearTimeout(c.timer);
  const res = c.waiter;
  c.waiter = null;
  json(res, 200, { msgs: c.queue, now: Date.now() });
}

function enqueue(c, msg) {
  if (!c) return;
  if (msg.type === 'state') c.queue = c.queue.filter((e) => e.m.type !== 'state'); // solo importa el último estado
  c.queue.push({ s: ++c.seq, m: msg });
  if (c.queue.length > 300) c.queue.splice(0, c.queue.length - 300);
  flush(c);
}

function readBody(req, limit = 1e6) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > limit) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function toHost(room, msg) {
  enqueue(room.clients.get(room.hostId), msg);
}

// ---------------------------------------------------------------------
//  Editor de contenido: guarda public/data/contenido.json
// ---------------------------------------------------------------------
const CONTENIDO = path.join(PUBLIC, 'data', 'contenido.json');
const RESPALDOS = path.join(__dirname, 'respaldos');
// Estas claves están amarradas al código del juego: se editan, pero no se agregan ni se borran.
const CAT_KEYS = ['yonunca', 'toman', 'reto', 'probable', 'cultura', 'hot', 'trivia', 'bomba', 'cancion', 'regla', 'tragos', 'comodin'];
const TRAP_KEYS = ['doble', 'salto', 'robo', 'trago', 'seco', 'espejo', 'escudo', 'paso', 'elijo'];
const POINT_KEYS = ['reto', 'hot', 'triviaLocal', 'triviaFirst', 'triviaOk', 'cancion', 'bombaSurvive', 'comodinPts'];
const PENALTY_KEYS = ['yonunca', 'toman', 'reto', 'hot', 'trivia', 'probable', 'cultura', 'regla', 'bomba', 'cancion', 'cancionNadie', 'tragos'];
const TEXT_LISTS = ['YONUNCA', 'TOMAN', 'RETOS', 'PROBABLE', 'CULTURA', 'HOT', 'BOMBA', 'REGLAS'];

function validarContenido(d) {
  const err = [];
  const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const txt = (v) => typeof v === 'string' && v.trim() !== '';
  const int = (v, min = 0) => Number.isInteger(v) && v >= min;
  const sameKeys = (o, keys, name) => {
    if (!obj(o)) return err.push(`${name}: falta`), false;
    const k = Object.keys(o);
    if (k.length !== keys.length || !keys.every((x) => k.includes(x))) return err.push(`${name}: las claves no calzan`), false;
    return true;
  };
  if (!obj(d)) return ['El contenido no es un objeto JSON'];

  if (sameKeys(d.CATEGORIES, CAT_KEYS, 'Categorías'))
    for (const [k, c] of Object.entries(d.CATEGORIES))
      if (!obj(c) || !txt(c.name) || typeof c.emoji !== 'string' || !/^#[0-9a-f]{6}$/i.test(c.color || '')) err.push(`Categoría ${k}: nombre, emoji o color inválido`);
  if (sameKeys(d.WEIGHTS, CAT_KEYS, 'Pesos')) {
    if (!Object.values(d.WEIGHTS).every((w) => int(w))) err.push('Pesos: deben ser enteros ≥ 0');
    else if (!Object.values(d.WEIGHTS).some((w) => w > 0)) err.push('Pesos: al menos una categoría debe tener peso > 0');
  }
  if (!Array.isArray(d.DRINKS) || !d.DRINKS.length || !d.DRINKS.every(txt)) err.push('Tragos (escala): debe haber al menos uno y ninguno vacío');
  else if (sameKeys(d.PENALTY, PENALTY_KEYS, 'Castigos'))
    for (const [k, r] of Object.entries(d.PENALTY))
      if (!Array.isArray(r) || r.length !== 2 || !int(r[0]) || !int(r[1]) || r[0] > r[1] || r[1] >= d.DRINKS.length) err.push(`Castigo ${k}: rango inválido`);
  if (sameKeys(d.LEVELS, ['suave', 'normal', 'pesado'], 'Niveles'))
    for (const [k, l] of Object.entries(d.LEVELS)) if (!obj(l) || !txt(l.name) || typeof l.emoji !== 'string') err.push(`Nivel ${k}: inválido`);

  for (const L of TEXT_LISTS)
    if (!Array.isArray(d[L]) || !d[L].length) err.push(`${L}: debe tener al menos una carta`);
    else d[L].forEach((t, i) => { if (!txt(t)) err.push(`${L} #${i + 1}: texto vacío`); });
  if (!Array.isArray(d.TRAGOS) || !d.TRAGOS.length) err.push('TRAGOS: debe tener al menos una carta');
  else d.TRAGOS.forEach((t, i) => { if (!(txt(t) || (obj(t) && txt(t.t) && typeof t.heavy === 'boolean'))) err.push(`TRAGOS #${i + 1}: inválida`); });
  if (!Array.isArray(d.TRIVIA) || !d.TRIVIA.length) err.push('TRIVIA: debe tener al menos una pregunta');
  else d.TRIVIA.forEach((q, i) => {
    if (!obj(q) || !txt(q.q) || !Array.isArray(q.o) || q.o.length < 2 || q.o.length > 6 || !q.o.every(txt) || !int(q.a) || q.a >= q.o.length)
      err.push(`TRIVIA #${i + 1}: pregunta, opciones o respuesta correcta inválida`);
  });

  if (sameKeys(d.TRAPS, TRAP_KEYS, 'Cartas trampa'))
    for (const [k, t] of Object.entries(d.TRAPS))
      if (!obj(t) || !txt(t.name) || typeof t.emoji !== 'string' || !int(t.cost) || !txt(t.desc) || !['player', 'cat', null].includes(t.target)) err.push(`Trampa ${k}: inválida`);
  if (sameKeys(d.POINTS, POINT_KEYS, 'Puntos') && !Object.values(d.POINTS).every((v) => int(v))) err.push('Puntos: deben ser enteros ≥ 0');
  if (typeof d.DEFAULT_PLAYLIST !== 'string') err.push('Playlist: inválida');

  const extra = Object.keys(d).filter((k) => !['CATEGORIES', 'WEIGHTS', 'DRINKS', 'PENALTY', 'LEVELS', 'TRAGOS', 'TRIVIA', 'TRAPS', 'POINTS', 'DEFAULT_PLAYLIST', ...TEXT_LISTS].includes(k));
  if (extra.length) err.push(`Claves desconocidas: ${extra.join(', ')}`);
  return err;
}

function guardarContenido(d) {
  fs.mkdirSync(RESPALDOS, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  if (fs.existsSync(CONTENIDO)) fs.copyFileSync(CONTENIDO, path.join(RESPALDOS, `contenido-${stamp}.json`));
  const viejos = fs.readdirSync(RESPALDOS).filter((f) => f.startsWith('contenido-')).sort();
  for (const f of viejos.slice(0, -30)) fs.unlinkSync(path.join(RESPALDOS, f)); // deja los últimos 30
  const tmp = CONTENIDO + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n');
  fs.renameSync(tmp, CONTENIDO);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (p === '/editor' || p === '/editor/') {
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
    return fs.createReadStream(path.join(PUBLIC, 'editor.html')).pipe(res);
  }

  if (p === '/api/contenido' && req.method === 'POST') {
    // Solo desde este PC o la red local: por el link público (túnel de Cloudflare) no se puede guardar.
    if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'])
      return json(res, 403, { errores: ['Por el link público no se puede editar. Abre el editor en el PC: http://localhost:' + PORT + '/editor'] });
    // Cabecera propia: impide que otra página web guarde aquí a escondidas.
    if (req.headers['x-patomar'] !== 'editor') return json(res, 403, { errores: ['Solicitud no permitida'] });
    const body = await readBody(req, 5e6);
    const errores = validarContenido(body);
    if (errores.length) return json(res, 400, { errores });
    try { guardarContenido(body); } catch (e) { return json(res, 500, { errores: ['No se pudo guardar: ' + e.message] }); }
    return json(res, 200, { ok: true });
  }

  if (p === '/api/create' && req.method === 'POST') {
    const body = await readBody(req);
    const want = String(body.code || '').toUpperCase();
    const existing = rooms.get(want);
    if (existing && existing.hostId === body.id) { existing.touched = Date.now(); return json(res, 200, { code: want }); } // el anfitrión vuelve a su sala
    const code = /^[A-Z]{4}$/.test(want) && !existing ? want : newCode();
    rooms.set(code, { hostId: body.id, clients: new Map(), lastState: null, touched: Date.now() });
    return json(res, 200, { code });
  }

  if (p === '/api/poll') {
    const code = (url.searchParams.get('room') || '').toUpperCase();
    const id = url.searchParams.get('id');
    const name = url.searchParams.get('name') || '';
    const ack = +url.searchParams.get('ack') || 0;
    const room = rooms.get(code);
    if (!room || !id) return json(res, 404, { error: 'sala no existe' });
    room.touched = Date.now();
    let c = room.clients.get(id);
    if (!c) { c = { name, queue: [], seq: 0, waiter: null, timer: null, last: 0, online: false }; room.clients.set(id, c); }
    if (ack > c.seq) c.seq = ack; // el cliente viene de otra sesión del servidor
    const fresh = ack === 0;      // página recién cargada: arranque limpio
    c.queue = fresh ? [] : c.queue.filter((e) => e.s > ack);
    c.last = Date.now();
    if (!c.online || fresh) {
      c.online = true;
      if (name) c.name = name;
      if (id === room.hostId) {
        for (const [gid, g] of room.clients) if (gid !== id && g.online) enqueue(c, { type: 'join', id: gid, name: g.name });
      } else {
        if (room.lastState) enqueue(c, { type: 'state', state: room.lastState });
        toHost(room, { type: 'join', id, name: c.name });
      }
    }
    if (c.waiter) { clearTimeout(c.timer); json(c.waiter, 200, { msgs: [], now: Date.now() }); }
    c.waiter = res;
    c.timer = setTimeout(() => { if (c.waiter === res) { c.waiter = null; c.last = Date.now(); json(res, 200, { msgs: [], now: Date.now() }); } }, POLL_HOLD);
    req.on('close', () => { if (c.waiter === res) { c.waiter = null; clearTimeout(c.timer); c.last = Date.now(); } });
    flush(c);
    return;
  }

  if (p === '/api/send' && req.method === 'POST') {
    const { room: code, id, msg } = await readBody(req);
    const room = rooms.get((code || '').toUpperCase());
    if (!room || !msg) return json(res, 404, { error: 'sala no existe' });
    room.touched = Date.now();
    if (id === room.hostId) {
      if (msg.type === 'state') {
        // los POST pueden llegar desordenados: nunca retroceder a un estado más viejo
        if (room.lastState && !(msg.state?.v > room.lastState.v)) return json(res, 200, { ok: true, stale: true });
        room.lastState = msg.state;
      }
      for (const [cid, c] of room.clients) if (cid !== id) enqueue(c, msg);
    } else {
      toHost(room, { ...msg, from: id });
    }
    return json(res, 200, { ok: true });
  }

  if (p === '/api/info') {
    const ips = [];
    for (const list of Object.values(os.networkInterfaces()))
      for (const n of list || []) if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
    return json(res, 200, { ips, port: PORT });
  }

  if (p === '/api/room') {
    const room = rooms.get((url.searchParams.get('code') || '').toUpperCase());
    return json(res, room ? 200 : 404, { exists: !!room });
  }

  // Archivos estáticos
  let file = path.normalize(path.join(PUBLIC, decodeURIComponent(p === '/' ? '/index.html' : p)));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      if (p.startsWith('/audio/')) { res.writeHead(404); return res.end(); }
      file = path.join(PUBLIC, 'index.html');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
});

// detectar desconectados + limpiar salas viejas
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    for (const [id, c] of room.clients) {
      if (c.online && !c.waiter && now - c.last > OFFLINE_AFTER) {
        c.online = false;
        if (id !== room.hostId) toHost(room, { type: 'leave', id });
      }
    }
    if (now - room.touched > 6 * 3600e3) rooms.delete(code);
  }
}, 3000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  🦆 PaTomar corriendo\n`);
  console.log(`  En este PC:        http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal)
      console.log(`  Desde el teléfono: http://${n.address}:${PORT}`);
  console.log('');
});
