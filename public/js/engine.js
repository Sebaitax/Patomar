// Motor del juego. Se ejecuta SOLO en el teléfono anfitrión (o en el único teléfono en modo local).
// Los demás teléfonos envían acciones y reciben el estado completo.
import {
  CATEGORIES, WEIGHTS, YONUNCA, TOMAN, RETOS, PROBABLE, CULTURA, HOT, TRIVIA, BOMBA, REGLAS,
  TRAPS, POINTS, DEFAULT_PLAYLIST, DRINKS, PENALTY, TRAGOS,
} from './cards.js';

const POOLS = { yonunca: YONUNCA, toman: TOMAN, reto: RETOS, probable: PROBABLE, cultura: CULTURA, hot: HOT, trivia: TRIVIA, bomba: BOMBA, regla: REGLAS, tragos: TRAGOS };
const SONGS_PER_ROUND = 3;
const SONG_SECONDS = 35;
const TRIVIA_SECONDS = 20;
const DEFEND_SECONDS = 15;

const rnd = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rnd(arr.length)];
export const uid = () => Math.random().toString(36).slice(2, 10);

export function defaultSettings() {
  const cats = {};
  for (const k of Object.keys(CATEGORIES)) cats[k] = true;
  return { cats, target: 15, playlist: DEFAULT_PLAYLIST, level: 'normal' };
}

export class Game {
  /** hooks: { change(state), music: {playRandom, pause, resume, stop}, songIntro(): Promise } */
  constructor(mode, hooks, saved) {
    this.hooks = hooks;
    this.timers = {};
    this.secret = {};
    this.used = {};
    this.state = saved || {
      v: 0, n: 0, mode, room: null, hostId: null, phase: 'lobby',
      players: [], settings: defaultSettings(), turn: 0,
      extra: {}, skip: {}, nextCat: null, card: null, rule: null, toast: null, winner: null, attack: null,
    };
    this.state.attack = null; // un ataque pendiente no sobrevive una recarga
    if (saved && saved.card && ['cancion', 'bomba', 'trivia'].includes(saved.card.cat)) {
      // un minijuego con timer no sobrevive una recarga
      this.state.card = null;
    }
  }

  // ---------------------------------------------------------------- utilidades
  get s() { return this.state; }
  player(id) { return this.s.players.find((p) => p.id === id); }
  get current() { return this.s.players[this.s.turn % Math.max(1, this.s.players.length)]; }
  active() { return this.s.mode === 'local' ? this.s.players : this.s.players.filter((p) => p.online); }
  // Solo el dueño del turno/carta puede actuar. El anfitrión lo reemplaza SOLO si ese teléfono está desconectado.
  can(from, who) {
    if (this.s.mode === 'local' || from === who) return true;
    return from === this.s.hostId && !this.player(who)?.online;
  }
  name(id) { return this.player(id)?.name || '?'; }
  toast(text, emoji = '🃏') { this.s.toast = { n: ++this.s.n, text, emoji }; }
  addPts(id, d) { const p = this.player(id); if (p) p.pts = Math.max(0, p.pts + d); }
  commit() { this.s.v++; this.hooks.change(this.s); }
  clearTimers() { for (const t of Object.values(this.timers)) clearTimeout(t); this.timers = {}; }
  fill(text) {
    const cur = this.current;
    const others = this.s.players.filter((p) => p !== cur);
    return text.replaceAll('{J}', cur?.name || '').replaceAll('{OTRO}', (others.length ? pick(others) : cur)?.name || '')
      .replace(/\{T\}/g, () => this.drink('tragos'));
  }
  /** Cantidad a tomar según la situación y el nivel elegido. */
  drink(ctx) {
    let [lo, hi] = PENALTY[ctx] || PENALTY.toman;
    const lvl = this.s.settings.level || 'normal';
    if (lvl === 'suave') { lo = Math.max(0, lo - 1); hi = Math.min(2, Math.max(0, hi - 1)); }
    if (lvl === 'pesado') { lo = Math.min(DRINKS.length - 1, lo + 1); hi = Math.min(DRINKS.length - 1, hi + 1); }
    if (lo > hi) lo = hi;
    return DRINKS[lo + rnd(hi - lo + 1)];
  }
  fromPool(cat) {
    const pool = POOLS[cat];
    let used = this.used[cat] || (this.used[cat] = []);
    if (used.length >= pool.length) used = this.used[cat] = [];
    let i; do { i = rnd(pool.length); } while (used.includes(i));
    used.push(i);
    return pool[i];
  }

  // ---------------------------------------------------------------- acciones
  act(a, from = 'local') {
    const s = this.s;
    const fn = this['a_' + a.type];
    if (!fn) return;
    if (fn.call(this, a, from, s) === false) return;
    this.commit();
  }

  a_join({ id, name }, from, s) {
    if (from !== s.hostId && from !== 'local' && from !== id) return false;
    const p = this.player(id);
    if (p) { p.online = true; if (name) p.name = name; }
    else s.players.push({ id, name: (name || 'Jugador').slice(0, 16), pts: 0, traps: [], online: true });
  }
  a_leave({ id }, from, s) {
    const p = this.player(id); if (!p) return false;
    p.online = false;
    if (s.attack?.target === id) this.a_defend({ use: null }, '__timer', s); // el atacado se fue: recibe la trampa
    // si se esperaba solo a ese jugador, no dejar la carta pegada
    const c = s.card;
    if (!c) return;
    const act = this.active();
    if (c.cat === 'trivia' && c.stage === 'ask' && act.length && act.every((q) => c.answers[q.id])) this.revealTrivia();
    if (c.cat === 'probable' && c.stage === 'vote' && act.length && act.every((q) => c.votes[q.id])) this.revealVotes();
    if (c.cat === 'cancion' && c.stage === 'buzz' && act.some((q) => q.id !== c.buzzer) && act.filter((q) => q.id !== c.buzzer).every((q) => q.id in c.verdicts)) this.resolveBuzz();
  }
  a_addPlayer({ name }, from, s) {
    name = (name || '').trim().slice(0, 16);
    if (!name) return false;
    s.players.push({ id: uid(), name, pts: 0, traps: [], online: true });
  }
  a_removePlayer({ id }, from, s) {
    if (from !== 'local' && from !== s.hostId) return false;
    if (id === s.hostId) return false;
    const i = s.players.findIndex((p) => p.id === id);
    if (i < 0) return false;
    s.players.splice(i, 1);
    if (i < s.turn) s.turn--; // que el turno no salte al siguiente
    if (s.turn >= s.players.length) s.turn = 0;
  }
  a_settings({ settings }, from, s) {
    if (from !== 'local' && from !== s.hostId) return false;
    s.settings = { ...s.settings, ...settings };
  }
  a_start(a, from, s) {
    if (from !== 'local' && from !== s.hostId) return false;
    if (s.players.length < 2) return false;
    Object.assign(s, { phase: 'playing', turn: rnd(s.players.length), card: null, winner: null, extra: {}, skip: {}, nextCat: null, rule: null, attack: null });
    for (const p of s.players) { p.pts = 0; p.traps = []; }
    this.toast('¡Que empiece el carrete!', '🦆');
  }
  a_restart(a, from, s) {
    if (from !== 'local' && from !== s.hostId) return false;
    this.clearTimers(); this.hooks.music.stop();
    s.phase = 'lobby'; s.card = null; s.winner = null; s.attack = null; clearTimeout(this.attackTimer);
  }

  // ---- sacar carta
  a_draw(a, from, s) {
    if (s.phase !== 'playing' || s.card) return false;
    const cur = this.current;
    if (!this.can(from, cur.id)) return false;
    let cat = s.nextCat;
    s.nextCat = null;
    if (!cat || !s.settings.cats[cat]) {
      const enabled = Object.keys(WEIGHTS).filter((k) => s.settings.cats[k]);
      if (!enabled.length) enabled.push('yonunca');
      const total = enabled.reduce((t, k) => t + WEIGHTS[k], 0);
      let r = Math.random() * total;
      cat = enabled.find((k) => (r -= WEIGHTS[k]) < 0) || enabled[0];
    }
    const card = { n: ++s.n, cat, by: cur.id, stage: 'show' };
    s.card = card;
    card.drink = this.drink(cat);
    if (cat === 'cancion') card.drinkAll = this.drink('cancionNadie');
    if (this['draw_' + cat]) this['draw_' + cat](card, s);
    else card.text = this.fill(this.fromPool(cat));
  }

  draw_trivia(card) {
    const t = this.fromPool('trivia');
    card.q = t.q; card.o = t.o; card.stage = 'ask'; card.answers = {};
    this.secret.answer = t.a;
    if (this.s.mode === 'online') this.timers.trivia = setTimeout(() => this.act({ type: 'reveal' }, this.s.hostId), TRIVIA_SECONDS * 1000);
    card.deadline = Date.now() + TRIVIA_SECONDS * 1000;
  }
  draw_probable(card) {
    card.text = this.fromPool('probable');
    card.votes = {};
    card.stage = this.s.mode === 'online' ? 'vote' : 'show';
  }
  draw_bomba(card) {
    card.topic = this.fromPool('bomba');
    card.stage = 'ready';
  }
  draw_regla(card, s) {
    card.text = this.fill(this.fromPool('regla'));
    s.rule = `${card.text} (${card.drink})`;
  }
  draw_tragos(card, s) {
    let item;
    for (let i = 0; i < 12; i++) {
      item = this.fromPool('tragos');
      if (!(s.settings.level === 'suave' && item.heavy)) break;
    }
    card.text = this.fill(item.t || item);
  }
  draw_comodin(card) {
    if (Math.random() < 0.7) {
      const key = pick(Object.keys(TRAPS));
      card.trap = key;
      this.player(card.by).traps.push(key);
      card.text = `${this.name(card.by)} se gana la carta trampa ${TRAPS[key].emoji} ${TRAPS[key].name}`;
    } else {
      this.addPts(card.by, POINTS.comodinPts);
      card.text = `${this.name(card.by)} se gana +${POINTS.comodinPts} puntos`;
    }
  }
  draw_reto(card) { card.text = this.fill(this.fromPool('reto')); card.stage = 'ask'; }
  draw_hot(card) { card.text = this.fill(this.fromPool('hot')); card.stage = 'ask'; }
  draw_cancion(card) {
    card.round = 1; card.stage = 'intro'; card.excluded = []; card.verdicts = {};
    // primero la presentación (narración + redoble) y recién después la música, para que no choquen
    Promise.resolve(this.hooks.songIntro?.()).catch(() => {}).then(() => {
      if (this.s.card !== card || card.stage !== 'intro') return;
      this.playSong(card);
      this.commit();
    });
  }

  // ---- terminar carta y pasar turno
  a_next(a, from, s) {
    if (!s.card) return false;
    if (!this.can(from, s.card.by)) return false;
    this.endCard();
  }
  endCard() {
    const s = this.s;
    this.clearTimers();
    if (s.card?.cat === 'cancion') this.hooks.music.stop();
    const who = s.card?.by;
    s.card = null;
    const win = [...s.players].sort((a, b) => b.pts - a.pts)[0];
    if (win && win.pts >= s.settings.target) { s.phase = 'end'; s.winner = win.id; return; }
    if (who && s.extra[who] > 0) {
      s.extra[who]--;
      this.toast(`¡${this.name(who)} saca otra carta!`, '✌️');
      return;
    }
    this.advanceTurn();
  }
  advanceTurn() {
    const s = this.s;
    for (let guard = 0; guard < s.players.length * 2; guard++) {
      s.turn = (s.turn + 1) % s.players.length;
      const p = this.current;
      if (s.mode === 'online' && !p.online) continue;
      if (s.skip[p.id]) { delete s.skip[p.id]; this.toast(`${p.name} pierde su turno ⛔`, '⛔'); continue; }
      return;
    }
  }

  // ---- reto / hot
  a_resolve({ ok }, from, s) {
    const c = s.card;
    if (!c || !['reto', 'hot'].includes(c.cat) || c.stage !== 'ask') return false;
    if (!this.can(from, c.by)) return false;
    c.stage = 'done';
    c.ok = !!ok;
    if (ok) this.addPts(c.by, c.cat === 'reto' ? POINTS.reto : POINTS.hot);
  }

  // ---- trivia
  a_answer({ i }, from, s) {
    const c = s.card;
    if (!c || c.cat !== 'trivia' || c.stage !== 'ask') return false;
    if (s.mode === 'local') {
      c.answers = { [c.by]: { i, t: 0 } };
      return this.revealTrivia();
    }
    if (!this.player(from) || c.answers[from]) return false;
    c.answers[from] = { i, t: Date.now() };
    if (this.active().every((p) => c.answers[p.id])) this.revealTrivia();
  }
  revealTrivia() {
    const c = this.s.card;
    clearTimeout(this.timers.trivia);
    c.stage = 'reveal';
    c.a = this.secret.answer;
    const right = Object.entries(c.answers).filter(([, v]) => v.i === c.a).sort((x, y) => x[1].t - y[1].t).map(([id]) => id);
    c.right = right;
    c.wrong = this.active().map((p) => p.id).filter((id) => !right.includes(id));
    if (this.s.mode === 'local') c.wrong = right.length ? [] : [c.by];
    right.forEach((id, k) => this.addPts(id, this.s.mode === 'local' ? POINTS.triviaLocal : k === 0 ? POINTS.triviaFirst : POINTS.triviaOk));
  }

  // ---- más probable (votación online)
  a_vote({ target }, from, s) {
    const c = s.card;
    if (!c || c.cat !== 'probable' || c.stage !== 'vote' || !this.player(target)) return false;
    c.votes[from] = target;
    if (this.active().every((p) => c.votes[p.id])) this.revealVotes();
  }
  revealVotes() {
    const c = this.s.card;
    const count = {};
    for (const t of Object.values(c.votes)) count[t] = (count[t] || 0) + 1;
    const max = Math.max(0, ...Object.values(count));
    c.count = count;
    c.losers = Object.keys(count).filter((id) => count[id] === max);
    c.voters = Object.keys(c.votes).length;
    c.stage = 'reveal';
  }
  a_reveal(a, from, s) {
    if (from !== 'local' && from !== s.hostId) return false;
    const c = s.card;
    if (!c) return false;
    if (c.cat === 'trivia' && c.stage === 'ask') return this.revealTrivia();
    if (c.cat === 'probable' && c.stage === 'vote') return this.revealVotes();
    if (c.cat === 'cancion' && c.stage === 'buzz') return this.resolveBuzz();
    return false;
  }

  // ---- bomba
  a_bombStart(a, from, s) {
    const c = s.card;
    if (!c || c.cat !== 'bomba' || c.stage !== 'ready' || !this.can(from, c.by)) return false;
    c.stage = 'live'; c.holder = c.by; c.passes = 0; c.start = Date.now();
    const ms = 12000 + rnd(28000);
    this.timers.bomb = setTimeout(() => this.act({ type: 'boom' }, '__timer'), ms);
  }
  a_bombPass(a, from, s) {
    const c = s.card;
    if (!c || c.cat !== 'bomba' || c.stage !== 'live' || !this.can(from, c.holder)) return false;
    const list = this.active();
    const i = list.findIndex((p) => p.id === c.holder);
    c.holder = list[(i + 1) % list.length].id;
    c.passes++;
  }
  a_boom(a, from, s) {
    const c = s.card;
    if (from !== '__timer' || !c || c.cat !== 'bomba' || c.stage !== 'live') return false;
    c.stage = 'boom';
    for (const p of this.active()) if (p.id !== c.holder) this.addPts(p.id, POINTS.bombaSurvive);
  }

  // ---- canción
  playSong(card) {
    card.stage = 'loading'; card.buzzer = null; card.title = null; card.verdicts = {}; card.excluded = []; card.winner = null; card.msg = null;
    this.hooks.music.playRandom(this.s.settings.playlist).then((title) => {
      if (this.s.card !== card) return;
      this.secret.title = title;
      card.stage = 'playing';
      card.deadline = Date.now() + SONG_SECONDS * 1000;
      this.timers.song = setTimeout(() => this.act({ type: 'songTimeout' }, '__timer'), SONG_SECONDS * 1000);
      this.commit();
    }).catch((err) => {
      if (this.s.card !== card) return;
      card.stage = 'blocked';
      card.msg = String(err?.message || err || '');
      this.commit();
    });
  }
  a_songPlay(a, from, s) {
    const c = s.card;
    if (!c || c.cat !== 'cancion' || from !== (s.mode === 'local' ? 'local' : s.hostId)) return false;
    this.playSong(c);
  }
  a_songBuzz(a, from, s) {
    const c = s.card;
    if (!c || c.cat !== 'cancion' || c.stage !== 'playing' || s.mode === 'local') return false;
    if (!this.player(from) || c.excluded.includes(from)) return false;
    clearTimeout(this.timers.song);
    c.remaining = Math.max(5000, c.deadline - Date.now());
    this.hooks.music.pause();
    c.stage = 'buzz'; c.buzzer = from; c.verdicts = {};
    c.title = this.secret.title;
  }
  a_songVerdict({ ok }, from, s) {
    const c = s.card;
    if (!c || c.cat !== 'cancion' || c.stage !== 'buzz' || from === c.buzzer || !this.player(from)) return false;
    c.verdicts[from] = !!ok;
    const judges = this.active().filter((p) => p.id !== c.buzzer);
    if (judges.every((p) => p.id in c.verdicts)) this.resolveBuzz();
  }
  resolveBuzz() {
    const c = this.s.card;
    const v = Object.values(c.verdicts);
    const yes = v.filter(Boolean).length;
    if (yes > v.length - yes) {
      c.stage = 'reveal'; c.winner = c.buzzer;
      this.addPts(c.buzzer, POINTS.cancion);
      this.hooks.music.resume();
    } else {
      c.excluded.push(c.buzzer);
      c.msg = `${this.name(c.buzzer)} no se la sabía. ¡Toma ${c.drink}! 🍺`;
      c.buzzer = null; c.title = null;
      const left = this.active().filter((p) => !c.excluded.includes(p.id));
      if (!left.length) { c.stage = 'reveal'; c.title = this.secret.title; c.nobody = true; return; }
      c.stage = 'playing';
      c.deadline = Date.now() + c.remaining;
      this.hooks.music.resume();
      this.timers.song = setTimeout(() => this.act({ type: 'songTimeout' }, '__timer'), c.remaining);
    }
  }
  a_songTimeout(a, from, s) {
    const c = s.card;
    if (from !== '__timer' || !c || c.cat !== 'cancion' || c.stage !== 'playing') return false;
    c.stage = 'reveal'; c.title = this.secret.title; c.nobody = true;
  }
  // modo local: alguien marca quién la adivinó
  a_songLocal({ id }, from, s) {
    const c = s.card;
    if (!c || c.cat !== 'cancion' || !['playing', 'loading', 'blocked'].includes(c.stage)) return false;
    if (s.mode === 'online' && (id || from !== s.hostId)) return false; // online: solo el anfitrión puede saltar
    clearTimeout(this.timers.song);
    c.stage = 'reveal'; c.title = this.secret.title;
    if (id) { c.winner = id; this.addPts(id, POINTS.cancion); } else c.nobody = true;
  }
  a_songNext(a, from, s) {
    const c = s.card;
    if (!c || c.cat !== 'cancion' || c.stage !== 'reveal' || !this.can(from, c.by)) return false;
    clearTimeout(this.timers.song);
    if (c.round >= SONGS_PER_ROUND) return this.endCard();
    c.round++; c.nobody = false;
    this.playSong(c);
  }

  // ---- cartas trampa
  a_buy({ trap, who }, from, s) {
    who = s.mode === 'local' ? who : from;
    const p = this.player(who);
    const t = TRAPS[trap];
    if (!p || !t || p.pts < t.cost || s.phase !== 'playing') return false;
    p.pts -= t.cost;
    p.traps.push(trap);
  }
  // Las trampas de ataque se usan SOLO en tu turno. Las de defensa (Escudo, Espejo) no se usan
  // solas: cuando te atacan, el juego te pregunta si quieres defenderte.
  a_useTrap({ trap, who, target }, from, s) {
    who = s.mode === 'local' ? who : from;
    const p = this.player(who);
    const t = TRAPS[trap];
    const k = p?.traps.indexOf(trap);
    if (!p || !t || k < 0 || s.phase !== 'playing' || t.defense || s.attack) return false;
    if (this.current?.id !== who) return false;
    if (t.target === 'player' && (!this.player(target) || target === who)) return false;
    if (trap === 'paso' && (!s.card || s.card.by !== who)) return false;
    if (trap === 'elijo' && !CATEGORIES[target]) return false;
    p.traps.splice(k, 1);
    if (t.target === 'player') return this.attack(trap, who, target);
    if (trap === 'paso') { this.toast(`${p.name} usó ⏭️ Paso y descartó la carta`); this.endCard(); }
    if (trap === 'elijo') { s.nextCat = target; this.toast(`${p.name} usó 🎯 Elijo yo: la próxima carta es ${CATEGORIES[target].emoji} ${CATEGORIES[target].name}`); }
  }

  /** ¿Puede defenderse? (tiene Escudo/Espejo o puntos para comprar uno) */
  canDefend(id) {
    const q = this.player(id);
    if (!q || (this.s.mode === 'online' && !q.online)) return false;
    return ['escudo', 'espejo'].some((k) => q.traps.includes(k) || q.pts >= TRAPS[k].cost);
  }
  attack(trap, by, target, pre = '') {
    const s = this.s;
    if (!this.canDefend(target)) { s.attack = null; return this.applyTrap(trap, by, target, pre); }
    s.attack = { n: ++s.n, trap, by, target, mirror: !!pre, deadline: Date.now() + DEFEND_SECONDS * 1000 };
    clearTimeout(this.attackTimer);
    this.attackTimer = setTimeout(() => this.act({ type: 'defend', use: null }, '__timer'), DEFEND_SECONDS * 1000);
  }
  a_defend({ use }, from, s) {
    const at = s.attack;
    if (!at) return false;
    const ok = from === '__timer' || s.mode === 'local' || from === at.target || (from === s.hostId && !this.player(at.target)?.online);
    if (!ok || (use && !['escudo', 'espejo'].includes(use))) return false;
    const q = this.player(at.target);
    if (use && q) {
      const k = q.traps.indexOf(use);
      if (k >= 0) q.traps.splice(k, 1);
      else if (q.pts >= TRAPS[use].cost) q.pts -= TRAPS[use].cost;
      else return false;
    }
    clearTimeout(this.attackTimer);
    s.attack = null;
    const t = TRAPS[at.trap];
    if (!use) return this.applyTrap(at.trap, at.by, at.target);
    if (use === 'escudo') { this.toast(`${this.name(at.target)} bloqueó ${t.emoji} ${t.name} con 🛡️ Escudo`, '🛡️'); return; }
    // espejo: se la devuelve al que la tiró, que también puede defenderse
    this.toast(`${this.name(at.target)} devolvió ${t.emoji} ${t.name} con 🪞 Espejo`, '🪞');
    this.attack(at.trap, at.target, at.by, '🪞 ¡Rebotó! ');
  }
  applyTrap(trap, by, target, pre = '') {
    const s = this.s, pn = pre + this.name(by), tn = this.name(target);
    switch (trap) {
      case 'doble': s.extra[target] = (s.extra[target] || 0) + 1; this.toast(`${pn} usó ✌️ Doble carta: ${tn} saca 2 cartas en su turno`); break;
      case 'salto': s.skip[target] = true; this.toast(`${pn} usó ⛔ Pierde turno: ${tn} se salta su próximo turno`); break;
      case 'robo': { const p = this.player(by), q = this.player(target); const n = Math.min(3, q?.pts || 0); if (q) q.pts -= n; if (p) p.pts += n; this.toast(`${pn} le robó ${n} puntos a ${tn} 🦹`); break; }
      case 'trago': this.toast(`${pn} usó 🍺 ¡Toma tú! ${tn} toma 3 tragos`); break;
      case 'seco': this.toast(`${pn} usó 🥃 Al seco: ${tn} se toma el vaso al seco`); break;
    }
  }
}
