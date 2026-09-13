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
- [x] Benchmark A/B ECAPA con tus clips (2026-09-13): f5-v1-base/es 0.6258 > chatterbox-v3/es 0.4661 > f5-es-cc0 0.4026
- [x] Integracion Electron de voz: IPC `aria:voice-probe` + `aria:voice-synthesize`, seccion Voz en Configuracion (motor, ref, estilo, watermark, probe), reproduccion automatica en MainWindow con falla silenciosa
- [ ] Seccion "voice twin" en paper con estos numeros (SIM-O, RTF, watermark)
- [ ] Releer por burbuja + boton detener (barge-in) en MainWindow/Overlay
- [ ] Seccion "voice twin" en paper + benchmark de voz (SIM-O, UTMOS)
- [x] Benchmark A/B ECAPA con tus clips (2026-09-13): f5-v1-base/es 0.6258 > chatterbox-v3/es 0.4661 > f5-es-cc0 0.4026
- [ ] Upgrade F5-TTS (calidad maxima)
