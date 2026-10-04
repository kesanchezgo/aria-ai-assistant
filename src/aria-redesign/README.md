# ARIA Redesign UI — KIVA Console

Rediseño visual completo de la consola de KIVA (gemelo cognitivo) sobre:

- React 19 + TypeScript
- Tailwind CSS v4 (tokens del tema en `styles/theme.css`)
- Motion (`motion/react`)
- Iconografía vectorial propia + `lucide-react` donde aplica

## Superficies incluidas

1. **Consola (panel principal)**
   - Status bar HUD: CORE / MEMORY / VOICE, lente de enfoque (AUTO + lentes), interlocutor con postura de confianza, y controles del sistema.
   - Campo ambiental: reticle giratorio, telemetría de margen (UPLINK/LAT/THRU - MEM/COH/CHRONO/TENANT), brackets y reglas de borde.
   - Estado vacío proactivo: tarjeta "Retomar" del último capítulo, seeds por lente, CTA de escucha.
   - Composer elástico con paleta de comandos (Ctrl+K), control de escucha por fuente (La sala / Tu voz / Ambas) y envío.
   - Drawer de sesiones (bitácora), inspector de memoria HOCMA, settings con IA del mock (12 secciones), gestor de lentes.
   - Boot ritual de arranque en frio, bienvenida de primera ejecución, coach marks, toasts y murmullos ambientales.

2. **Overlay / HUD**
   - Vista de referencia (web): panel HUD centrado idéntico al mock.
   - Modo transparente (Electron): el mismo panel flotando sobre el escritorio real con
     passthrough dinámico del mouse, modo fantasma (click-through total), arrastre del panel,
     anclaje, opacidad y escucha/chat/voz reales del runtime.

## Integración con KIVA

La UI está conectada al runtime de escritorio vía el puente `window.ariaDesktop`
(config, audio, transcripción, voz, memoria, overlay, sesión) y al backend local
(mismos endpoints del cliente). El estado de conexión, la sesión activa y la
memoria por operador (aislamiento dual-tenant) se reflejan en la UI.

## Desarrollo

- `npm run dev` — renderer en Vite (modo preview web, sin puente de escritorio).
- `npm run dev:electron` — aplicación Electron completa (panel + overlay).
- `npm run build` / `npm run build:electron` — builds de producción.
- `npm run test:memory` — suite de memoria bajo Electron-as-Node.

## Voz: provisioning on-demand

Los engines pesados (F5-TTS, Chatterbox, Kokoro) no viajan en el instalador.
Settings → VOICE · TTS → bloque **ENTORNO LOCAL** muestra el estado real de
cada engine (`LISTO` / `NO INSTALADO` / `INSTALANDO…` / `ENTORNO FALTANTE`) y
permite instalarlos con un click: el main process (`electron/main/voice-env.ts`)
resuelve el venv, sondea imports reales y hace `pip install` con progreso en
streaming. Ver `voice/README.md` para correr el servidor de Kokoro (8021).

## Contrato entre ventanas (consola ↔ HUD)

La consola (panel) y el HUD (overlay) son ventanas Electron separadas que
comparten origen; su sincronización es por eventos de storage + IPC:

- `aria-main-focus-lens-v1` — lente de enfoque (`auto` | id de lente). Ambas
  ventanas escriben y adoptan (el pill FOCUS y el popover del HUD quedan
  siempre de acuerdo).
- `aria-main-active-mode` — modo de prompt efectivo (ruteo real del backend).
- `aria:open-proactive-center` (IPC) — el radar del HUD restaura la ventana de
  consola y le ordena abrir el Centro Proactivo.
- `kiva-proactive-log` (localStorage) — bitácora proactiva compartida; el badge
  del radar del HUD lee el conteo real de pendientes.

## Principio de telemetría honesta

Ningún instrumento muestra números simulados: sin medición real los readouts
muestran STANDBY (`—`) y el valor real los sustituye en cuanto existe
(latencia del turno, t/s del stream, % de fiabilidad de sesión medido sobre
turnos exitosos/fallidos). Las animaciones del entorno son visuales, nunca
afirmaciones de datos.

## Verificación

Gates mínimos antes de cerrar cualquier cambio:

```bash
npx tsc --noEmit -p tsconfig.app.json   # renderer
npx tsc --noEmit -p tsconfig.node.json  # main + preload
npm run build                            # build de producción
npm run test:memory                      # 121 pruebas de HOCMA
```

El pipeline visual de verificación (capturas Playwright + diff contra el mock)
vive localmente en `.visual-compare/` y está ignorado por git.
