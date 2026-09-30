# REDISEÑO ESTRUCTURAL DE UI/UX: DE CHAT CONVENCIONAL A CONSOLA COGNITIVA TÁCTICA (JARVIS STYLE)

Actúa como Diseñador UI/UX Principal y Arquitecto Frontend (React, TypeScript, Tailwind CSS, Framer Motion).
El backend y la memoria (HOCMA v6) están finalizados y verificados. Ahora transformaremos la interfaz gráfica de `src/aria-redesign` para erradicar el paradigma de "burbujas de mensajería genéricas" y convertir la app en una consola de inteligencia personal sobria, minimalista, táctica y moderna (estilo JARVIS/KIVA).

Revisa a fondo el repositorio actual y ejecuta las siguientes 4 fases de transformación:

---

### FASE 1: AVATAR REACTIVO MINIMALISTA (`src/app/components/CognitiveCore.tsx`)
Implementa un componente visual interactivo para representar la presencia viva de Kiva:
1. **Diseño Visual:**
   - Geometría pura: Anillo orbital concéntrico ultrafino (1px) con núcleo central de gradiente frío (titanio / cian apagado `#38BDF8` / obsidiana `#090A0C`).
   - Cero renders pesados en WebGL/Three.js; debe ser puramente SVG/Canvas optimizado o Framer Motion para mantener 60 FPS sin consumo térmico.
2. **Estados Reactivos:**
   - `IDLE`: Pulsación armónica lenta (respiración profunda a 0.2 Hz).
   - `LISTENING` (STT activo): Los arcos reaccionan a la amplitud del micrófono capturada por Web Audio API (`AnalyserNode`).
   - `THINKING` (L2/L3 retrieval en curso): Rotación orbital sutil y aceleración de partículas periféricas.
   - `SPEAKING` (Voz activa / TTS reproduciendo): Ondas concéntricas que modulan su radio en sincronía con el stream de audio del servicio de voz (`8020`).
3. **Ubicación:**
   - En `MainWindow`: En la cabecera superior central o lateral como monitor de estado.
   - En `Overlay`: Como icono central minimizable que se expande durante la interacción.

---

### FASE 2: STREAM TIPOGRÁFICO EDITORIAL (ELIMINACIÓN DE BURBUJAS)
Modifica el renderizado de la conversación en `src/app/components/MainWindow.tsx` (o crea `ConversationFeed.tsx` y `MessageStreamItem.tsx`):
1. **Erradicación de Burbujas:**
   - Elimina los contenedores con bordes redondeados masivos (`bg-slate-800 rounded-2xl`).
   - La conversación debe fluir como un documento técnico continuo: ancho centralizado `max-w-3xl mx-auto`, separadores milimétricos sub-píxel (`border-b border-white/[0.04]`) y espacio de lectura respirado (`py-6`).
2. **Jerarquía Visual y Tipografía:**
   - Mensaje del Usuario: Tipografía sobria en gris titanio (`text-zinc-400 text-[14px]`), precedida por un micro-badge discreto `[OPERATOR: owner]`.
   - Respuesta de Kiva: Tipografía de lectura óptima (`text-zinc-100 text-[15px] leading-relaxed`), con renderizado Markdown estricto.
3. **Inspector Cognitivo Colapsable (Memory Footprint):**
   - En la cabecera de cada respuesta de Kiva, incluye un micro-panel colapsable ultradiscreto:
     `[● L2: 2 memorias · L1: activo · Trust: 1.0]`
   - Al expandirse mediante hover o clic, muestra en fuente monoespaciada pequeña (`text-[11px] font-mono text-zinc-500`) las referencias causales y memorias que fundamentaron el turno, sin interrumpir la lectura.
4. **Bloques de Código de Alta Precisión:**
   - Fondo `#0D0E12` con borde `1px solid rgba(255,255,255,0.06)`.
   - Header del snippet con etiqueta de lenguaje en mayúsculas monoespaciada (`TS`, `JAVA`, `BASH`), botón de copiado con feedback visual táctico ("COPIED") y numeración de líneas que no interfiera en el portapapeles.

---

### FASE 3: OMNIBAR TÁCTICA FLOTANTE (`src/app/components/TacticalOmnibar.tsx`)
Reemplaza el área de input convencional inferior:
1. **Estructura Flotante (Estilo Raycast/Alfred):**
   - Contenedor suspendido sobre el fondo con `backdrop-blur-xl bg-zinc-950/80 border border-white/[0.08] shadow-2xl rounded-xl`.
   - Atajo de teclado global `Ctrl + K` (o `Cmd + K`) para enfocar el prompt desde cualquier parte.
2. **Controles Integrados:**
   - Prompt multilínea expansivo con `textarea` auto-resizable.
   - Micro-indicador del operador actual (`owner` / `family: Mateo` / `stranger`) con selector contextual rápido.
   - Indicador de micrófono integrado: Cuando el STT está activo, muestra micro-barras de espectro dinámicas en lugar de un botón tosco de grabación.
   - Botón de envío minimalista que cambia a indicador de estado durante el procesamiento.

---

### FASE 4: PALETA "CORE OBSIDIAN" Y PULIDO DEL HUD OVERLAY
1. **Unificación del Sistema de Color:**
   - Centraliza la estética en una paleta "Core Obsidian":
     * Canvas de fondo: `#08090A`
     * Superficie de paneles y cards: `#0F1115`
     * Bordes y divisores: `rgba(255, 255, 255, 0.06)`
     * Acento funcional: `#38BDF8` (Sky) para estados activos y `#F59E0B` (Ámbar) para advertencias o bloqueos de inmutabilidad.
2. **Rediseño del Overlay (`Overlay.tsx`):**
   - Ventana frameless con bordes suaves, sombra profunda y `backdrop-blur-2xl`.
   - Modo HUD compacto: muestra únicamente el avatar `CognitiveCore` y la última directriz o síntesis de Kiva, optimizado para convivir flotando junto al IDE.

---

### ENTREGABLES:
1. Componente `CognitiveCore.tsx` integrado con bindings a los estados de voz (STT/TTS).
2. Refactorización de la vista principal sustituyendo burbujas por el feed editorial.
3. Componente `TacticalOmnibar.tsx` funcional con atajos.
4. Verificación de que `npm run build` y `npm run build:electron` continúen compilando con código 0.