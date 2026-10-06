/**
 * Agent tools — definiciones + ejecución con auditoría en SQLite.
 * Cada herramienta que KIVA ejecuta queda registrada en tool_audit_log.
 */
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

export interface AgentToolDef {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
  riskTier: ToolRiskTier
}

export interface ToolAuditEntry {
  tool: string
  args: Record<string, unknown>
  result: string
  ok: boolean
  timestamp: string
  /** Micro-evento táctico para el stream (Tier 1: `[L1: Context Updated]`). */
  microEvent?: string
}

/** Matriz de riesgo: 0=read-only auto, 1=mutación con micro-evento,
 *  2=destructivo con confirmación nativa (doble autorización). */
export type ToolRiskTier = 0 | 1 | 2

/** Directorios permitidos para operaciones de archivos. */
async function isPathAllowed(path: string): Promise<boolean> {
  try {
    // realpath resuelve symlinks: un link dentro del proyecto que apunte
    // afuera se rechaza
    const real = await realpath(resolve(path))
    const root = await realpath(resolve(process.cwd()))
    return real.startsWith(root + sep) || real === root
  } catch {
    return false
  }
}

/** Definiciones OpenAI function-calling de las herramientas del agente. */
export function getAgentTools(): AgentToolDef[] {
  return [
    {
      type: 'function',
      function: {
        name: 'list_files',
        description: 'Lista los archivos y carpetas en un directorio del proyecto.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Ruta relativa del directorio (ej: src/lib, ., voice)' },
          },
          required: ['path'],
        },
      },
      riskTier: 0 as const,
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Lee el contenido de un archivo de texto del proyecto (máximo 3000 caracteres).',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Ruta relativa del archivo (ej: src/lib/sound.ts, package.json)' },
          },
          required: ['path'],
        },
      },
      riskTier: 0 as const,
    },
    {
      type: 'function',
      function: {
        name: 'memory_search',
        description: 'Busca en la memoria HOCMA de KIVA: episodios, compromisos, hechos y decisiones previas.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Texto a buscar en la memoria' },
          },
          required: ['query'],
        },
      },
      riskTier: 0 as const,
    },
    {
      type: 'function',
      function: {
        name: 'log_episodic_memory',
        description: 'Registra un episodio en la memoria L2 del usuario (decisiones, compromisos, preferencias). La memoria de un operador secundario nace confidencial.',
        parameters: {
          type: 'object',
          properties: {
            category: { type: 'string', description: 'architecture | bugfix | decision | commitment | preference | event' },
            summary: { type: 'string', description: 'Resumen del episodio en una frase' },
          },
          required: ['category', 'summary'],
        },
      },
      riskTier: 1 as const,
    },
    {
      type: 'function',
      function: {
        name: 'erase_episodic_memory',
        description: 'Borra UN episodio de memoria por id. Requiere confirmación explícita del usuario mediante diálogo nativo.',
        parameters: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Id del episodio a borrar' },
          },
          required: ['id'],
        },
      },
      riskTier: 2 as const,
    },
  ]
}

/** Extensiones legibles por la herramienta read_file. Allowlist: todo lo que
 *  no esté aquí (bases de datos, binarios, configs sin extensión tipo
 *  .git/config, .npmrc, id_rsa) queda bloqueado por defecto. */
const READABLE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.mdx',
  '.py', '.txt', '.css', '.scss', '.html', '.yml', '.yaml', '.toml',
  '.cfg', '.ini', '.sql', '.sh', '.bat', '.ps1', '.cs', '.java', '.xml',
  '.csv', '.log', '.svg',
])

/** Escaneo de secretos por CONTENIDO: un .txt/.json legible puede contener
 *  llaves reales. Patrones de alta confianza (falsos positivos improbables
 *  en código normal). El archivo se rechaza entero si hay match. */
const SECRET_CONTENT_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,          // PEM privadas
  /AKIA[0-9A-Z]{16}/,                                // AWS access key
  /xox[bpars]-[A-Za-z0-9-]{10,}/,                    // Slack tokens
  /gh[pousr]_[A-Za-z0-9]{30,}/,                      // GitHub tokens
  /AIza[0-9A-Za-z_-]{30,}/,                          // Google API keys
  /eyJhbGciOi[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+\./,  // JWT (header.payload)
]
const contentHasSecret = (content: string): boolean =>
  SECRET_CONTENT_PATTERNS.some((re) => re.test(content))

/** Ejecuta una herramienta y devuelve el resultado como string. */
export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  memorySearch: (query: string) => Promise<string>,
  activeOperator = 'owner',
  signal?: AbortSignal,
): Promise<ToolAuditEntry> {
  const timestamp = new Date().toISOString()
  if (activeOperator !== 'owner') {
    return { tool: name, args, result: 'Solo el owner puede ejecutar herramientas.', ok: false, timestamp }
  }
  let result = ''
  let ok = true
  let microEvent: string | undefined

  try {
    switch (name) {
      case 'list_files': {
        const path = String(args.path || '.')
        if (!(await isPathAllowed(path))) { result = 'Ruta fuera del proyecto.'; ok = false; break }
        const resolved = resolve(path)
        const entries = await readdir(resolved, { withFileTypes: true })
        result = entries
          .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules' && e.name !== 'dist' && e.name !== 'out')
          .map((e) => `${e.isDirectory() ? '📁' : '📄'} ${e.name}`)
          .slice(0, 40)
          .join('\n')
        break
      }
      case 'read_file': {
        const path = String(args.path || '')
        if (!(await isPathAllowed(path))) { result = 'Ruta fuera del proyecto.'; ok = false; break }
        // realpath resuelve symlinks: un link con nombre inocuo hacia un
        // secreto se resuelve a su destino real y el filtro por nombre lo bloquea
        const resolved = await realpath(resolve(path))
        const base = resolved.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? ''
        const dot = base.lastIndexOf('.')
        const ext = dot > 0 ? base.slice(dot) : '' // '.env' → sin extensión (dot=0)
        const secretFilter = /^(\.|.*\.)?(env|env\..+|key|pem|secret|p12|pfx)/.test(base)
          || base.includes('appsettings') || base.includes('credential') || base.includes('.env.')
        // allowlist: dotfiles y extensiones desconocidas bloqueados por defecto
        // (.git/config, .npmrc, id_rsa, *.db, binarios)
        if (!ext || !READABLE_EXTENSIONS.has(ext)) {
          result = secretFilter ? 'Archivo bloqueado por seguridad.' : 'Tipo de archivo no legible por la herramienta.'
          ok = false
          break
        }
        if (secretFilter) {
          result = 'Archivo bloqueado por seguridad.'
          ok = false
          break
        }
        const fileStat = await stat(resolved)
        if (fileStat.size > 100_000) {
          result = 'Archivo demasiado grande (máx 100KB).'
          ok = false
          break
        }
        const content = await readFile(resolved, 'utf-8')
        if (contentHasSecret(content)) {
          result = 'Archivo bloqueado: contiene secretos (llaves/credenciales).'
          ok = false
          break
        }
        result = content.length > 3000 ? content.slice(0, 3000) + '\n... (truncado)' : content
        break
      }
      case 'memory_search': {
        const query = String(args.query || '')
        result = await memorySearch(query)
        break
      }
      case 'log_episodic_memory': {
        // Tier 1: escritura en L2 (episódico) con micro-evento al stream.
        // Escritura del agente → SIEMPRE confidencial (decisión explícita
        // del dueño requerida para compartir algo con otros operadores).
        const { getMemoryService } = await import('../memory/service')
        const service = await getMemoryService()
        const logged = await service.log({
          category: String(args.category || 'event'),
          summary: String(args.summary || ''),
          privacyTier: 'CONFIDENTIAL_VAULT',
        })
        const loggedId = (logged as { id?: string }).id
          ?? (logged as { data?: { id?: string } }).data?.id
        result = `[L2: Memoria actualizada] Episodio registrado (${loggedId ?? 'sin id'})`
        microEvent = '[L2: Memoria actualizada]'
        break
      }
      case 'erase_episodic_memory': {
        // Tier 2: destructivo — doble autorización física (diálogo nativo)
        const { dialog } = await import('electron')
        const { getMemoryService: getService } = await import('../memory/service')
        const service = await getService()
        // mostrar CONTENIDO y propietario en el diálogo, no solo el id
        const db = (service as unknown as { db: { prepare: (sql: string) => { get: (...a: unknown[]) => { summary: string; operator_id: string; subject_type: string } | undefined } } }).db
        const row = db.prepare('SELECT summary, operator_id, subject_type FROM episodic_memory WHERE id = ?').get(String(args.id || ''))
        if (!row) {
          result = 'El episodio no existe.'
          ok = false
          break
        }
        const dialogResult = await dialog.showMessageBox({
          type: 'warning',
          buttons: ['Borrar', 'Cancelar'],
          defaultId: 1,
          cancelId: 1,
          title: 'KIVA — El agente pide borrar memoria',
          message: `El agente solicitó borrar memoria de ${row.subject_type === 'OPERATOR' ? row.operator_id : 'el creador'}`,
          detail: `Contenido: "${row.summary}". ¿Autorizas el borrado?`,
          noLink: true,
        })
        if (dialogResult.response !== 0) {
          result = 'Borrado cancelado por el usuario.'
          ok = false
          break
        }
        // re-chequeo tras el diálogo: el turno pudo cancelarse mientras esperaba
        if (typeof signal === 'object' && signal !== null && 'aborted' in signal && (signal as AbortSignal).aborted) {
          result = 'Turno cancelado mientras se esperaba la autorización; nada se borró.'
          ok = false
          break
        }
        const erased = await service.eraseEpisodic(String(args.id || ''), 'agent-confirmed')
        result = erased.erased ? 'Episodio borrado con autorización del usuario.' : 'El episodio no existía.'
        ok = erased.erased
        break
      }
      default:
        result = `Herramienta desconocida: ${name}`
        ok = false
    }
  } catch (error) {
    result = error instanceof Error ? error.message : String(error)
    ok = false
  }

  return { tool: name, args, result, ok, timestamp, microEvent }
}
