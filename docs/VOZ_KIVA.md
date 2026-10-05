# Clon de voz KIVA — seleccion tecnologica y protocolo

Objetivo: la voz de Kiva en local, con tecnologia de frontera (2024-2026),
CPU primero, escalable a GPU. Toda eleccion lleva referencia verificada.

## Estado del arte (Scopus 2026-09)

| Tecnica | Paper / referencia | Que aporta |
|---|---|---|
| Flow matching zero-shot (F5-TTS) | SCOPUS_ID:105047316602 (caching eficiente de flow matching condicional, 2027 in press) | Calidad SOTA clonando con 5-15 s de referencia |
| Personalizacion espontanea | SCOPUS_ID:105024095609 PerTTS (2026) | Estilo ESPONTANEO (no leido): clave para que suene a Kiva, no a locutor |
| Estilo desentangled | SCOPUS_ID:105032684006 (2026) | Separar timbre de estilo: control de emocion sin perder identidad |
| ECAPA-TDNN clonado | SCOPUS_ID:105040839621 (2026) | Verificacion de similitud del clon (metrica para el paper) |
| Clon para gemelo personal | SCOPUS_ID:105041649779 (2026) | Comparativa zero-shot aplicada a hermanos digitales: nuestro caso |
| Watermarking de voz sintetica | SCOPUS_ID:105004169175 (2025) | Etica: marcar audio generado por KIVA al interactuar con terceros |

## Shortlist local (licencia + CPU)

1. **F5-TTS** (MIT, ~330M params): mejor calidad zero-shot; CPU lento
   (~0.3-0.5x real-time), GPU/RTX ideal. Cache de steps (ref 2027) mitiga.
2. **OpenVoice v2** (MIT, MyShell): control de tono/emocion POR SEPARADO del
   timbre — encaja con el "estilo desentangled" de SCOPUS_ID:105032684006;
   mas rapido en CPU. Candidato default inicial.
3. **CosyVoice 2** (Apache-2.0, Alibaba): LLM-based, streaming, clon zero-shot.
4. XTTS-v2: descartado (licencia no comercial y de 2023).

Decision propuesta: **OpenVoice v2 primero** (velocidad + control de estilo =
personalidad), **F5-TTS como upgrade** de calidad cuando haya GPU o para
grabaciones del paper. Verificacion de similitud con ECAPA (umbral cosine)
para reportar FFR-vocal en el paper de memoria.

## Pipeline ARIA

```
respuesta LLM (texto) -> POST http://127.0.0.1:8020/synthesize {text, speaker=kiva}
                     -> wav 24/44.1k -> overlay reproduce + visualizer
```

- Servicio python local en `src/voice/` (FastAPI + engine plugin), arrancado
  on-demand desde Electron o a mano.
- Config: Configuracion -> Voz: habilitada, engine, velocidad, "leer
  respuestas en voz alta: nunca / overlay / siempre".
- Entrada de voz YA existe (STT puente/Whisper). Cierre del circulo: KIVA
  escucha con tus oidos y habla con tu garganta.

## Protocolo de grabacion (para el clon)

- 10-15 min total, WAV 44.1 kHz mono 24-bit, cuarto silencioso, micro a
  15-20 cm, sin musica/reverberacion/ecualizacion.
- Guion: 5 min lectura balanceada (se entrega), 5 min MONOLOGO ESPONTANEO
  (contar un dia de trabajo, una pelea tecnica, un proyecto — PerTTS
  demuestra que el estilo espontaneo es lo que hace creible el clon),
  2-3 min con emociones dirigidas (calmo, molesto, riendo, tecnico).
- Consentimiento: marca de agua (SCOPUS_ID:105004169175) en audio generado
  cuando hable con terceros. Regla de identidad ya definida en el kernel.

## Comparativa de motores (verificada en repos oficiales, 2026-09-11)

| Criterio | F5-TTS Spanish (jpgallegoar) | Chatterbox Multilingual V3 (Resemble) |
|---|---|---|
| Licencia | cc0-1.0 (comercial OK) | MIT (comercial OK) |
| Espanol | Modelo dedicado 218 h | 23 lenguas + pack **Latam** dedicado (es-mx-latam) |
| Clon zero-shot | 1 clip < 12 s + transcripcion exacta | 1 clip ~10 s (audio_prompt_path) |
| Control de emocion | Via clip de referencia (multi-voz) | Knob `exaggeration` + `cfg_weight` (nativo) |
| Tags paralinguisticos | No nativo | Turbo: `[laugh]`, `[chuckle]` (solo EN) |
| Marca de agua | No nativa (agregar lib perth aparte) | **PerTh nativa, sobrevive MP3/edicion** |
| CPU | Lento (RTF > 1) | Nano 110M: 3x realtime en 8 cores (solo EN); Multilingue en CPU lento |
| Fine-tuning | Ecosistema comunitario + Colab T4 | Menos documentado |
| Paper | arXiv:2410.06885 (SCOPUS citable) | Repo oficial 2025 (sin indexar aun) |

**Decision:** adaptador de dos motores + benchmark A/B con ECAPA (similitud
vs tu audio real) y MOS. Default operativo: **Chatterbox es-mx-latam**
(marca de agua nativa + knob de emocion); **F5-Spanish** como ruta de
fine-tuning y comparativa cientifica. Ese A/B es tambien una seccion del
paper (patron: SCOPUS_ID:105041649779, comparativa de clon zero-shot).

## Hardware real del dueno (verificado con nvidia-smi, 2026-09-11)

GPU: **GTX 1050 Ti, 4 GB VRAM** (driver 560.94). Conclusion por escenario:

| Escenario | GTX 1050 Ti 4GB | Veredicto |
|---|---|---|
| Inference zero-shot (F5-Spanish / Chatterbox) | El modelo (~1.4-2 GB) + activaciones caben en 4 GB | **LOCAL OK** (privacidad total, sin subir voz) |
| Fine-tuning de F5-Spanish | Requiere 8-16 GB (gradientes + optimizador) | **NO local** -> nube solo si hace falta |

**PLAN POR FASES (minimiza riesgo y exposicion):**
- **Fase 1 (ya): zero-shot 100% local.** Curar 6 clips < 12 s, sintetizar con
  F5-Spanish CC0 en tu GPU, medir ECAPA. Cero datos en la nube.
- **Fase 2 (solo si ECAPA < objetivo): fine-tuning en nube gratis.** Aqui la
  verificacion de vigencia (2026-09-11, fuentes oficiales):
  - **Colab free:** confirmado gratuito con GPU, PERO (a) recursos NO
    garantizados y limits fluctuan sin publicarse, sesiones max 12 h;
    (b) el FAQ prohbe explicitamente "crear deepfakes" en runtimes gratis;
    (c) el free tier TERMINA sesiones que generan contenido via web UI
    (el f5-tts_finetune-gradio podria caer en esa categoria: entrenar por
    CELS de notebook, no por la UI Gradio). Riesgo de sesion cortada: medio.
  - **Kaggle:** docs en JS, no verificables por curl (pagina renderizada).
    La cuota ~30 h/semana de T4 es de larga data PERO requiere verificacion
    del usuario: entrar a kaggle.com -> Settings -> Accelerator y leer la
    cuota vigente de tu cuenta (2 minutos).
  - **Alternativa pago:** RunPod/Vast (~$0.2-0.5/h, maquina efimera, se
    destruye al terminar = cero residuo de tu voz).
- **Nota Colab anti-abuso:** el FAQ lista "crear deepfakes" como prohibido.
  Clonar TU PROPIA voz con consentimiento no es deepfake de un tercero, pero
  si el detector confunde la carga de trabajo, la sesion cae. Otro motivo
  para la Fase 1 local.

## Requisitos de computo (inference vs fine-tuning)

| Escenario | Donde | Requisito | Tiempo aproximado |
|---|---|---|---|
| Inference diaria (responder) | LOCAL CPU | Python 3.10+, FFmpeg, 8 GB RAM | Segundos por frase (lento pero usable) |
| Inference diaria | LOCAL GPU (si existe) | CUDA, 4-6 GB VRAM | Near-realtime |
| Fine-tuning F5-Spanish con tu voz | **Colab T4 gratis** o GPU local 8-16 GB | Dataset 30-60 min con transcripciones | 1-3 h de entrenamiento |
| Benchmark A/B ECAPA | Colab o local | 1 GPU-hora | < 1 h |

Nota de privacidad: subir tu voz a Colab = dato biometrico en servidores de
Google. Alternativas: Kaggle (30 h/semana de GPU), RunPod/Vast (~$0.2-0.5/h,
maquinas efimeras). Decidir consciente; el audio se borra del runtime al
terminar la sesion.

## Verificacion con documentacion oficial de F5-TTS (2026-09-11)

Fuentes: README oficial (SWivid/F5-TTS), guia de inferencia
(src/f5_tts/infer/README.md) y SHARED.md (checkpoints comunitarios).

1. **MODELO EN ESPANOL CON LICENCIA COMERCIAL: existe.**
   `jpgallegoar/F5-Spanish` (SCOPUS-check: repo oficial comunitario),
   entrenado con VoxPopuli + Crowdsourced + TEDx, 218 horas, licencia
   **cc0-1.0** (dominio publico). Resuelve el problema de licencia del
   modelo base (F5TTS_v1_Base es cc-by-nc-4.0 por los datos Emilia: solo
   uso personal). KIVA usa el modelo espanol CC0: comercial OK.
2. **Requisitos oficiales del audio de referencia (lo que corrige mi guion):**
   - Referencia < 12 s (audio largo se recorta automaticamente a ~12 s).
   - ~1 s de silencio al final del clip (si no, corta a mitad de palabra).
   - `ref_text` = transcripcion EXACTA del clip (si va vacio, un ASR
     transcribe solo, gastando mas memoria).
   - Multi-voz oficial: varios clips de referencia = varias voces/estilos
     (config [voices.main], [voices.calmo], [voices.irritado]...). Nuestra
     biblioteca de emociones es soporte nativo, no truco.
   - 30 s maximo por generacion (prompt + salida incluidos); textos largos se
     trocean automaticamente.
   - FFmpeg obligatorio (salida en blanco = ffmpeg sin instalar).
   - Python 3.10+; inferencia funciona en CPU (los benchmarks de GPU son para
     produccion a escala).
3. **Reglas de pre-procesamiento de texto (las aplica el servicio, no el
   usuario):**
   - Numeros a palabras antes de sintetizar.
   - Mayusculas en forma K.F.C. se deletrean letra por letra.
   - Puntos/comas/espacios explicitos para controlar pausas.
   - Espacio despues del punto final de oracion (chunking).
   - Semilla (seed) reproducible disponible.

## Decisiones del dueno (2026-09-11)

- **Engines implementados (benchmark A/B pendiente con tus clips):**
  F5-TTS Spanish CC0 (calidad zero-shot + fine-tuning) y Chatterbox
  es-mx-latam MIT (watermark PerTh nativo + knob de emocion). El servicio
  expone ambos por `engine` y reporta marca de agua en headers.
- **Modelo de interaccion propuesto (para sentir que hablas con una persona,
  sirviendo a cualquier modo: entrevista, ingles, general):**
  1. Toggle "Voz KIVA" persistente (overlay + panel). Por defecto OFF
     (privacidad en cuartos compartidos); al encender, ciclo completo:
     hablas (STT) -> KIVA responde en texto Y lee en voz alta con tu clon.
  2. Push-to-talk con el boton "Iniciar escucha" que ya existe (no
     conversacion abierta que te espia).
  3. Boton de altavoz por burbuja para releer cualquier respuesta.
  4. Boton detener para cortar el audio a mitad de frase (barge-in).
  5. En modo Interview, el entrevistador pregunta EN VOZ: simulacro real.
- **Aclaracion de marca de agua (pregunta del dueno):** NO es sobre tono ni
  confianza. Es una senal inaudible incrustada en el audio generado que
  permite DEMOSTRAR que esa voz es sintetica y no la grabacion real de Kiva.
  Sirve si un tercero usa el clon para enganar a alguien haciendose pasar
  por Kiva. La respuesta a desconocidos la define el kernel (presentarse
  como gemelo cognitivo), eso es discurso, no watermark. Dos cosas distintas,
  ambas recomendadas.
- **Servicio dual-engine instalado:** src/voice/server.py (FastAPI en
  127.0.0.1:8020, endpoint /synthesize, carga diferida de F5-TTS,
  referencias en ~/voz_kiva/). Pesado (torch ~2 GB): se instala cuando la
  grabacion exista. Verificado por tests: /health 200, 400 texto vacio,
  404 ref ausente, 503 motor ausente con mensaje de instalacion, 422 texto
  largo. No requiere GPU ni modelos descargados para validar el contrato.
- **Guion completo:** docs/GUION_GRABACION.md (8 archivos WAV: 1 lectura
  5 min, 3 espontaneos 5 min, 4 emociones 3 min).

## Roadmap

- [ ] Entrevista de identidad respondida (docs/ENTREVISTA_KIVA.md)
- [x] Grabacion segun protocolo completa (tuya): recibidos 9 WAV / 13.2 min; `ref/*.WAV` curados + transcripts Whisper small
- [x] `src/voice/` servicio triple-engine (F5-Spanish CC0, Chatterbox Latam MIT, F5 v1 referencia)
- [x] Benchmark A/B ECAPA ronda 1 (2026-09-13, ref cortado): chatterbox 0.8637 > f5-spanish 0.8038
- [x] Fix ref_neutral (2026-09-13): el clip anterior cortaba *resolverlo* y dejaba 1 s de silencio; recortado de `01_A.WAV` (30.5-41.0 s + 0.5 s inicio + 1 s silencio final, 24 kHz mono, 11.0 s). Ref-text exacto verificado con Whisper small: *Ejecutar en el entorno equivocado es doble trabajo. Cuando un error aparece lo busco en la comunidad, lo entiendo y sigo avanzando hasta resolverlo.*
- [x] Benchmark A/B ECAPA ronda 2 (2026-09-13, ref corregido): f5-spanish 0.7923 ~ chatterbox 0.7903 (empate tecnico; default operativo chatterbox por watermark nativo). Evidencia en `research/results/voice-ab-2026-09-13.json`
- [x] Integracion Electron de voz: IPC `aria:voice-probe` + `aria:voice-synthesize`, seccion Voz en Configuracion (motor, ref, estilo, watermark, probe), reproduccion automatica en MainWindow con falla silenciosa
- [x] Sistema multi-referencia fijo (2026-09-13): pack de 6 clips curados en `voz_kiva/ref/` (neutral/calmo/espontaneo/formal/irritado/riendo, 24 kHz mono, con .txt hermano verificado por Whisper). El selector Estilo de la UI elige el clip en el servidor (`STYLE_TO_REF`); neutral como respaldo; `ref_audio` explicito solo para clips fuera del pack. Headers `X-KIVA-Ref` + `X-KIVA-Style` confirman que clip sono. No mas cambios manuales de referencia.
- [x] Estilo automatico por contenido (2026-09-13, PerTTS 2026 SCOPUS_ID:105024095609): `detect_style()` en el servidor elige el clip por emocion del texto (bug = irritado, risa = riendo, entrevista = formal, explicacion = calmo, charla = espontaneo). Default `auto` en servidor + Electron + UI; override manual conservado. El humano no selecciona nada.
- [ ] Seccion "voice twin" en paper con estos numeros (SIM-O, RTF, watermark)
- [ ] Releer por burbuja + boton detener (barge-in) en MainWindow/Overlay
- [ ] Afinacion prosodia pendiente (ronda 3): chatterbox con pack latam explicito + `temperature=0.6` + `speed=0.9`; f5 con `speed=0.9`. Ambos clips de ronda 2 salieron acelerados (~5.2 s para ~7 s esperados)
- [ ] Upgrade F5-TTS (calidad maxima)

## Fine-tuning de voz (solo cuando el zero-shot no alcance, documentado 2026-09-13)

Respuesta corta a tu pregunta: si, solo se entrena la voz, y si, despues corre en tu PC.

- **Que es:** ajustar el checkpoint F5-Spanish CC0 con tus 13 minutos + transcripciones para fijar tu timbre y tu dejo (incluido matiz peruano/arequipeño que el zero-shot no captura). El resultado es un `.safetensors` propio que reemplaza `model_1250000.safetensors` en el servicio. La inferencia sigue siendo local, mismo `server.py`, mismo consumo (~1.4-2 GB VRAM en tu GTX 1050 Ti 4 GB: cabe).
- **Cuando hacerlo:** solo si tras la ronda 3 de afinacion el SIM-O sigue < 0.80 o tu oido dice que no eres tu. Hoy ronda 2 dio ~0.79 en ambos: cerca del umbral, por eso queda en espera.
- **Que necesita:** dataset pozo (tus 9 WAV ya sirven) + transcripciones exactas verificadas + receta oficial `f5-tts_finetune-cli` (ya instalada en `.venv-voice`). Entrenar NO corre en tu GPU (4 GB no alcanzan para gradientes + optimizador, requiere 8-16 GB): se entrena en nube efimera (RunPod/Vast ~$0.2-0.5/h, 1-3 h, maquina destruida al terminar) y el checkpoint resultante se descarga a tu PC para inferencia local.
- **Privacidad:** subir voz a nube = dato biometrico fuera de tu maquina. Mitigacion: instancia efimera, borrar dataset al terminar, conservar solo el `.safetensors` local. Alternativa gratis (Colab/Kaggle) verificada como inestable para esta carga y con riesgo anti-abuso: no recomendada.
- **Pasos cuando lo actives:** 1) verificar transcripciones de los 9 WAV, 2) levantar RunPod con imagen PyTorch + `f5-tts_finetune-cli`, 3) entrenar con `KIVA_VOICE_HF_REPO` local, 4) descargar checkpoint a `~/.cache/huggingface`, 5) apuntar `KIVA_VOICE_CKPT_FILE` al nuevo archivo, 6) repetir A/B ECAPA y registrar en `research/results/`.

## Cancelacion de trabajos TTS (implementado 2026-10-05, main-side)

Hallado por la aceptacion integrada (`src/aria-redesign/scripts/acceptance.mjs`): al
pulsar STOP durante un turno, el renderer detenia la reproduccion PERO la sintesis
en vuelo del main seguia generando: Kokoro en CPU tarda proporcionalmente al texto
y el lock unico de sintesis quedaba bloqueado minutos, degradando la siguiente
respuesta de voz.

- **Implementacion:** el single-flight del main ahora lleva un job cancelable
  (`voiceSynthJob: AbortController`); el fetch hacia 8021/8020 usa
  `AbortSignal.any([job.signal, timeoutSignal])`. Nuevo IPC `aria:voice-stop`
  que lo aborta; lo invocan el STOP del turno (handleOmniSubmit), el barge-in y
  stopKivaVoice. El lock se libera al instante.
- **Verificado en aceptacion (3c):** tras STOP, una sintesis nueva responde OK
  en <500 ms (antes: bloqueada hasta terminar el clip, minutos).
- **Verificado en aceptacion (3d):** un error de referencia invalida deja el
  lock liberado (regresion: segunda sintesis falla con el mismo error, nunca
  con "sintesis en curso").
- **Residual conocido (server-side, PENDIENTE DE RENDIMIENTO):** abortar el
  fetch NO detiene el calculo ya iniciado en el server: los hilos de
  werkzeug/flask siguen computando ese request hasta el final (no son procesos
  muertos: son trabajo vivo que ya nadie va a usar). La app NO se bloquea, pero
  varios ciclos de interrupcion acumulan hilos y la latencia de las sintesis
  siguientes degrada por contencion de CPU: medido 4.9s -> 37s en 4 ciclos
  (3e de la aceptacion, que impone un techo de 60s por ciclo como senal de
  degradacion inaceptable). Gestion/cancelacion de trabajos EN EL SERVER
  (voice_server.py: chequear conexion del cliente durante la generacion, o
  cola con una plaza y descarte) queda como pendiente de rendimiento, no de
  diseno. Para corridas de aceptacion limpias, el driver reinicia el server
  (hilos de corridas previas saturan CPU compartida).
