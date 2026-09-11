# Setup and Operations Guide (HOCMA / memoria cognitiva)

Guía operativa verificada del motor de memoria implementado en
`src/aria-redesign/electron/memory/`. Corrige la versión original de la
especificación (dos falsedades documentadas en `REVIEW_HOCMA.md`).

## 1. Requisitos Previos
* **Runtime:** Node.js v24+ (verificado con 24.11.1).
* **NO se requiere compilador C/C++:** `sqlite-vec` distribuye extensiones
  precompiladas y `better-sqlite3` trae binarios para Node 24 y Electron.
* **Embeddings:** `@huggingface/transformers` (ONNX Runtime) con el modelo
  cuantizado `Xenova/all-MiniLM-L6-v2` (384 dims, 100% CPU local, cero APIs).

## 2. Instalación
```bash
cd src/aria-redesign
npm install
```

## 3. Inicialización de Datos
No hay que ejecutar DDL a mano: `openDatabase()` crea `~/.aria/data/aria.db`,
carga la extensión `sqlite-vec` y aplica migraciones versionadas
(`PRAGMA user_version`). Para una ruta alternativa:

```bash
export ARIA_DB_PATH=/ruta/a/aria.db        # opcional
export ARIA_IDENTITY_PATH=/ruta/kernel.md  # opcional
```

El modelo de embeddings se descarga en el primer uso y queda cacheado en
`~/.aria/models`.

## 4. Verificación
```bash
cd src/aria-redesign
npm run test:memory        # 9 pruebas de integración del motor
npm run smoke:embeddings   # descarga el modelo ONNX y valida similitud
```

## 5. Claves y secretos
* Ninguna clave vive en el repositorio. La clave de Scopus se lee de la
  variable de entorno `ARIA_SCOPUS_API_KEY` (o de un archivo en `~/.aria/secrets/`).
* La API key de chat se guarda con Electron `safeStorage`
  (`<userData>/chat-api-key.bin`); el renderer solo recibe `hasApiKey`.

## 6. Notas de integración (F3)
* El motor pertenece al proceso main (`electron/memory/`, cubierto por
  `tsconfig.node.json`); el renderer nunca accede a la base de datos.
* En builds de producción copiar `identity-kernel.es.md` junto al bundle main
  (o apuntar `ARIA_IDENTITY_PATH` a un recurso de userData).
* Para Electron se añadirá `electron-rebuild` si el binario de
  `better-sqlite3` no coincide con el ABI de Electron 41.
