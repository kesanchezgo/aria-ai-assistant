/**
 * Planificador — revisa los compromisos activos en L2 cada 5 minutos y
 * envía recordatorios REALES al renderer vía IPC (el renderer los suma
 * al log proactivo y al centro).
 */
import { getMemoryService } from '../memory/service'

let plannerInterval: ReturnType<typeof setInterval> | null = null
const notifiedIds = new Set<string>()

interface CommitmentRow {
  id: string
  timestamp: string
  summary: string
}

const DAY_MS = 86_400_000

/** Extrae fechas naturales del summary: "el viernes", "mañana", "el 15". */
function extractDueDate(summary: string, saidAt: Date): { dueIn: number; label: string } | null {
  const lower = summary.toLowerCase()
  const days = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
  for (let i = 0; i < days.length; i++) {
    if (new RegExp(`\bel ${days[i]}\b`).test(lower)) {
      const target = new Date(saidAt)
      const diff = (i - target.getDay() + 7) % 7 || 7
      target.setDate(target.getDate() + diff)
      const dueIn = target.getTime() - Date.now()
      if (dueIn < -DAY_MS * 2) return null // vencido hace más de 2 días: no avisar
      return { dueIn, label: `el ${days[i]}` }
    }
  }
  if (lower.includes('mañana')) {
    const dueIn = saidAt.getTime() + DAY_MS - Date.now()
    if (dueIn < -DAY_MS) return null
    return { dueIn, label: 'mañana' }
  }
  //  (word boundary) evita matchear "hoyo"
  if (new RegExp('\bhoy\b').test(lower)) {
    const dueIn = saidAt.getTime() - Date.now()
    if (dueIn < 0) return null // "hoy" ya pasó
    return { dueIn: 0, label: 'hoy' }
  }
  const dateMatch = lower.match(/el (\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)/)
  if (dateMatch) {
    const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
    const target = new Date(saidAt.getFullYear(), months.indexOf(dateMatch[2]), Number(dateMatch[1]))
    const dueIn = target.getTime() - Date.now()
    if (dueIn < -DAY_MS) return null
    return { dueIn, label: `el ${dateMatch[1]} de ${dateMatch[2]}` }
  }
  return null
}

/** Envía los recordatorios al renderer vía webContents. */
async function runPlannerCheck(mainWindow: () => import('electron').BrowserWindow | null): Promise<void> {
  try {
    const service = await getMemoryService()
    const db = (service as unknown as { db: { prepare: (sql: string) => { all: (...args: unknown[]) => unknown[] } } }).db
    const rows = db.prepare(
      "SELECT id, timestamp, summary FROM episodic_memory WHERE category = 'commitment' AND status = 'active' ORDER BY timestamp DESC LIMIT 20",
    ).all() as unknown as CommitmentRow[]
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
        win.webContents.send('aria:planner-reminder', {
          text: `Compromiso ${due.label}: ${row.summary.slice(0, 120)}`,
          seed: `Dame un plan concreto para cumplir: ${row.summary.slice(0, 100)}`,
          dueIn: Math.ceil(due.dueIn / DAY_MS),
        })
      }
    }
  } catch {
    // el planner nunca rompe el main
  }
}

export function startPlanner(mainWindow: () => import('electron').BrowserWindow | null): void {
  if (plannerInterval) return
  setTimeout(() => void runPlannerCheck(mainWindow), 30_000)
  plannerInterval = setInterval(() => void runPlannerCheck(mainWindow), 5 * 60_000)
}
