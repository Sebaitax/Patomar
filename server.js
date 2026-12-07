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

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > 1e6) req.destroy(); });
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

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
