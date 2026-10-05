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
}

export interface ToolAuditEntry {
  tool: string
  args: Record<string, unknown>
  result: string
  ok: boolean
  timestamp: string
}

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

/** Ejecuta una herramienta y devuelve el resultado como string. */
export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  memorySearch: (query: string) => Promise<string>,
  activeOperator = 'owner',
): Promise<ToolAuditEntry> {
  const timestamp = new Date().toISOString()
  if (activeOperator !== 'owner') {
    return { tool: name, args, result: 'Solo el owner puede ejecutar herramientas.', ok: false, timestamp }
  }
  let result = ''
  let ok = true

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
        result = content.length > 3000 ? content.slice(0, 3000) + '\n... (truncado)' : content
        break
      }
      case 'memory_search': {
        const query = String(args.query || '')
        result = await memorySearch(query)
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

  return { tool: name, args, result, ok, timestamp }
}
