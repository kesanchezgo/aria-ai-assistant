// Seguridad del agente: pruebas contra executeAgentTool REAL (tools-agent.ts),
// no contra una copia del filtro. Cubre: gate de operador, bloqueo de secretos,
// resolución de symlinks, path traversal, límite de tamaño y truncado.
// Ejecutar: npx tsx tests/tools-security.test.ts  (desde src/aria-redesign)
import { mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { executeAgentTool } from '../electron/main/tools-agent'

const CWD = resolve(process.cwd())
const TEST_DIR = resolve(CWD, '.test-security-tmp')
const OUTSIDE_DIR = resolve(tmpdir(), `.kiva-sec-out-${Date.now()}`)

let pass = 0
let fail = 0
let skipped = 0
const check = (n: string, ok: boolean, info = '') => {
  if (ok) pass++
  else { fail++; console.log(`FAIL ${n} — ${info}`) }
}
const skip = (n: string) => { skipped++; console.log(`SKIP ${n}`) }

const memSearch = async (q: string) => `MEM:${q}`

// setup — sandbox DENTRO de cwd (isPathAllowed restringe a process.cwd())
await rm(TEST_DIR, { recursive: true, force: true })
await mkdir(TEST_DIR, { recursive: true })
await writeFile(resolve(TEST_DIR, 'safe.txt'), 'contenido seguro')
await writeFile(resolve(TEST_DIR, '.env'), 'SECRET_KEY=hola')
await writeFile(resolve(TEST_DIR, '.env.local'), 'SECRET_KEY=local')
await writeFile(resolve(TEST_DIR, 'appsettings.json'), '{"ApiKey":"test"}')
await writeFile(resolve(TEST_DIR, 'credentials.json'), '{"user":"x"}')
await writeFile(resolve(TEST_DIR, 'server.key'), '-----BEGIN')
await writeFile(resolve(TEST_DIR, 'big.txt'), 'x'.repeat(150_000))
await writeFile(resolve(TEST_DIR, 'long.txt'), 'a'.repeat(4_000))
// allowlist: archivos que NO deben leerse aunque pasen el path check
await writeFile(resolve(TEST_DIR, 'id_rsa'), 'PRIVATE KEY MATERIAL')
await writeFile(resolve(TEST_DIR, '.gitconfig'), '[user] name = x')
await writeFile(resolve(TEST_DIR, 'notes.db'), 'SQLite format 3 fake')
await writeFile(resolve(TEST_DIR, 'setup.exe'), 'MZ fake binary')
await writeFile(resolve(TEST_DIR, 'report.txt'), 'informe con aws key AKIAIOSFODNN7EXAMPLE embebida')
await rm(OUTSIDE_DIR, { recursive: true, force: true })
await mkdir(OUTSIDE_DIR, { recursive: true })
await writeFile(resolve(OUTSIDE_DIR, 'fuera.txt'), 'secreto externo')

// ── Gate de operador: solo owner ejecuta ──
{
  const r = await executeAgentTool('read_file', { path: 'package.json' }, memSearch, 'operator')
  check('operador no-owner bloqueado', !r.ok && r.result.includes('owner'), r.result)
}

// ── read_file: archivos normales pasan; secretos bloqueados por nombre REAL ──
{
  const r = await executeAgentTool('read_file', { path: '.test-security-tmp/safe.txt' }, memSearch, 'owner')
  check('read_file: contenido ok', r.ok && r.result.includes('contenido seguro'), r.result)
}
for (const name of ['.env', '.env.local', 'appsettings.json', 'credentials.json', 'server.key']) {
  const r = await executeAgentTool('read_file', { path: `.test-security-tmp/${name}` }, memSearch, 'owner')
  check(`secreto bloqueado: ${name}`, !r.ok && r.result.includes('bloqueado'), r.result)
}

// ── path traversal fuera del proyecto ──
{
  const outside = await executeAgentTool('read_file', { path: resolve(OUTSIDE_DIR, 'fuera.txt') }, memSearch, 'owner')
  check('absoluta fuera del proyecto bloqueada', !outside.ok && outside.result.includes('fuera del proyecto'), outside.result)
  const escape = await executeAgentTool('read_file', { path: '.test-security-tmp/../../fuera-inexistente.txt' }, memSearch, 'owner')
  check('traversal ../ fuera bloqueado', !escape.ok && escape.result.includes('fuera del proyecto'), escape.result)
  // ruta relativa que escapa y regresa: normalize cae dentro del proyecto → permitida
  const inner = await executeAgentTool('read_file', { path: '.test-security-tmp/../.test-security-tmp/safe.txt' }, memSearch, 'owner')
  check('traversal que regresa al proyecto permitido', inner.ok, inner.result)
}

// ── symlinks ──
try {
  // link con nombre inocuo → apunta a .env (dentro del proyecto): el nombre
  // REAL resuelto (".env") debe bloquear la lectura
  await symlink(resolve(TEST_DIR, '.env'), resolve(TEST_DIR, 'data.txt'))
  const r = await executeAgentTool('read_file', { path: '.test-security-tmp/data.txt' }, memSearch, 'owner')
  check('symlink a secreto bloqueado (realpath)', !r.ok && r.result.includes('bloqueado'), r.result)

  // link hacia FUERA del proyecto: isPathAllowed lo rechaza por realpath
  await symlink(resolve(OUTSIDE_DIR, 'fuera.txt'), resolve(TEST_DIR, 'door.txt'))
  const r2 = await executeAgentTool('read_file', { path: '.test-security-tmp/door.txt' }, memSearch, 'owner')
  check('symlink a fuera del proyecto bloqueado', !r2.ok && r2.result.includes('fuera del proyecto'), r2.result)
} catch (e) {
  // Windows sin modo desarrollador: crear symlinks requiere privilegio
  skip(`symlinks (${e instanceof Error ? e.message.slice(0, 60) : e})`)
}

// ── límites ──
{
  const big = await executeAgentTool('read_file', { path: '.test-security-tmp/big.txt' }, memSearch, 'owner')
  check('150KB bloqueado', !big.ok && big.result.includes('demasiado grande'), big.result)
  const long = await executeAgentTool('read_file', { path: '.test-security-tmp/long.txt' }, memSearch, 'owner')
  check('contenido truncado a 3000+aviso', long.ok && long.result.length < 4_000 && long.result.includes('truncado'), `len=${long.result.length}`)
}

// ── list_files ──
{
  const out = await executeAgentTool('list_files', { path: '.test-security-tmp' }, memSearch, 'owner')
  check('list_files: lista safe.txt', out.ok && out.result.includes('safe.txt'), out.result)
  check('list_files: oculta dotfiles (.env)', out.ok && !out.result.includes('.env'), out.result)
  const out2 = await executeAgentTool('list_files', { path: resolve(OUTSIDE_DIR) }, memSearch, 'owner')
  check('list_files fuera bloqueado', !out2.ok && out2.result.includes('fuera del proyecto'), out2.result)
}

// ── allowlist de read_file: dotfiles, sin extensión y binarios bloqueados ──
{
  const dot = await executeAgentTool('read_file', { path: '.test-security-tmp/.gitconfig' }, memSearch, 'owner')
  check('allowlist: dotfile (.gitconfig) bloqueado', !dot.ok, dot.result)
  const noExt = await executeAgentTool('read_file', { path: '.test-security-tmp/id_rsa' }, memSearch, 'owner')
  check('allowlist: sin extensión (id_rsa) bloqueado', !noExt.ok, noExt.result)
  const db = await executeAgentTool('read_file', { path: '.test-security-tmp/notes.db' }, memSearch, 'owner')
  check('allowlist: .db bloqueado', !db.ok, db.result)
  const exe = await executeAgentTool('read_file', { path: '.test-security-tmp/setup.exe' }, memSearch, 'owner')
  check('allowlist: binario .exe bloqueado', !exe.ok, exe.result)
  const withKey = await executeAgentTool('read_file', { path: '.test-security-tmp/report.txt' }, memSearch, 'owner')
  check('contenido: .txt con AWS key bloqueado', !withKey.ok && withKey.result.includes('secretos'), withKey.result)
}

// ── memory_search y tool desconocida ──
{
  const mem = await executeAgentTool('memory_search', { query: 'llaves' }, memSearch, 'owner')
  check('memory_search pasa al buscador', mem.ok && mem.result === 'MEM:llaves', mem.result)
  const unk = await executeAgentTool('rm_rf', { path: '.' }, memSearch, 'owner')
  check('tool desconocida rechazada', !unk.ok && unk.result.includes('desconocida'), unk.result)
}

// cleanup
await rm(TEST_DIR, { recursive: true, force: true })
await rm(OUTSIDE_DIR, { recursive: true, force: true })

console.log(`\n${pass} pass, ${fail} fail, ${skipped} skip`)
if (fail > 0) process.exit(1)
