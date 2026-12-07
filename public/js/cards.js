// =====================================================================
//  CONTENIDO DEL JUEGO
//  Todo el contenido vive en /data/contenido.json.
//  Edítalo desde el editor web:  http://localhost:3000/editor
//  (o a mano en public/data/contenido.json).
//
//  {J}    se reemplaza por el nombre del jugador de turno.
//  {OTRO} se reemplaza por otro jugador al azar.
//  {T}    (solo en "¡A tomar!") = cantidad de tragos según el nivel.
// =====================================================================

const data = await fetch('/data/contenido.json', { cache: 'no-cache' }).then((r) => {
  if (!r.ok) throw new Error('No se pudo cargar /data/contenido.json');
  return r.json();
});

export const {
  CATEGORIES,       // categorías: nombre, emoji, color
  WEIGHTS,          // qué tan seguido sale cada categoría
  DRINKS,           // escala de castigos, de más suave a más fuerte
  PENALTY,          // rango [mín, máx] de DRINKS por situación (nivel normal)
  LEVELS,           // suave / normal / pesado
  TRAGOS,           // cartas "¡A tomar!" ({ t, heavy: true } = no sale en suave)
  YONUNCA, TOMAN, RETOS, PROBABLE, CULTURA, HOT,
  TRIVIA,           // { q: pregunta, o: [opciones], a: índice correcto }
  BOMBA, REGLAS,
  TRAPS,            // cartas trampa (el comportamiento depende de la clave)
  POINTS,           // puntos por acción
  DEFAULT_PLAYLIST, // playlist de YouTube para "Adivina la canción"
} = data;
