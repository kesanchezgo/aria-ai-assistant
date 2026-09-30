# IMPLEMENTACIÓN INTEGRAL DEL SISTEMA VISUAL KIVA (MOCKUP FIGMA A PRODUCCIÓN)

Actúa como Ingeniero Frontend Principal y Diseñador UI/UX (React, TypeScript, Tailwind CSS, Framer Motion).
El mock de Figma para la consola táctica KIVA/HOCMA ha sido auditado y aprobado. Debes implementar con exactitud milimétrica la interfaz presentada en los frames de Figma dentro del proyecto `src/aria-redesign`.

Revisa el repositorio y ejecuta las siguientes fases de desarrollo:

> **PRINCIPIO RECTOR — Un solo gemelo cognitivo, cero pestañas rígidas.**
> KIVA NO es un ChatGPT con modos que la parten en pedazos. Es una única identidad continua (`IDENTITY.md`) que **detecta el dominio automáticamente** (`detectRegisterDomain` en `orchestrator.ts`).
> - Los antiguos "modos" (code/interview/english…) son ahora **Lentes de Enfoque** opcionales: directivas breves que *enfocan* a KIVA sin sustituir su ADN. Por defecto KIVA corre en **AUTO** (adaptativo) y el operador solo fija una lente cuando quiere forzar un registro.
> - L1 (contexto de trabajo) se aísla por **`project_id`**, no por modo.
> - Las **sesiones** del drawer son una **bitácora cronológica** (capítulos del día), no chats paralelos: la mente (L2) es única y la memoria RRF abarca todos los capítulos.

---

### FASE 1: TOKENS DE DISEÑO & SISTEMA DE COLOR (CORE OBSIDIAN)
Asegura en `src/aria-redesign/src/app/themes.ts` e `index.css` los tokens exactos del Frame 5 de Figma:
1. **Colores Base:**
   - Canvas de fondo: `#08090A`
   - Superficie de paneles y modales: `#0F1115`
   - Bordes sub-píxel: `1px solid rgba(255, 255, 255, 0.06)`
2. **Escala de Grises (Ink):**
   - `ink-100`: `#F4F4F5` (Texto principal / editorial)
   - `ink-400`: `#ADADB6` (Texto secundario / prompt usuario)
   - `ink-600`: `#7C7C86` (Metadatos, etiquetas de estado y números de línea)
3. **Acentos Funcionales:**
   - Cian activo: `#38BDF8`
   - Esmeralda (Listening): `#10B981`
   - Ámbar (Thinking / Seguridad): `#F59E0B`
4. **Tipografía:**
   - Editorial: `Geist Sans`, `Inter` o `SF Pro` a `15px` con `leading-relaxed`.
   - Metadatos y código: `JetBrains Mono` o `Geist Mono` a `11px` con tracking amplio.

---

### FASE 2: EL NÚCLEO COGNITIVO REACTIVO (`CognitiveCore.tsx`)
Replica el avatar geométrico orbital SVG del Frame 5 con soporte a 4 estados dinámicos:
- **IDLE:** Anillos concéntricos cian (`#38BDF8`), esfera central obsidiana/titanio con pulso suave a 0.2 Hz.
- **LISTENING:** Anillos esmeralda (`#10B981`), arcos fragmentados modulando su radio mediante `AnalyserNode` del micrófono.
- **THINKING:** Esfera y órbitas en ámbar (`#F59E0B`) con rotación angular acelerada.
- **SPEAKING:** Ondas concéntricas expansivas sincronizadas con el stream de audio TTS.
- **Comportamiento en Layout:**
  - En estado inicial (cero mensajes): Centrado absoluto en el viewport (160px de diámetro), con subtítulos:
    `KIVA // COGNITIVE TWIN v6`
    `CORE OPERATIONAL · MEMORY 121 PASS · ISOLATION dual-tenant`
  - Al recibir o enviar el primer mensaje: Transición animada (Framer Motion) hacia la barra superior izquierda, reduciéndose a 28px.

---

### FASE 3: STREAM EDITORIAL Y BLOQUES DE CÓDIGO (FRAME 4)
Refactoriza `MessageStreamItem.tsx` y `ConversationFeed.tsx`:
1. **Cero Burbujas:** El contenido se proyecta directamente sobre el canvas negro en un contenedor centrado (`max-w-3xl mx-auto py-4`).
2. **Turno de Usuario:**
   - Prefijo monoespaciado: `❯ [OWNER]` en color `ink-400`.
   - Texto en `ink-100` con espaciado natural.
3. **Turno de Kiva:**
   - Micro-badge colapsable en cabecera:
     `[● L2: Causal Link · Trust: 1.0 · Latency: 3.4ms ▾]`
     (Al hacer clic, despliega un contenedor monoespaciado con IDs y fuentes de memoria).
   - Citas destacadas: `border-l-2 border-sky-500/50 pl-4 italic text-zinc-300 my-3`.
4. **Bloques de Código de Alta Precisión:**
   - Contenedor con fondo `#0B0D11` y borde sub-píxel `border-white/[0.06]`.
   - Barra superior con etiqueta de lenguaje monoespaciada (`TS`, `JAVA`, `SQL`) a la izquierda y botón `[COPY]` a la derecha (cambia a `COPIED` por 2 segundos).
   - Gutter izquierdo con números de línea no seleccionables (`user-select: none`).

---

### FASE 4: OMNIBAR FLOTANTE TÁCTICA (`TacticalOmnibar.tsx`)
1. **Estructura:** Suspendida a `bottom-6`, centrada (`max-w-3xl w-full mx-auto`), con `backdrop-blur-2xl bg-zinc-950/80 border border-white/[0.08] rounded-2xl shadow-2xl p-2.5`.
2. **Elementos Internos:**
   - Izquierda: Badge de operador activo (`● owner`).
   - Centro: Textarea elástica multilínea sin focus rings toscos, placeholder: `"Consulta al gemelo cognitivo..."`.
   - Derecha:
     * Pastilla de atajo: `[^K]` con listener global en `window` (`Ctrl+K` y `Cmd+K` con `e.preventDefault()`).
     * Controles de audio: Botones `[SYS]` y `[MIC]` (conmuta el modo de escucha continua).
     * Botón de envío: Botón circular con flecha de transmisión.

---

### FASE 5: DRAWER LATERAL DE SESIONES (`SessionDrawer.tsx` - FRAME 7)
Implementa el panel deslizante `MEMORY // SESSIONS`:
1. **Comportamiento:** Panel flotante `slide-over` lateral izquierdo con `backdrop-blur-xl bg-[#090A0C]/95 border-r border-white/[0.06] w-80 z-50`. Se abre mediante el botón táctico en la barra superior y se cierra con `Esc` o clic fuera.
2. **Bitácora de Capítulos (no chats paralelos):**
   - El drawer es un **historial cronológico** de una sola mente continua. Los capítulos se agrupan por día (`HOY`, `AYER`, `15 SEP`) y se etiquetan por **proyecto** (`project` aísla L1), con un punto de acento que indica el **registro dominante** detectado (`domain`) — no un "modo" bajo el que viviera el hilo.
   - Selector visual del capítulo activo con punto azul/cian.
   - Abrir un capítulo solo **enfoca la pantalla** (limpia el lienzo visual). KIVA no cambia de identidad ni de "modo": sigue siendo una sola mente y su **memoria (L2) abarca toda la bitácora**, sin importar el capítulo abierto. No hay `[KIVA] <label>` que titule ninguna ventana remota — no existen pestañas rígidas.
   - **Filtro Dual-Tenant Obligatorio:** La bitácora debe filtrarse estrictamente por el `active_operator`. Un operador secundario (`family` o `stranger`) nunca debe ver los capítulos del `owner`.
3. **Pie del Drawer:** Botón fijo `+ NUEVO CAPÍTULO` con borde cian tenue que abre un capítulo nuevo (resetea el lienzo visual $L_0$) sin purgar la memoria continua — la bitácora y L2 persisten.

---

### FASE 6: ESCUCHA AMBIENTAL & COPILOTO EN VIVO (`LiveAssist.tsx`)
El diferenciador de KIVA frente a un chatbot: escucha una conversación y ayuda a responder en tiempo real, como una persona real. El comportamiento de escucha depende del modo activo:
1. **Comportamiento por modo (`Mode.listen`):**
   - `assist` (Entrevista, Reunión): capta al interlocutor vía audio del sistema (`SYS`), transcribe en vivo y **redacta proactivamente** la respuesta/action-items que el operador puede decir — antes de que escriba nada.
   - `coach` (Inglés): capta al operador (`MIC`) y devuelve una corrección (`Fix: …`).
   - `dictate` (Code, Debug, Escritura, General): dictado plano hacia el composer, sin sugerencia proactiva.
2. **Fuentes de audio:** los toggles `[SYS]` (audio del sistema → interlocutor) y `[MIC]` (micrófono → operador) del omnibar controlan qué se capta. `assist` requiere `SYS`; `coach` requiere `MIC`.
3. **Superficie Live Assist:** tarjeta flotante sobre el omnibar (y zona de foco del HUD) con: etiqueta del comportamiento + modo, transcripción en vivo del interlocutor con cursor de captura, y la respuesta sugerida en bloque con borde-l acentuado. Acciones `USAR` (vuelca la sugerencia al composer) y `DESCARTAR`.
4. **Ciclo:** `listening` → transcripción progresiva → `thinking` (redactando) → `speaking` (sugerencia lista). Debe honrar `prefers-reduced-motion`.

---

### VERIFICACIÓN TÉCNICA OBLIGATORIA
1. `npm run build` debe compilar en verde (código 0).
2. `npm run build:electron` debe empaquetar main, preload y renderer sin errores.
3. `npm run test:memory` debe mantenerse en 121/121 PASS sin regresiones en el motor HOCMA.