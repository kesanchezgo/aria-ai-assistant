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
