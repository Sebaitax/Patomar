# 🦆 PaTomar — ¡El juego pa' tomar!

Prototipo web para teléfonos. Sin dependencias: solo Node 18+.

## Correr

```bash
npm start
```

- En el PC: http://localhost:3000
- En los teléfonos (misma red WiFi): la URL `http://192.168.x.x:3000` que imprime la consola.
  Si Windows pregunta por el firewall, permitir acceso en **redes privadas**.

## Jugar desde cualquier lado (link público gratis)

```bash
npm run publicar
```

Levanta el servidor y un túnel de Cloudflare, e imprime un link `https://xxxx.trycloudflare.com`
que funciona desde cualquier teléfono con internet (no hace falta estar en la misma WiFi).
- La primera vez descarga solo `cloudflared` (~55 MB) a `tools/`; no va en el repo.
- El link **cambia cada vez** que lo vuelves a correr.
- El PC tiene que quedar **prendido** mientras juegan.
- El anfitrión también debe entrar por ese link, para que el QR de la sala lo apunte bien.

## Modos

- **Jugar en este teléfono**: se agregan nombres y se pasan el teléfono.
- **Crear sala**: el anfitrión muestra un QR o código de 4 letras; los demás entran desde su teléfono.
  El teléfono anfitrión es el que tiene la música y la narración; conviene conectarlo a un parlante.

## Estructura

| Archivo | Qué es |
|---|---|
| `server.js` | Servidor: sirve la web y reenvía mensajes entre teléfonos de una sala |
| `public/js/cards.js` | **Todo el contenido**: preguntas, retos, trivias, cartas trampa, puntos |
| `public/js/engine.js` | Reglas del juego (corre en el teléfono anfitrión) |
| `public/js/app.js` | Pantallas e interacción |
| `public/js/audio.js` | Efectos de sonido y narración |
| `public/js/music.js` | Reproductor oculto de YouTube (adivina la canción) |
| `public/audio/` | Tus grabaciones (ver `LEEME.md`) |

## Notas

- La música usa una playlist de YouTube oculta. Es solo para uso personal: no es apto para publicar en tiendas.
- En iPhone, el navegador a veces bloquea el audio que no viene de un toque: aparece un botón ▶ para reproducir.
- Si el anfitrión recarga la página, puede tocar "Continuar partida" y los demás se reconectan solos.
