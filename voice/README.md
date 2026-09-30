# Kokoro-82M TTS Server — instrucciones

## Instalación (una sola vez)

```bash
# En cualquier terminal (NO necesita GPU):
pip install kokoro soundfile flask scipy

# Si kokoro pide espeak-ng:
# Windows: descarga https://github.com/espeak-ng/espeak-ng/releases y agrégalo al PATH
```

## Correr el servidor

```bash
cd voice
python kokoro_server.py
```

El servidor corre en `127.0.0.1:8021`. En la app, selecciona **Kokoro** como engine en Settings → VOICE·TTS.

## Voces disponibles (español latino)

| Voz | Género |
|---|---|
| `ef_doro` | Femenina (default) |
| `em_alex` | Masculina |
| `em_santa` | Femenina alternativa |

## Latencia esperada

| Hardware | Por oración |
|---|---|
| CPU (cualquiera) | **<100ms** |
| Con GPU | <50ms |

No necesita GPU — libera la VRAM completamente para el LLM.
