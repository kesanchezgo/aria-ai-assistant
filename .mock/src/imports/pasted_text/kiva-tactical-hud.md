# IMPLEMENTACIÓN MAESTRA DE FRONTEND: KIVA TACTICAL HUD CON MEMORIA UNIFICADA HOCMA v6

Actúa como Ingeniero de Software Principal y Arquitecto Frontend (Electron, React, TypeScript, Tailwind CSS, Framer Motion).
Vamos a implementar la consola táctica de Figma en `src/aria-redesign`.
REGLA CRÍTICA: NO destruyas el motor de memoria HOCMA v6 (121/121 tests pass), ni los bridges de runtime, ni el aislamiento multi-tenant. Lo que vamos a hacer es unificar la experiencia erradicando las "pestañas rígidas estilo ChatGPT" y conectando las sesiones de Figma a la memoria viva.

Revisa el repositorio y ejecuta las siguientes directivas paso a paso:

---

### 1. Unificación de Mente y Lentes de Enfoque (`promptPolicy.ts` & `MainWindow.tsx`)
1. **Erradicación de Pestañas Rígidas:**
   - Elimina la botonera fija de modos en el layout principal. Kiva es un único gemelo cognitivo continuo.
   - En su lugar, el backend utiliza `detectRegisterDomain()` en `orchestrator.ts` para adaptar el formato de respuesta automáticamente.
2. **Lentes de Enfoque Opcionales (`Focus Directives`):**
   - Integra un selector contextual en el Top HUD Bar: `[FOCUS: AUTO ▾]`.
   - Las personalizaciones de `ModePresetManagerModal.tsx` se preservan, pero actúan como directivas de enfoque añadidas al System Prompt:
     * Si seleccionas `Interview`, Kiva mantiene su personalidad (`IDENTITY.md`), pero asume el rol de entrevistador riguroso.
     * Si seleccionas `English`, audita gramática y términos técnicos en inglés sin perder sus recuerdos de backend.
     * En `Auto`, responde puramente desde el ADN de Kiva.

---

### 2. Drawer Lateral de Sesiones Táctico (`src/app/components/SessionDrawer.tsx`)
1. **Componente:**
   - Panel `slide-over` lateral izquierdo con `backdrop-blur-2xl bg-[#08090A]/95 border-r border-white/[0.06] w-80 z-50`.
   - Se abre mediante el botón táctico en el Top HUD (`[≡ SESSIONS]`), se cierra con `Esc` o clic en el backdrop.
2. **Alimentación de Datos (`modeConversations.ts`):**
   - El drawer lista las sesiones de trabajo activas guardadas.
   - Cada tarjeta de sesión muestra: Título generado, hora/fecha y conteo de turnos (`14:02 · 12 TURNS`).
   - Botón `+ NEW SESSION`: Limpia el hilo de conversación en pantalla ($L_0$) y el contexto temporal de trabajo ($L_1$), pero NO borra la memoria global de Kiva ($L_2$). Kiva recordará decisiones pasadas si se le pregunta.
3. **Aislamiento Multi-Tenant Estricto:**
   - El drawer debe filtrar obligatoriamente por el `active_operator`. Si el operador es `family` o `stranger`, solo lista sesiones creadas por ese operador. Las sesiones privadas del `owner` permanecen ocultas.

---

### 3. El Núcleo Geométrico Orbital (`src/app/components/CognitiveCore.tsx`)
1. **Diseño SVG Vectorial (Frame 5 de Figma):**
   - 4 estados reactivos puros sin WebGL:
     * `IDLE`: Anillos concéntricos ultrafinos (1px) en cian `#38BDF8`, esfera central titanio, pulso de 0.2 Hz.
     * `LISTENING`: Anillos en esmeralda `#10B981`, arcos orbitales fragmentados modulando amplitud con `AnalyserNode`.
     * `THINKING`: Anillos en ámbar `#F59E0B` con rotación angular acelerada.
     * `SPEAKING`: Ondas concéntricas expansivas sincronizadas con el flujo de audio de TTS (`8020`).
2. **Transición Cinemática:**
   - Estado Zero (sin mensajes): Centrado en el viewport (160px de diámetro), con textos:
     `KIVA // COGNITIVE TWIN v6`
     `CORE OPERATIONAL · MEMORY 121 PASS · ISOLATION dual-tenant`
   - Con conversación activa: Transición fluida con Framer Motion hacia la cabecera superior izquierda (28px de diámetro), liberando la pantalla.

---

### 4. Stream Editorial de Mensajes (`MessageStreamItem.tsx` & `ConversationFeed.tsx`)
1. **Cero Cajas de Mensajería:** Texto proyectado directamente sobre `#08090A` en contenedor central `max-w-3xl mx-auto py-4`.
2. **Turno de Usuario:** Prefijo monoespaciado `> [OWNER]` (o `> [OPERATOR: nombre]`) en gris titanio (`ink-400`).
3. **Turno de Kiva:**
   - Micro-badge de memoria en cabecera:
     `[● L2: Causal Link · Trust: 1.0 · Latency: 3.4ms ▾]`
     (Al hacer clic, expande los IDs y fuentes de memoria sin tapar la pantalla).
   - Bloques de código de alta precisión: Fondo `#0B0D11`, borde `1px solid rgba(255,255,255,0.06)`, header con lenguaje (`JAVA`, `TS`), botón `[COPY]` y gutter de numeración no seleccionable.

---

### 5. Omnibar Flotante Táctica (`TacticalOmnibar.tsx`)
1. **Layout Flotante:** Suspendida a `bottom-6`, centrada (`max-w-3xl w-full mx-auto`), `bg-zinc-950/80 backdrop-blur-2xl border border-white/[0.08] rounded-2xl shadow-2xl p-2.5`.
2. **Controles:**
   - Izquierda: Badge con punto de estado del operador activo (`● owner`).
   - Centro: Textarea autoajustable con placeholder `"Consulta al gemelo cognitivo..."`.
   - Derecha:
     * Atajo de teclado: `[Ctrl+K]` con listener global en `window` con `e.preventDefault()`.
     * Pastillas de audio: `[SYS]` y `[MIC]`. Al pulsar `[MIC]`, alterna la captura de audio en vivo conectada al analizador del núcleo.
     * Botón de envío táctico circular con flecha de transmisión.

---

### 6. Configuración del Sistema (`SettingsPanel.tsx`)
- Replica la vista minimalista del Frame 6 de Figma (`SYSTEM // CONFIG`).
- Mantiene todos los bindings de backend existentes: endpoints de voz, configuración de modelos/proxy, selector de operador y el botón con doble confirmación de `REINICIAR MEMORIA DE FÁBRICA (v6)`.

---

### VERIFICACIÓN OBLIGATORIA
1. `npm run test:memory`: 121/121 tests PASS (cero regresiones en la memoria dual-tenant).
2. `npm run build`: Vite y TypeScript en PASS sin errores de tipado.
3. `npm run build:electron`: Compilación limpia de los procesos main, preload y renderer.