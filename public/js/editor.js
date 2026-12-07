// Editor de contenido de PaTomar: lee y guarda /data/contenido.json (vía POST /api/contenido).

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------
//  Secciones
// ---------------------------------------------------------------------
const LISTS = [
  { key: 'YONUNCA', cat: 'yonunca', help: 'Se lee en voz alta: los que sí lo han hecho, toman.' },
  { key: 'TOMAN', cat: 'toman', help: 'Toman los que cumplen la condición.' },
  { key: 'RETOS', cat: 'reto', help: 'Si no cumple el reto, toma. Si lo cumple, gana puntos.' },
  { key: 'PROBABLE', cat: 'probable', help: 'Todos votan a quién le calza más; el más votado toma.' },
  { key: 'CULTURA', cat: 'cultura', help: 'Solo el tema. Cada uno dice algo por turno; el que se queda en blanco, toma.' },
  { key: 'HOT', cat: 'hot', help: 'Pregunta picante: si no responde, toma.' },
  { key: 'TRIVIA', cat: 'trivia', type: 'trivia', help: 'Marca con el círculo la respuesta correcta (queda en verde). Entre 2 y 6 opciones.' },
  { key: 'BOMBA', cat: 'bomba', noVars: true, help: 'El tema para ir diciendo cosas mientras se pasan la bomba. Al que le explota, toma.' },
  { key: 'REGLAS', cat: 'regla', help: 'La regla queda activa hasta que salga otra. El que la rompe, toma.' },
  { key: 'TRAGOS', cat: 'tragos', type: 'tragos', help: 'Cartas "¡A tomar!". Marca 🔥 <b>Pesada</b> las que no deben salir en nivel Suave.' },
];
const SETTINGS = [
  { key: 'categorias', name: 'Categorías y frecuencia', emoji: '🎴', paths: ['CATEGORIES', 'WEIGHTS', 'PENALTY'] },
  { key: 'castigos', name: 'Tragos y niveles', emoji: '🍺', paths: ['DRINKS', 'LEVELS'] },
  { key: 'trampas', name: 'Cartas trampa', emoji: '🃏', paths: ['TRAPS'] },
  { key: 'puntos', name: 'Puntos', emoji: '⭐', paths: ['POINTS'] },
  { key: 'musica', name: 'Música', emoji: '🎵', paths: ['DEFAULT_PLAYLIST'] },
];
const PENALTY_LABEL = {
  yonunca: 'Los que sí lo han hecho', toman: 'Los que cumplen', reto: 'No cumplir el reto', hot: 'No responder',
  trivia: 'Equivocarse', probable: 'El más votado', cultura: 'El que pierde', regla: 'Romper la regla',
  bomba: 'Al que le explota', cancion: 'Fallar la canción', tragos: 'Valor de {T}', cancionNadie: 'Nadie saca la canción (todos)',
};
const POINT_LABEL = {
  reto: 'Cumplir un reto', hot: 'Responder una pregunta hot', triviaLocal: 'Acertar trivia (un solo teléfono)',
  triviaFirst: 'Primero en acertar trivia (sala)', triviaOk: 'Acertar trivia, no primero (sala)',
  cancion: 'Adivinar la canción', bombaSurvive: 'Sobrevivir a la bomba', comodinPts: 'Comodín de puntos',
};
const TRAP_KIND = { player: 'Ataque a un jugador', cat: 'Elige categoría', null: 'Sin objetivo' };

// ---------------------------------------------------------------------
//  Estado
// ---------------------------------------------------------------------
let saved = null;   // último contenido guardado (texto JSON)
let data = null;    // copia de trabajo
let section = 'YONUNCA';
let query = '';
let lastField = null; // último textarea enfocado (para insertar {J}, {OTRO}, {T})
let errors = [];

const clone = (o) => JSON.parse(JSON.stringify(o));
const isDirty = () => saved !== null && JSON.stringify(data) !== JSON.stringify(JSON.parse(saved));
const sectionDirty = (paths) => { const o = JSON.parse(saved); return paths.some((p) => JSON.stringify(data[p]) !== JSON.stringify(o[p])); };
const textOf = (item) => (typeof item === 'string' ? item : item.t);

async function load() {
  const r = await fetch('/data/contenido.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('No se pudo cargar el contenido');
  saved = await r.text();
  data = JSON.parse(saved);
}

// ---------------------------------------------------------------------
//  Render
// ---------------------------------------------------------------------
function renderNav() {
  const o = JSON.parse(saved);
  const btn = (key, emoji, name, color, count, dirty) =>
    `<button data-nav="${key}" class="${section === key ? 'on' : ''}">
      ${color ? `<span class="dot" style="background:${esc(color)}"></span>` : ''}<span>${emoji} ${esc(name)}</span>
      <span class="count">${count ?? ''}</span>${dirty ? '<span class="mod" title="Cambios sin guardar">•</span>' : ''}</button>`;
  $('#nav').innerHTML = '<h4>Cartas</h4>' +
    LISTS.map((l) => { const c = data.CATEGORIES[l.cat]; return btn(l.key, c.emoji, c.name, c.color, data[l.key].length, JSON.stringify(data[l.key]) !== JSON.stringify(o[l.key])); }).join('') +
    '<h4>Ajustes</h4>' + SETTINGS.map((s) => btn(s.key, s.emoji, s.name, null, null, sectionDirty(s.paths))).join('');
}

function renderStatus() {
  const st = $('#status');
  const dirty = isDirty();
  const total = LISTS.reduce((t, l) => t + data[l.key].length, 0);
  st.className = 'status' + (dirty ? ' dirty' : '');
  st.textContent = dirty ? '● Cambios sin guardar' : `✓ Todo guardado · ${total} cartas`;
  $('#btnGuardar').disabled = !dirty;
  $('#btnDescartar').disabled = !dirty;
}

function changed() { renderStatus(); renderNav(); }

function render() {
  renderNav();
  renderStatus();
  const list = LISTS.find((l) => l.key === section);
  const main = $('#main');
  const errHtml = errors.length ? `<div class="errors"><b>No se pudo guardar:</b><ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';
  if (list) main.innerHTML = errHtml + viewList(list);
  else main.innerHTML = errHtml + ({ categorias: viewCategorias, castigos: viewCastigos, trampas: viewTrampas, puntos: viewPuntos, musica: viewMusica })[section]();
  main.querySelectorAll('textarea').forEach(autosize);
}

function viewList(l) {
  const c = data.CATEGORIES[l.cat];
  const items = data[l.key];
  const q = norm(query);
  const counts = {};
  for (const it of items) { const k = norm(l.type === 'trivia' ? it.q : textOf(it)); if (k) counts[k] = (counts[k] || 0) + 1; }
  const shown = items.map((it, i) => [it, i]).filter(([it]) => !q || norm(l.type === 'trivia' ? [it.q, ...it.o].join(' ') : textOf(it)).includes(q));
  const vars = l.noVars || l.type === 'trivia' ? '' :
    `<div class="chips">Insertar: <button data-ins="{J}" title="Jugador de turno">{J}</button><button data-ins="{OTRO}" title="Otro jugador al azar">{OTRO}</button><button data-ins="{T}" title="Tragos según el nivel">{T}</button></div>`;
  return `
    <h2>${c.emoji} ${esc(c.name)}</h2>
    <p class="help">${l.help}${l.noVars || l.type === 'trivia' ? '' : ' Usa <code>{J}</code> para el jugador de turno, <code>{OTRO}</code> para otro al azar y <code>{T}</code> para una cantidad de tragos según el nivel.'}</p>
    <div class="toolbar">
      <input type="search" class="search" id="search" placeholder="🔍 Buscar en ${items.length} cartas…" value="${esc(query)}">
      ${vars}
      <button class="btn add" data-act="add">＋ Agregar ${l.type === 'trivia' ? 'pregunta' : 'carta'}</button>
    </div>
    <div class="list">
      ${shown.length ? shown.map(([it, i]) => (l.type === 'trivia' ? viewTrivia(it, i, counts) : viewItem(l, it, i, counts))).join('') : `<div class="empty">${q ? 'Nada coincide con la búsqueda.' : 'No hay cartas. ¡Agrega una!'}</div>`}
    </div>`;
}

function viewItem(l, it, i, counts) {
  const t = textOf(it);
  const dup = t.trim() && counts[norm(t)] > 1;
  const heavy = l.type === 'tragos' ? `<label class="heavy ${it.heavy ? 'on' : ''}" title="No sale en nivel Suave"><input type="checkbox" data-heavy="${i}" ${it.heavy ? 'checked' : ''}> 🔥 Pesada</label>` : '';
  return `<div class="item ${dup ? 'dup' : ''}">
    <div class="num">${i + 1}</div>
    <textarea rows="1" data-i="${i}" placeholder="Escribe la carta…">${esc(t)}</textarea>
    <div class="side">${heavy}<button class="del" data-del="${i}" title="Borrar">🗑</button></div>
    ${dup ? '<div class="warn">⚠ Repetida: sale el doble de seguido</div>' : ''}
  </div>`;
}

function viewTrivia(it, i, counts) {
  const dup = it.q.trim() && counts[norm(it.q)] > 1;
  return `<div class="item trivia ${dup ? 'dup' : ''}">
    <div class="num">${i + 1}</div>
    <div class="body">
      <textarea rows="1" data-i="${i}" data-f="q" placeholder="Pregunta…">${esc(it.q)}</textarea>
      <div class="opts">
        ${it.o.map((o, j) => `<div class="opt ${it.a === j ? 'right' : ''}">
          <input type="radio" name="a${i}" data-a="${i}" value="${j}" ${it.a === j ? 'checked' : ''} title="Respuesta correcta">
          <input type="text" data-i="${i}" data-o="${j}" value="${esc(o)}" placeholder="Opción ${j + 1}">
          ${it.o.length > 2 ? `<button class="x" data-delopt="${i}:${j}" title="Quitar opción">✕</button>` : ''}
        </div>`).join('')}
      </div>
      ${it.o.length < 6 ? `<button class="btn small ghost addopt" data-addopt="${i}">＋ Opción</button>` : ''}
    </div>
    <div class="side"><button class="del" data-del="${i}" title="Borrar">🗑</button></div>
    ${dup ? '<div class="warn">⚠ Pregunta repetida: sale el doble de seguido</div>' : ''}
  </div>`;
}

const drinkSelect = (path, val) => `<select data-num="${path}">${data.DRINKS.map((d, j) => `<option value="${j}" ${j === val ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>`;

function viewCategorias() {
  const total = Object.values(data.WEIGHTS).reduce((a, b) => a + b, 0) || 1;
  const max = Math.max(...Object.values(data.WEIGHTS), 1);
  const rows = Object.entries(data.CATEGORIES).map(([k, c]) => {
    const w = data.WEIGHTS[k];
    const p = data.PENALTY[k];
    return `<tr>
      <td class="emoji"><input type="text" data-str="CATEGORIES.${k}.emoji" value="${esc(c.emoji)}"></td>
      <td><input type="text" data-str="CATEGORIES.${k}.name" value="${esc(c.name)}"></td>
      <td><input type="color" data-str="CATEGORIES.${k}.color" value="${esc(c.color)}"></td>
      <td class="num"><input type="number" min="0" max="100" data-num="WEIGHTS.${k}" value="${w}"></td>
      <td class="pct"><div class="bar" style="width:${(w / max) * 100}%"></div>${Math.round((w / total) * 100)}%</td>
      <td class="range">${p ? `${drinkSelect(`PENALTY.${k}.0`, p[0])} a ${drinkSelect(`PENALTY.${k}.1`, p[1])}<br><span class="ro">${esc(PENALTY_LABEL[k] || '')}</span>` : '<span class="ro">—</span>'}</td>
    </tr>`;
  }).join('');
  const nadie = data.PENALTY.cancionNadie;
  return `<h2>🎴 Categorías y frecuencia</h2>
    <p class="help">Nombre, emoji y color de cada categoría; <b>frecuencia</b> = qué tan seguido sale (peso relativo: 0 = nunca); y cuánto se toma en cada una, en nivel <b>Normal</b> (Suave baja un escalón y nunca pasa de 3 tragos; Pesado sube un escalón).</p>
    <div class="card"><table>
      <tr><th></th><th>Nombre</th><th>Color</th><th>Frecuencia</th><th></th><th>Castigo (en nivel Normal)</th></tr>
      ${rows}
      <tr><td></td><td colspan="4"><span class="ro">🎵 Nadie saca la canción: toman todos</span></td>
        <td class="range">${drinkSelect('PENALTY.cancionNadie.0', nadie[0])} a ${drinkSelect('PENALTY.cancionNadie.1', nadie[1])}</td></tr>
    </table></div>`;
}

function viewCastigos() {
  return `<h2>🍺 Tragos y niveles</h2>
    <div class="card"><h3>Escala de castigos</h3>
      <p class="help">Ordenada de más suave a más fuerte. Los castigos de cada categoría eligen un rango de esta escala.</p>
      <table>${data.DRINKS.map((d, j) => `<tr>
        <td class="pct">${j + 1}</td>
        <td><input type="text" data-str="DRINKS.${j}" value="${esc(d)}"></td>
        <td class="row-actions"><button data-deldrink="${j}" ${data.DRINKS.length <= 1 ? 'disabled' : ''} title="Borrar">🗑</button></td></tr>`).join('')}
      </table>
      <p><button class="btn small add" data-act="adddrink">＋ Agregar al final (el más fuerte)</button></p>
    </div>
    <div class="card"><h3>Niveles</h3>
      <p class="help">Se eligen al crear la partida. Solo se puede cambiar cómo se llaman.</p>
      <table>${Object.entries(data.LEVELS).map(([k, l]) => `<tr>
        <td class="emoji"><input type="text" data-str="LEVELS.${k}.emoji" value="${esc(l.emoji)}"></td>
        <td><input type="text" data-str="LEVELS.${k}.name" value="${esc(l.name)}"></td></tr>`).join('')}
      </table></div>`;
}

function viewTrampas() {
  return `<h2>🃏 Cartas trampa</h2>
    <p class="help">Se compran con puntos o salen en el comodín. Lo que hace cada una está en el código del juego, así que aquí no se pueden agregar nuevas; sí cambiar nombre, emoji, costo y descripción.</p>
    <div class="card"><table>
      <tr><th></th><th>Nombre</th><th>Costo</th><th>Descripción</th><th>Tipo</th></tr>
      ${Object.entries(data.TRAPS).map(([k, t]) => `<tr>
        <td class="emoji"><input type="text" data-str="TRAPS.${k}.emoji" value="${esc(t.emoji)}"></td>
        <td><input type="text" data-str="TRAPS.${k}.name" value="${esc(t.name)}"></td>
        <td class="num"><input type="number" min="0" data-num="TRAPS.${k}.cost" value="${t.cost}"></td>
        <td><textarea rows="1" data-str="TRAPS.${k}.desc">${esc(t.desc)}</textarea></td>
        <td><span class="ro">${t.defense ? 'Defensa' : TRAP_KIND[t.target]}</span></td></tr>`).join('')}
    </table></div>`;
}

function viewPuntos() {
  return `<h2>⭐ Puntos</h2>
    <p class="help">Puntos que se ganan con cada acción. Con ellos se compran cartas trampa. La meta de puntos se elige al crear la partida.</p>
    <div class="card"><table>
      ${Object.entries(data.POINTS).map(([k, v]) => `<tr><td>${esc(POINT_LABEL[k] || k)}</td>
        <td class="num"><input type="number" min="0" data-num="POINTS.${k}" value="${v}"></td></tr>`).join('')}
    </table></div>`;
}

function viewMusica() {
  return `<h2>🎵 Música</h2>
    <p class="help">Playlist de YouTube que se usa por defecto en "Adivina la canción" (tiene que ser pública o no listada). Pega el link completo o solo el ID. Igual se puede cambiar en cada partida.</p>
    <div class="card">
      <input type="text" id="playlist" value="${esc(data.DEFAULT_PLAYLIST)}" placeholder="https://www.youtube.com/playlist?list=…">
      <p class="help" style="margin:10px 0 0">${data.DEFAULT_PLAYLIST ? `<a href="https://www.youtube.com/playlist?list=${encodeURIComponent(data.DEFAULT_PLAYLIST)}" target="_blank" rel="noopener" style="color:var(--yellow)">Abrir la playlist en YouTube ↗</a>` : ''}</p>
    </div>`;
}

// ---------------------------------------------------------------------
//  Edición
// ---------------------------------------------------------------------
function autosize(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }

function setPath(path, value) {
  const parts = path.split('.');
  let o = data;
  for (const p of parts.slice(0, -1)) o = o[p];
  o[parts.at(-1)] = value;
}

function clampPenalties() {
  const max = data.DRINKS.length - 1;
  for (const r of Object.values(data.PENALTY)) {
    r[0] = Math.min(r[0], max); r[1] = Math.min(r[1], max);
    if (r[0] > r[1]) r[1] = r[0];
  }
}

function parsePlaylist(v) {
  v = v.trim();
  try { const u = new URL(v); return u.searchParams.get('list') || v; } catch { return v; }
}

const main = $('#main');

main.addEventListener('input', (e) => {
  const t = e.target;
  if (t.tagName === 'TEXTAREA') autosize(t);
  if (t.id === 'search') {
    query = t.value;
    const pos = t.selectionStart;
    render();
    const s = $('#search'); s.focus(); s.setSelectionRange(pos, pos);
    return;
  }
  if (t.id === 'playlist') { data.DEFAULT_PLAYLIST = parsePlaylist(t.value); return changed(); }
  const list = LISTS.find((l) => l.key === section);
  if (list && t.dataset.i !== undefined) {
    const i = +t.dataset.i;
    const items = data[list.key];
    if (list.type === 'trivia') {
      if (t.dataset.f === 'q') items[i].q = t.value;
      else items[i].o[+t.dataset.o] = t.value;
    } else if (typeof items[i] === 'string') items[i] = t.value;
    else items[i].t = t.value;
    return changed();
  }
  if (t.dataset.str) { setPath(t.dataset.str, t.value); return changed(); }
});

main.addEventListener('change', (e) => {
  const t = e.target;
  const list = LISTS.find((l) => l.key === section);
  if (t.dataset.heavy !== undefined) {
    const i = +t.dataset.heavy;
    const text = textOf(data.TRAGOS[i]);
    data.TRAGOS[i] = t.checked ? { t: text, heavy: true } : text;
    changed();
    return t.closest('.heavy').classList.toggle('on', t.checked);
  }
  if (t.dataset.a !== undefined) { data[list.key][+t.dataset.a].a = +t.value; changed(); return render(); }
  if (t.dataset.num) {
    const n = Math.max(0, Math.round(+t.value || 0));
    setPath(t.dataset.num, n);
    if (t.dataset.num.startsWith('PENALTY.')) { // mantener mín ≤ máx
      const [, k, side] = t.dataset.num.split('.');
      const r = data.PENALTY[k];
      if (r[0] > r[1]) side === '0' ? (r[1] = r[0]) : (r[0] = r[1]);
    }
    changed();
    return render();
  }
  if (t.dataset.str && t.type === 'color') { setPath(t.dataset.str, t.value); changed(); render(); }
});

main.addEventListener('focusin', (e) => { if (e.target.tagName === 'TEXTAREA' && e.target.dataset.i !== undefined) lastField = e.target; });

// los chips no deben robar el foco del textarea
main.addEventListener('mousedown', (e) => { if (e.target.dataset.ins) e.preventDefault(); });

main.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const list = LISTS.find((l) => l.key === section);
  const d = b.dataset;
  if (d.ins) {
    if (!lastField || !document.body.contains(lastField)) return toast('Primero haz clic en una carta', true);
    lastField.focus();
    lastField.setRangeText(d.ins, lastField.selectionStart, lastField.selectionEnd, 'end');
    lastField.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (d.act === 'add') {
    query = '';
    data[list.key].unshift(list.type === 'trivia' ? { q: '', o: ['', '', '', ''], a: 0 } : '');
    changed(); render();
    main.querySelector('.item')?.classList.add('new');
    main.querySelector('.item textarea')?.focus();
    return;
  }
  if (d.del !== undefined) {
    const i = +d.del;
    const items = data[list.key];
    const t = list.type === 'trivia' ? items[i].q : textOf(items[i]);
    if (t.trim() && !confirm(`¿Borrar esta carta?\n\n“${t}”`)) return;
    items.splice(i, 1);
    changed(); render();
    return;
  }
  if (d.addopt !== undefined) { data.TRIVIA[+d.addopt].o.push(''); changed(); render(); return; }
  if (d.delopt) {
    const [i, j] = d.delopt.split(':').map(Number);
    const q = data.TRIVIA[i];
    q.o.splice(j, 1);
    if (q.a === j) q.a = 0; else if (q.a > j) q.a--;
    changed(); render(); return;
  }
  if (d.act === 'adddrink') { data.DRINKS.push(''); changed(); render(); main.querySelector('tr:nth-last-child(1) input')?.focus(); return; }
  if (d.deldrink !== undefined) {
    const j = +d.deldrink;
    if (!confirm(`¿Borrar "${data.DRINKS[j]}" de la escala? Los castigos que lo usaban se ajustan solos.`)) return;
    data.DRINKS.splice(j, 1);
    for (const r of Object.values(data.PENALTY)) for (const s of [0, 1]) if (r[s] > j) r[s]--;
    clampPenalties();
    changed(); render(); return;
  }
});

$('#nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-nav]');
  if (!b) return;
  section = b.dataset.nav;
  history.replaceState(null, '', '#' + section);
  query = '';
  lastField = null;
  render();
  window.scrollTo(0, 0);
});

// ---------------------------------------------------------------------
//  Guardar / descargar / importar
// ---------------------------------------------------------------------
function cleaned() {
  const d = clone(data);
  let removed = 0;
  for (const l of LISTS) {
    const before = d[l.key].length;
    if (l.type === 'trivia') {
      d[l.key] = d[l.key].filter((q) => q.q.trim() || q.o.some((o) => o.trim()));
      d[l.key].forEach((q) => { q.q = q.q.trim(); q.o = q.o.map((o) => o.trim()); });
    } else {
      d[l.key] = d[l.key].filter((it) => textOf(it).trim()).map((it) => (typeof it === 'string' ? it.trim() : { ...it, t: it.t.trim() }));
    }
    removed += before - d[l.key].length;
  }
  d.DRINKS = d.DRINKS.map((x) => x.trim());
  return { d, removed };
}

async function save() {
  if (!isDirty()) return;
  const { d, removed } = cleaned();
  $('#btnGuardar').disabled = true;
  try {
    const r = await fetch('/api/contenido', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PaTomar': 'editor' }, body: JSON.stringify(d) });
    const res = await r.json().catch(() => ({ errores: ['Respuesta inválida del servidor'] }));
    if (!r.ok) { errors = res.errores || ['Error ' + r.status]; render(); toast('No se pudo guardar: revisa los errores', true); return; }
    errors = [];
    saved = JSON.stringify(d);
    data = d;
    render();
    toast(`✓ Guardado${removed ? ` (se quitaron ${removed} cartas vacías)` : ''}. Recarga el juego para ver los cambios.`);
  } catch {
    toast('No hay conexión con el servidor. ¿Está corriendo npm start?', true);
    renderStatus();
  }
}

$('#btnGuardar').onclick = save;
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
});

$('#btnDescartar').onclick = () => {
  if (!confirm('¿Descartar todos los cambios sin guardar?')) return;
  data = JSON.parse(saved); errors = []; render();
};

$('#btnDescargar').onclick = () => {
  const { d } = cleaned();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
  a.download = `patomar-contenido-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};

$('#fileImport').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    const missing = ['CATEGORIES', 'TRIVIA', 'TRAPS', ...LISTS.map((l) => l.key)].filter((k) => !(k in d));
    if (missing.length) throw new Error('Faltan secciones: ' + missing.join(', '));
    if (isDirty() && !confirm('Esto reemplaza lo que tienes en pantalla. ¿Seguir?')) return;
    data = d; errors = []; render();
    toast('Importado. Revisa y luego Guarda para aplicarlo.');
  } catch (err) { toast('Archivo inválido: ' + err.message, true); }
};

window.addEventListener('beforeunload', (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), bad ? 5000 : 3500);
}

const fromHash = location.hash.slice(1);
if ([...LISTS, ...SETTINGS].some((x) => x.key === fromHash)) section = fromHash;

load().then(render).catch((e) => {
  $('#status').className = 'status err';
  $('#status').textContent = e.message;
});
