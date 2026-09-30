# VAULT_INTEGRATION.md — Herramientas del vault de aprendizaje para el agente

> **Documento de handoff** generado desde el proyecto `udemy-subtitle-bridge`
> (ver allá: `docs/obsidian-integration.md`, con el mismo contrato).
> Objetivo: que el agente (backend FastAPI en `127.0.0.1:8010`) pueda **leer y
> escribir el vault de Obsidian** del usuario para destilar conceptos, responder
> "¿qué aprendí esta semana de X?" y hacer quiz por voz con las sesiones reales.

## 1. Contexto: qué es el vault y quién escribe qué

El usuario mantiene un vault de Obsidian en `D:\Obsidian\Dev Courses` con este
esquema (contrato completo en `CLAUDE.md` / `AGENTS.md` del vault — son espejos):

```
Dev Courses/
├── raw/<fuente>/<curso>/      ← material cruto INMUTABLE (solo lectura para agentes)
├── cursos/<curso>.md          ← MOC por curso (índice Dataview de sus sesiones)
├── wiki/fuentes/              ← 1 nota por sesión de estudio (creada por la extensión Chrome)
├── wiki/conceptos/            ← destilado multi-curso (aquí escribe el agente)
├── wiki/entidades/            ← tecnologías/personas (aquí escribe el agente)
├── wiki/sintesis/             ← análisis que cruzan fuentes (aquí escribe el agente)
├── index.md                   ← catálogo (el agente lo actualiza)
├── log.md                     ← registro append-only (el agente añade entradas)
└── plantillas/                ← formatos de referencia
```

- La extensión Chrome "Udemy Subtitle Bridge" crea las notas de sesión vía
  `obsidian://new` (ya funcionando). Campos clave del frontmatter de sesión:
  `type: sesion`, `course: <slug>`, `lesson`, `date`, `objective`,
  `relevance_score`, `source_url`.
- Reglas de oro: **nunca modificar `raw/`**, filenames kebab-case sin tildes,
  toda operación se registra en `log.md`, leer antes de escribir.

## 2. Decisión de transporte: acceso directo a disco (recomendado)

**Acceso directo a disco es suficiente y es lo mejor para este setup**: backend
y vault en la misma máquina, contenido texto plano, y Obsidian detecta cambios
externos por watch de carpeta (no hace falta notificarle nada).

Usar el plugin **Local REST API** de Obsidian solo si en el futuro el backend
corre sandboxeado sin filesystem o en otra máquina. No implementa nada ahora.

## 3. Herramientas a añadir al TOOLS_SPEC

Añadir estas dos definiciones a `docs/TOOLS_SPEC.md` (mismo formato
function-calling que las existentes):

```json
[
  {
    "type": "function",
    "function": {
      "name": "search_learning_vault",
      "description": "Busca en el vault de aprendizaje del usuario (sesiones de cursos, conceptos, entidades, síntesis). Úsala para responder '¿qué aprendí esta semana de X?', preparar quizzes con las sesiones reales, y detectar conceptos mencionados que aún no tienen página.",
      "parameters": {
        "type": "object",
        "properties": {
          "query": { "type": "string", "description": "Término o pregunta a buscar en el contenido de las notas" },
          "scope": { "type": "string", "enum": ["todo", "sesiones", "conceptos", "entidades", "sintesis", "cursos"], "description": "Dónde buscar; 'sesiones' = wiki/fuentes con type: sesion" },
          "course": { "type": "string", "description": "Slug del curso para filtrar (opcional, ej: java-programming-bootcamp-spring-boot-rest-apis)" },
          "since_date": { "type": "string", "description": "Fecha ISO inicial YYYY-MM-DD (opcional, filtra por frontmatter date)" }
        },
        "required": ["query"]
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "write_vault_note",
      "description": "Crea o actualiza una nota del vault de aprendizaje siguiendo el esquema (concepto, entidad, síntesis o actualización de MOC). Nunca escribe en raw/. Registra la operación en log.md del vault.",
      "parameters": {
        "type": "object",
        "properties": {
          "path": { "type": "string", "description": "Ruta relativa al vault, ej: wiki/conceptos/jit-compilacion.md" },
          "markdown": { "type": "string", "description": "Contenido completo de la nota con frontmatter YAML válido según CLAUDE.md del vault" },
          "log_entry": { "type": "string", "description": "Detalle de la operación para log.md" }
        },
        "required": ["path", "markdown"]
      }
    }
  }
]
```

## 4. Plan de implementación (backend FastAPI)

### 4.1 Configuración

En la configuración del backend (donde vivan los settings del servicio 8010):

```python
VAULT_ROOT = "D:/Obsidian/Dev Courses"   # hacer configurable por el usuario
```

### 4.2 Módulo `vault_tools.py` (nuevo, junto al resto de tools del backend)

```python
# Pseudoesqueleto — adaptar al registry de tools existente
import os, re, datetime

VAULT_ROOT = settings.vault_root  # D:/Obsidian/Dev Courses
ALLOWED_PREFIXES = ("wiki/", "cursos/")          # write_vault_note solo aquí
FRONTMATTER_RE = re.compile(r"^---\n.*?\n---\n", re.DOTALL)
DATE_RE = re.compile(r"^date:\s*(\d{4}-\d{2}-\d{2})", re.MULTILINE)

def _safe_join(rel_path: str) -> str:
    # valida prefijo permitido y resuelve dentro de VAULT_ROOT (anti path traversal)
    normalized = os.path.normpath(rel_path).replace("\\", "/")
    if not normalized.startswith(ALLOWED_PREFIXES):
        raise ValueError(f"Solo se escribe en {ALLOWED_PREFIXES} — nunca en raw/")
    full = os.path.join(VAULT_ROOT, normalized)
    if not os.path.abspath(full).startswith(os.path.abspath(VAULT_ROOT)):
        raise ValueError("Ruta fuera del vault")
    return full

def search_learning_vault(query: str, scope: str = "todo", course: str | None = None,
                          since_date: str | None = None) -> dict:
    folders = {
        "sesiones": ["wiki/fuentes"], "conceptos": ["wiki/conceptos"],
        "entidades": ["wiki/entidades"], "sintesis": ["wiki/sintesis"],
        "cursos": ["cursos"], "todo": ["wiki", "cursos"],
    }.get(scope, ["wiki", "cursos"])
    results = []
    q = query.lower()
    for folder in folders:
        base = os.path.join(VAULT_ROOT, folder)
        for root, _dirs, files in os.walk(base):
            for f in files:
                if not f.endswith(".md"):
                    continue
                path = os.path.join(root, f)
                text = open(path, encoding="utf-8").read()
                if course and f"course: {course}" not in text:
                    continue
                if since_date:
                    m = DATE_RE.search(text)
                    if not m or m.group(1) < since_date:
                        continue
                if q in text.lower():
                    i = text.lower().index(q)
                    excerpt = text[max(0, i - 120): i + 280].replace("\n", " ")
                    results.append({"path": os.path.relpath(path, VAULT_ROOT), "excerpt": excerpt})
    return {"count": len(results), "results": results[:20]}

def write_vault_note(path: str, markdown: str, log_entry: str | None = None) -> dict:
    if not FRONTMATTER_RE.match(markdown):
        raise ValueError("La nota debe llevar frontmatter YAML según CLAUDE.md del vault")
    full = _safe_join(path)
    existed = os.path.exists(full)
    if existed:
        # regla del vault: leer antes de escribir — el LLM debe haberla leído
        # vía search_learning_vault; aquí solo guardamos copia de seguridad
        backup = full + ".bak"
        os.replace(full, backup)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    open(full, "w", encoding="utf-8", newline="\n").write(markdown)
    if log_entry:
        today = datetime.date.today().isoformat()
        with open(os.path.join(VAULT_ROOT, "log.md"), "a", encoding="utf-8") as log:
            log.write(f"\n## [{today}] ingest | {log_entry}\n")
    return {"ok": True, "path": path, "updated": existed}
```

### 4.3 Registro en el agente

- Añadir las dos definiciones JSON de la sección 3 al `TOOLS_SPEC` que el
  backend entrega al LLM.
- Mapear `name` → handler (`search_learning_vault` / `write_vault_note`) en el
  dispatcher de function-calling existente (mismo mecanismo que
  `log_episodic_memory`, `update_user_preference`, `search_forensic_store`).

### 4.4 Flujo "destilar sesiones" (la operación principal)

El procedimiento completo ya está especificado en el vault:
`.claude/skills/llm-wiki/SKILL.md` → **Operación 7: DESTILAR SESIONES DE
CURSOS**. Resumen para el backend:

1. `search_learning_vault(query="<cualquier cosa>", scope="sesiones")` para
   listar sesiones; comparar contra `log.md` para saber cuáles faltan destilar.
2. Leer cada sesión nueva; proponer conceptos/entidades (nombre kebab-case,
   sesiones que los mencionan, contradicciones).
3. **Supervisado**: presentar la propuesta al usuario y esperar confirmación.
4. Al confirmar: `write_vault_note` por cada página (crea o actualiza
   sumando `source_count` y la fuente), actualizar el MOC del curso
   (`cursos/<curso>.md`, sección "Conceptos del curso"), registrar en `log.md`.

### 4.5 Extensiones futuras (opcional, este orden)

1. **Quiz por voz**: en `/sessions/{id}/message`, cuando el usuario pida repaso,
   usar `search_learning_vault` sobre las sesiones de los últimos 7 días y
   preguntar con las secciones "Preguntas de calibración" (ya vienen con pista
   y respuesta ideal).
2. **Destilado programado**: tarea periódica del backend (cron) que ejecute el
   paso 1 y notifique "hay N sesiones por destilar" — siempre con
   confirmación del usuario antes de escribir.
3. **Síntesis entre cursos**: cuando un concepto acumule 2+ fuentes, sugerir
   una página en `wiki/sintesis/`.

## 5. Criterios de aceptación

- [ ] `search_learning_vault("portabilidad", scope="sesiones")` encuentra la
      sesión de ejemplo del curso Java con su extracto.
- [ ] `write_vault_note` rechaza rutas fuera de `wiki/` y `cursos/`
      (incluido `raw/` y path traversal `../`).
- [ ] `write_vault_note` rechaza notas sin frontmatter.
- [ ] Tras escribir, la nota aparece en Obsidian sin reiniciar nada y
      `log.md` tiene la entrada con fecha.
- [ ] El agente responde "¿qué aprendí esta semana de Java?" citando las
      sesiones por `[[wikilink]]`.
- [ ] El flujo de destilado pide confirmación antes de escribir (supervisado).

## 6. Referencias

- Contrato completo de la extensión: `udemy-subtitle-bridge/docs/obsidian-integration.md`
- Esquema del vault: `D:/Obsidian/Dev Courses/CLAUDE.md` (espejo en `AGENTS.md`)
- Manual de usuario del sistema: `D:/Obsidian/Dev Courses/propuesta-integracion-udemy-obsidian.md`
- Skill de destilado: `D:/Obsidian/Dev Courses/.claude/skills/llm-wiki/SKILL.md` (Operación 7)
