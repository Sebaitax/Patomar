// PaTomar en Cloudflare: Worker (sirve /public y la API) + un Durable Object por sala.
// Es el mismo "relay" de server.js: el teléfono anfitrión ejecuta el juego y aquí solo
// se reenvían mensajes entre teléfonos con long-polling.
// Publicar: npm run nube
import { DurableObject } from 'cloudflare:workers';

const POLL_HOLD = 25000;     // cuánto espera un /api/poll sin novedades
const OFFLINE_AFTER = 12000; // sin preguntar por este tiempo = desconectado
const ROOM_TTL = 6 * 3600e3; // salas viejas se olvidan
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const randomCode = () => Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
const validCode = (c) => /^[A-Z]{4}$/.test(c);

const EDITOR_PAGE = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PaTomar · Editor</title><style>body{font-family:system-ui,sans-serif;background:#184568;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:20px}
a{color:#fcc72c}</style></head><body><div><h1>🦆 El editor funciona solo en tu PC</h1>
<p>Ábrelo con <code>npm start</code> en <b>http://localhost:3000/editor</b>, guarda los cambios<br>y vuelve a publicar con <code>npm run nube</code>.</p><p><a href="/">← Volver al juego</a></p></div></body></html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    const room = (code) => env.ROOMS.get(env.ROOMS.idFromName(code));

    if (p === '/editor' || p === '/editor/' || p === '/editor.html')
      return new Response(EDITOR_PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

    if (p === '/api/contenido')
      return json(403, { errores: ['En la versión online no se puede editar. Edita en tu PC (npm start → /editor) y vuelve a publicar con npm run nube.'] });

    if (p === '/api/info') return json(200, { ips: [], port: null });

    if (p === '/api/create' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const id = String(body.id || '');
      if (!id) return json(400, { error: 'falta id' });
      const want = String(body.code || '').toUpperCase();
      // el anfitrión vuelve a su sala (o la recrea con el mismo código si quedó libre)
      if (validCode(want) && (await room(want).create(id))) return json(200, { code: want });
      for (let i = 0; i < 20; i++) {
        const code = randomCode();
        if (await room(code).create(id)) return json(200, { code });
      }
      return json(503, { error: 'No se pudo crear la sala, intenta de nuevo' });
    }

    if (p === '/api/poll') {
      const code = (url.searchParams.get('room') || '').toUpperCase();
      const id = url.searchParams.get('id');
      if (!validCode(code) || !id) return json(404, { error: 'sala no existe' });
      const r = await room(code).poll(id, url.searchParams.get('name') || '', +url.searchParams.get('ack') || 0);
      return json(r.status, r.body);
    }

    if (p === '/api/send' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const code = String(body.room || '').toUpperCase();
      if (!validCode(code) || !body.msg) return json(404, { error: 'sala no existe' });
      const r = await room(code).send(String(body.id || ''), body.msg);
      return json(r.status, r.body);
    }

    if (p === '/api/room') {
      const code = (url.searchParams.get('code') || '').toUpperCase();
      const exists = validCode(code) && (await room(code).exists());
      return json(exists ? 200 : 404, { exists });
    }

    if (p.startsWith('/api/')) return json(404, { error: 'no existe' });
    return env.ASSETS.fetch(request);
  },
};

/** Una sala. Guarda en disco solo lo necesario para sobrevivir si Cloudflare la reinicia
 *  (anfitrión y último estado); los teléfonos conectados viven en memoria y se re-registran solos. */
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.clients = new Map(); // id -> { name, queue: [{s, m}], seq, waiter: {resolve, timer} | null, last, online }
    this.hostId = null;
    this.lastState = null;
    this.touched = 0;
    this.saveTimer = null;
    ctx.blockConcurrencyWhile(async () => {
      const s = await ctx.storage.get(['hostId', 'lastState', 'touched']);
      this.hostId = s.get('hostId') ?? null;
      this.lastState = s.get('lastState') ?? null;
      this.touched = s.get('touched') ?? 0;
    });
    this.sweeper = setInterval(() => this.sweep(), 3000);
  }

  alive() { return !!this.hostId && Date.now() - this.touched < ROOM_TTL; }

  touch() {
    this.touched = Date.now();
    // guardar como mucho cada 2 s (los estados llegan seguido durante el juego)
    if (!this.saveTimer) this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.ctx.storage.put({ hostId: this.hostId, lastState: this.lastState, touched: this.touched });
    }, 2000);
  }

  async create(id) {
    if (this.alive() && this.hostId !== id) return false; // código ocupado por otro anfitrión
    if (!this.alive() || this.hostId !== id) { this.clients.clear(); this.lastState = null; }
    this.hostId = id;
    this.touched = Date.now();
    await this.ctx.storage.put({ hostId: id, lastState: this.lastState, touched: this.touched });
    return true;
  }

  async exists() { return this.alive(); }

  enqueue(c, msg) {
    if (!c) return;
    if (msg.type === 'state') c.queue = c.queue.filter((e) => e.m.type !== 'state'); // solo importa el último estado
    c.queue.push({ s: ++c.seq, m: msg });
    if (c.queue.length > 300) c.queue.splice(0, c.queue.length - 300);
    this.flush(c);
  }

  flush(c) {
    if (!c.waiter || !c.queue.length) return;
    const w = c.waiter;
    c.waiter = null;
    clearTimeout(w.timer);
    w.resolve({ status: 200, body: { msgs: c.queue, now: Date.now() } });
  }

  toHost(msg) { this.enqueue(this.clients.get(this.hostId), msg); }

  async poll(id, name, ack) {
    if (!this.alive()) return { status: 404, body: { error: 'sala no existe' } };
    this.touch();
    let c = this.clients.get(id);
    if (!c) { c = { name, queue: [], seq: 0, waiter: null, last: 0, online: false }; this.clients.set(id, c); }
    if (ack > c.seq) c.seq = ack; // el cliente viene de otra sesión de la sala
    const fresh = ack === 0;      // página recién cargada: arranque limpio
    c.queue = fresh ? [] : c.queue.filter((e) => e.s > ack);
    c.last = Date.now();
    if (!c.online || fresh) {
      c.online = true;
      if (name) c.name = name;
      if (id === this.hostId) {
        for (const [gid, g] of this.clients) if (gid !== id && g.online) this.enqueue(c, { type: 'join', id: gid, name: g.name });
      } else {
        if (this.lastState) this.enqueue(c, { type: 'state', state: this.lastState });
        this.toHost({ type: 'join', id, name: c.name });
      }
    }
    if (c.waiter) { // un poll anterior quedó colgado: cerrarlo vacío
      clearTimeout(c.waiter.timer);
      c.waiter.resolve({ status: 200, body: { msgs: [], now: Date.now() } });
      c.waiter = null;
    }
    return new Promise((resolve) => {
      const w = { resolve, timer: null };
      w.timer = setTimeout(() => {
        if (c.waiter === w) { c.waiter = null; c.last = Date.now(); resolve({ status: 200, body: { msgs: [], now: Date.now() } }); }
      }, POLL_HOLD);
      c.waiter = w;
      this.flush(c);
    });
  }

  async send(id, msg) {
    if (!this.alive()) return { status: 404, body: { error: 'sala no existe' } };
    this.touch();
    if (id === this.hostId) {
      if (msg.type === 'state') {
        // los POST pueden llegar desordenados: nunca retroceder a un estado más viejo
        if (this.lastState && !(msg.state?.v > this.lastState.v)) return { status: 200, body: { ok: true, stale: true } };
        this.lastState = msg.state;
      }
      for (const [cid, c] of this.clients) if (cid !== id) this.enqueue(c, msg);
    } else {
      this.toHost({ ...msg, from: id });
    }
    return { status: 200, body: { ok: true } };
  }

  sweep() {
    const now = Date.now();
    for (const [id, c] of this.clients) {
      if (c.online && !c.waiter && now - c.last > OFFLINE_AFTER) {
        c.online = false;
        if (id !== this.hostId) this.toHost({ type: 'leave', id });
      }
    }
  }
}
