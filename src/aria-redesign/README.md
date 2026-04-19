# ARIA Redesign UI

Rediseño visual a gran escala para ARIA usando:

- React 19 + TypeScript
- Tailwind CSS v4
- Motion (`motion/react`)
- Lucide React para iconografia

## Vistas incluidas

1. Panel principal
- Titlebar HUD con metricas p95/STT/API.
- Sidebar de modos activos con transicion `layoutId="modeGlow"`.
- Barra de audio con toggles SYS/MIC, waveform animado y timer MM:SS.
- Conversacion con burbujas ARIA/AUDIO, copy on hover, render de `**bold**` y `codigo`.
- Input multilinea: Enter envia, Shift+Enter salto de linea.

2. Vista Overlay
- Fondo estilo escritorio (simulacion) + grid cyber.
- Barra de control flotante superior con escuchando/detener, SYS/MIC, posicion, ancho y opacidad.
- Chat lateral anclable izquierda/derecha, minimizable a pill flotante.
- Thinking indicator con loader y dots animados.
- Typewriter para respuestas ARIA (12ms por caracter).

## Simulacion en vivo

Al presionar Escuchar:

1. Limpia mensajes.
2. Inserta mensaje AUDIO.
3. Muestra `ARIA procesando...`.
4. Escribe respuesta ARIA con typewriter.
5. Repite por 3 pares de conversacion segun el modo activo.

## Integracion con API real

La UI ya esta conectada al backend local de ARIA (mismos endpoints del cliente .NET):

- `GET /health`
- `GET /sessions`
- `POST /sessions/import` (cuando hay bundle disponible en modo desktop)
- `POST /sessions/bootstrap`
- `GET /sessions/{sessionId}/conversations`
- `POST /sessions/{sessionId}/conversation/new`
- `POST /sessions/{sessionId}/message`
- `POST /sessions/{sessionId}/message/stream` (preferido para mostrar primer token antes)

Documentacion oficial del API local:
- Swagger UI: http://127.0.0.1:8010/docs
- ReDoc: http://127.0.0.1:8010/redoc
- OpenAPI JSON: http://127.0.0.1:8010/openapi.json

Comportamiento:

1. Al iniciar, intenta resolver sesion activa (listado -> import -> bootstrap).
2. El envio de turnos usa `POST /sessions/{sessionId}/message/stream` por defecto.
3. Si `/message/stream` no existe, el cliente hace fallback automatico a `POST /sessions/{sessionId}/message`.
4. Si falla API, hace fallback controlado a respuesta simulada.

## Captura de audio real (Electron)

En modo `dev:electron`, el boton `Escuchar` ya no depende solo de simulacion:

1. Captura audio real del sistema (`SYS`) y/o microfono (`MIC`) segun toggles.
2. Detecta turnos por energia + silencio (`Audio.SpeechDbThreshold`, `Audio.SilenceToCloseMs`, `Audio.MinTurnDurationMs`, `Audio.MaxTurnSeconds`).
3. Convierte el turno a WAV 16k mono.
4. Transcribe por motor configurado:
	- `WhisperLocal`: ejecuta `whisper-cli.exe` con modelo local.
	- `OpenAiCompatible`: envia multipart a `Transcription.BaseUrl + Endpoint`.
5. Normaliza transcript y lo envia a `/sessions/{sessionId}/message/stream` (o `/message` por fallback).

Notas:

- En `dev:web`, la escucha sigue con secuencia simulada (sin bridge desktop).
- Acepta permisos de captura de pantalla/audio para `SYS` y de microfono para `MIC`.

La configuracion se toma de `src/AIAssistant.ClientApp/appsettings.json` cuando corres en Electron.

## Comandos

```bash
npm install
npm run dev
```

Dev desktop (Electron + Vite):

```bash
npm run dev:electron
```

Build de produccion:

```bash
npm run build
```

Build desktop:

```bash
npm run build:electron
```

Lint:

```bash
npm run lint
```
