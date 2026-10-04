# Kokoro-82M TTS Server — instrucciones

Servidor de voz para KIVA (engine **Kokoro**). Flask, CPU-friendly, libera la VRAM para el LLM.

## Opción A — instalar desde la app (recomendado)

1. Abre **Settings → VOICE · TTS**.
2. En el bloque **ENTORNO LOCAL** revisa el estado de cada engine:
   `LISTO` / `NO INSTALADO` / `INSTALANDO…` / `ENTORNO FALTANTE`.
3. Pulsa **INSTALAR** en lo que falte — el main process crea el venv y corre
   `pip install` en streaming (progreso línea a línea en el propio Settings).
4. Arranca el servidor (abajo) y selecciona **Kokoro** como engine.

## Opción B — instalación manual (una sola vez)

```bash
# En cualquier terminal (NO necesita GPU):
pip install kokoro soundfile flask scipy

# Si kokoro pide espeak-ng:
# Windows: descarga https://github.com/espeak-ng/espeak-ng/releases y agrégalo al PATH
```

## Correr el servidor

```bash
cd voice
python voice_server.py
```

El servidor corre en `127.0.0.1:8021`. En la app, selecciona **Kokoro** como engine en Settings → VOICE · TTS.
(F5-TTS / Chatterbox usan el puerto 8020 con sus propios servidores y se instalan
con el mismo flujo INSTALAR — en GPUs de 4 GB se recomienda Kokoro o la voz del sistema.)

## Voces disponibles (español latino)

| Voz | Género |
|---|---|
| `ef_dora` | Femenina (default) |
| `em_alex` | Masculina |
| `em_santa` | Femenina alternativa |

## Latencia esperada

| Hardware | Por oración |
|---|---|
| CPU (cualquiera) | **<100ms** |
| Con GPU | <50ms |

No necesita GPU — libera la VRAM completamente para el LLM.
