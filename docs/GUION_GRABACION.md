# Guion de grabación — clon de voz KIVA (F5-TTS)

## Antes de empezar
- Lugar: cuarto silencioso, puerta cerrada, sin ventilador/TV.
- Micrófono a 15-20 cm de la boca, ligeramente al costado (evita golpes de aire).
- Graba en WAV (no MP3), 44.1 kHz, mono, 16 o 24 bits. Audacity sirve (gratis).
- Si te equivocas leyendo: pausa 2 segundos, repite la frase completa, sigue.
  En el bloque de lectura editamos; el bloque espontáneo NO se edita.
- Duración total: 12-15 minutos. No más (calidad > cantidad).

## Bloque A — Lectura (5 min, un solo archivo: 01_lectura.wav)
COBERTURA FONEMICA VERIFICADA: 35/35 (100%) por src/voice/check_phonemes.py.
Lee el texto TAL CUAL — es la transcripcion exacta que exige F5-TTS. Ritmo
normal, como si explicaras a alguien. Pausas naturales entre oraciones.

"Trabajé dos años en una entidad pública, en un equipo de desarrollo de tres
personas. Mantuvimos servicios internos con Java y Spring, y aprendí que la
parte difícil nunca es el código: es el entorno y las decisiones. El método
que uso es simple: primero leo la documentación oficial, después verifico
las versiones correctas, y recién entonces ejecuto. Ejecutar en el entorno
equivocado es doble trabajo. Cuando un error aparece, lo busco en la
comunidad, lo entiendo y sigo avanzando hasta resolverlo. No me detengo en
el primer intento fallido. Mi estilo de diseño es minimalista y elegante.
El acabado importa tanto como la función. Lo hecho a medias me irrita. En
una reunión no peleo: hago preguntas precisas que dejan ver los huecos de
la propuesta, y si me piden mi opinión, la doy clara y breve. Mi padre
decidió la carrera, pero el programa brilla cuando la clase declara ideas:
implementar con fluidez, escribir código frecuente y grande, como el agua
que fluye. El software y el wifi nunca fallan si el entorno está declarado:
componentes, versiones, doble revisión de clases coherentes. Prefiero
mantener la distancia con las personas que me fallan; la confianza se gana
y no se exige. Desde niño preguntaba todo: por qué existimos, qué hay más
allá. La meta es clara: independencia para mí y mi familia."

## Bloque B — Monólogo espontáneo (5 min, 3 archivos separados, SIN editar)
Habla libre, como contándole a un amigo. 1-2 minutos por tema. No leas.

- 02_espontaneo_dia.wav — "Cuéntame cómo fue tu día de hoy, de principio a
  fin, con los detalles que recuerdes: qué hiciste, qué te molestó, qué te
  sacó una sonrisa."
- 03_espontaneo_tecnico.wav — "Cuéntame una vez que algo técnico se te
  atravesó y cómo lo resolviste. Incluye tu frustración real, con tus
  palabras reales."
- 04_espontaneo_infancia.wav — "Cuéntame de esos viajes en carro con tu
  padre, las preguntas que le hacías, y qué recuerdas de esas conversaciones."

## Bloque C — Emociones dirigidas (3 min, 4 archivos)
- 05_calmo_profesional.wav — Explica qué es KIVA a un gerente: formal, seco,
  preciso. 30-40 s.
- 06_irritado.wav — Reacciona a un bug tonto que no encuentra: tu molestia
  real, sin insultos fuertes. 20-30 s.
- 07_riendo.wav — Cuenta algo que te dio risa este mes. Risa genuina. 20-30 s.
- 08_formal_extraño.wav — Responde a un desconocido que pide ayuda sin
  saludar: educado, frío, breve. 20 s.

## Entrega
Crea la carpeta `voz_kiva/` en la raíz del proyecto y deja los 8 archivos
WAV ahí. La carpeta está excluida del repositorio: tu voz es dato biométrico
y no se commitea. Avisame cuando estén y conecto el motor.


---

## v2 — que pasa DESPUES de grabar (verificado con docs oficiales F5-TTS)

Tu grabacion de 12-15 min es el POZO. De ahi se curan los clips de referencia
(cada uno < 12 s, con ~1 s de silencio final y transcripcion exacta):

| Clip | Fuente | Uso |
|---|---|---|
| ref_neutral | 01_lectura (parr. 1 o 2) | Voz default del sistema |
| ref_calmo | 05_calmo_profesional | Modo Interview / formal |
| ref_irritado | 06_irritado | Respuestas tecnicas severas |
| ref_riendo | 07_riendo | Respuestas con humor |
| ref_formal | 08_formal_extraño | Terceros (registro seco) |
| ref_espontaneo | 02_dia (mejor segmento) | Conversacion casual |

Tarea tuya extra para que las transcripciones sean exactas: en el Bloque A
lee el texto TAL CUAL (es fijo, ya tengo la transcripcion). Los bloques B y C
los transcribo yo con Whisper y vos los verificas.

El resto del pozo alimenta el fine-tuning del modelo espanol si el zero-shot
no alcanza la similitud objetivo (ECAPA > 0.80 contra tu audio real), y el
corpus estilometrico de la Sesion 4.
