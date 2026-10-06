/**
 * Planificador — revisa los compromisos activos en L2 cada 5 minutos y
 * envía recordatorios REALES al renderer vía IPC (el renderer los suma
 * al log proactivo y al centro).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getMemoryService } from '../memory/service'
import { resolveDbPath } from '../memory/db'

let plannerInterval: ReturnType<typeof setInterval> | null = null
const notifiedIds = new Set<string>()

// Persistencia de IDs notificados: sin esto, un reinicio de la app re-dispara
// recordatorios ya vistos. Se guarda junto a la DB de memoria (~/.aria/data).
// junto a la DB del tenant (respeta ARIA_DB_PATH: sandbox de aceptación)
const NOTIFIED_FILE = join(dirname(resolveDbPath()), 'planner-notified.json')
const loadNotified = (): void => {
  try {
    const raw = JSON.parse(readFileSync(NOTIFIED_FILE, 'utf-8')) as string[]
    for (const id of raw) notifiedIds.add(id)
  } catch { /* sin archivo previo: empezar limpio */ }
}
const persistNotified = (): void => {
  try {
    mkdirSync(dirname(NOTIFIED_FILE), { recursive: true })
    // tope de retención: los últimos 500 IDs alcanzan de sobra
    writeFileSync(NOTIFIED_FILE, JSON.stringify([...notifiedIds].slice(-500)), 'utf-8')
  } catch { /* la persistencia nunca rompe el planner */ }
}

interface CommitmentRow {
  id: string
  timestamp: string
  summary: string
}

const DAY_MS = 86_400_000

/** Extrae fechas naturales del summary, calculadas desde saidAt (no desde ahora). */
function extractDueDate(summary: string, saidAt: Date): { dueIn: number; label: string } | null {
  const lower = summary.toLowerCase()
  const days = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
  for (let i = 0; i < days.length; i++) {
    // \\b en el string = \b para RegExp = límite de palabra (no backspace)
    const dayPattern = new RegExp('\\bel ' + days[i] + '\\b', 'i')
    if (dayPattern.test(lower)) {
      const target = new Date(saidAt)
      const diff = (i - target.getDay() + 7) % 7 || 7
      target.setDate(target.getDate() + diff)
      const dueIn = target.getTime() - Date.now()
      if (dueIn < -DAY_MS * 2) return null // vencido hace más de 2 días: no avisar
      return { dueIn, label: 'el ' + days[i] }
    }
  }
  if (lower.includes('mañana')) {
    const dueIn = saidAt.getTime() + DAY_MS - Date.now()
    if (dueIn < -DAY_MS) return null
    return { dueIn, label: 'mañana' }
  }
  // \\\bhoy\\\b — word boundary evita matchear "hoyo"
  const hoyPattern = new RegExp('\\bhoy\\b', 'i')
  if (hoyPattern.test(lower)) {
    // "hoy" dicho hoy o ayer sigue siendo urgente; antes ya no
    const daysAgo = Math.floor((Date.now() - saidAt.getTime()) / DAY_MS)
    if (daysAgo > 1) return null
    return { dueIn: 0, label: 'hoy' }
  }
  const dateMatch = lower.match(/el (\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)/)
  if (dateMatch) {
    const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
    const target = new Date(saidAt.getFullYear(), months.indexOf(dateMatch[2]), Number(dateMatch[1]))
    // si el mes ya pasó este año, asumir el próximo año
    if (target < saidAt) target.setFullYear(target.getFullYear() + 1)
    const dueIn = target.getTime() - Date.now()
    if (dueIn < -DAY_MS) return null
    return { dueIn, label: 'el ' + dateMatch[1] + ' de ' + dateMatch[2] }
  }
  return null
}

/** Envía los recordatorios al renderer vía webContents. */
async function runPlannerCheck(mainWindow: () => import('electron').BrowserWindow | null): Promise<void> {
  try {
    const service = await getMemoryService()
    const activeOperator = (service as unknown as { tenant: { active_operator: string } }).tenant?.active_operator || 'owner'
    const db = (service as unknown as { db: { prepare: (sql: string) => { all: (...args: unknown[]) => unknown[] } } }).db
    const rows = db.prepare(
      "SELECT id, timestamp, summary FROM episodic_memory WHERE category = 'commitment' AND status = 'active' AND (subject_type = 'CREATOR' AND ((privacy_tier = 'PUBLIC_LEGACY' OR ((privacy_tier = 'FAMILY_ONLY' OR privacy_tier = 'CONFIDENTIAL_VAULT') AND ? = 'owner'))) OR (subject_type = 'OPERATOR' AND operator_id = ?)) ORDER BY timestamp DESC LIMIT 20",
    ).all(activeOperator, activeOperator) as unknown as CommitmentRow[]
    if (rows.length === 0) return

    const win = mainWindow()
    if (!win || win.isDestroyed()) return

    for (const row of rows) {
      if (notifiedIds.has(row.id)) continue
      const saidAt = new Date(row.timestamp)
      const due = extractDueDate(row.summary, saidAt)
      if (!due) continue
      if (due.dueIn <= DAY_MS * 2) {
        notifiedIds.add(row.id)
        persistNotified()
        win.webContents.send('aria:planner-reminder', {
          text: 'Compromiso ' + due.label + ': ' + row.summary.slice(0, 120),
          seed: 'Dame un plan concreto para cumplir: ' + row.summary.slice(0, 100),
          dueIn: Math.ceil(due.dueIn / DAY_MS),
        })
      }
    }
  } catch {
    // el planner nunca rompe el main
  }
}

export function startPlanner(mainWindow: () => import('electron').BrowserWindow | null): void {
  loadNotified()
  if (plannerInterval) return
  setTimeout(() => void runPlannerCheck(mainWindow), 30_000)
  plannerInterval = setInterval(() => void runPlannerCheck(mainWindow), 5 * 60_000)
}

/** Exported for testing: expone la extracción de fechas sin el planner. */
export function extractDueDateForTest(summary: string, saidAt: Date) {
  return extractDueDate(summary, saidAt)
}
