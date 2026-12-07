# Narración — grabaciones

Pon aquí tus grabaciones en **MP3** con estos nombres exactos.
Si un archivo no existe, el juego usa la voz sintética del navegador (se puede apagar en el menú ☰).

| Archivo            | Frase sugerida                                   |
|--------------------|--------------------------------------------------|
| bienvenida.mp3     | ¡Bienvenidos a PaTomar, el juego pa' tomar!      |
| empieza.mp3        | ¡Que empiece el carrete!                         |
| cat_yonunca.mp3    | ¡Yo nunca nunca!                                 |
| cat_toman.mp3      | ¡Toman los...!                                   |
| cat_reto.mp3       | ¡Reto!                                           |
| cat_probable.mp3   | ¿Quién es más probable?                          |
| cat_cultura.mp3    | ¡Cultura chupística!                             |
| cat_hot.mp3        | ¡Pregunta hot!                                   |
| cat_trivia.mp3     | ¡Trivia!                                         |
| cat_bomba.mp3      | ¡Cuidado... la bomba!                            |
| cat_cancion.mp3    | ¡Adivina la canción!                             |
| cat_regla.mp3      | ¡Nueva regla!                                    |
| cat_comodin.mp3    | ¡Comodín!                                        |
| cat_tragos.mp3     | ¡A tomar!                                        |
| boom.mp3           | ¡Bum! ¡Te explotó, a tomar!                      |
| correcto.mp3       | ¡Correcto!                                       |
| incorrecto.mp3     | ¡Error! A tomar.                                 |
| trampa.mp3         | ¡Carta trampa!                                   |
| ataque.mp3         | ¡Ataque! ¿Te vas a defender?                     |
| escudo.mp3         | ¡Bloqueado!                                      |
| espejo.mp3         | ¡Rebotó!                                         |
| nadie.mp3          | Nadie la sacó... ¡toman todos!                   |
| ganador.mp3        | ¡Tenemos ganador!                                |

Consejos: frases cortas (1–3 s), con energía, sin silencio al inicio. Graba en un lugar sin eco.
Para cambiar los textos de la voz sintética, edita `NARRATION` en `public/js/audio.js`.

## Canción de victoria

Si existe `campeones.mp3`, suena cuando alguien gana (después de "¡Tenemos ganador!").
No viene en el repo: pon tu propio fragmento con ese nombre. Si no está, suena solo la fanfarria.
