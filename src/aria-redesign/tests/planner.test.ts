// Tests deterministas para extractDueDate.
// Label exacto; dueIn > 0 cuando matchea (el valor exacto depende del timezone).
import { extractDueDateForTest } from '../electron/main/planner'

const FIXED_NOW = new Date('2025-01-15T12:00:00Z').getTime()
const realDateNow = Date.now
Date.now = () => FIXED_NOW
process.on('exit', () => { Date.now = realDateNow })

const today = () => new Date(FIXED_NOW)
const yesterday = () => new Date(FIXED_NOW - 86_400_000)
const tenDaysAgo = () => new Date(FIXED_NOW - 10 * 86_400_000)

const tests = [
  { name: 'viernes (dicho hoy)', summary: 'entrego el informe el viernes', saidAt: today(), label: 'el viernes' },
  { name: 'hoy (dicho hoy)', summary: 'termino el reporte hoy', saidAt: today(), label: 'hoy' },
  { name: 'mañana (dicho hoy)', summary: 'envío el código mañana', saidAt: today(), label: 'mañana' },
  { name: 'hoyo (NO matchea)', summary: 'hay un hoyo en el camino', saidAt: today(), label: null },
  { name: 'viernes vencido (NO matchea)', summary: 'entrego el informe el viernes', saidAt: tenDaysAgo(), label: null },
  { name: 'hoy (dicho ayer, sigue urgente)', summary: 'termino el reporte hoy', saidAt: yesterday(), label: 'hoy' },
  { name: 'el 20 de enero', summary: 'entrego todo el 20 de enero', saidAt: today(), label: 'el 20 de enero' },
  { name: 'sábado', summary: 'trabajo el sábado', saidAt: today(), label: 'el sábado' },
]

let pass = 0
let fail = 0
for (const t of tests) {
  const result = extractDueDateForTest(t.summary, t.saidAt)
  let ok: boolean
  let info: string
  if (t.label === null) {
    ok = result === null
    info = result ? `match inesperado: ${JSON.stringify(result)}` : 'null ✓'
  } else {
    ok = result !== null && result.label === t.label && result.dueIn >= 0
    info = result ? `label=${result.label} dueIn=${result.dueIn}` : 'null'
    if (!ok) info += ` (esperado: label=${t.label}, dueIn > 0)`
  }
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${t.name} → ${info}`)
}
console.log(`\n${pass} pass, ${fail} fail`)
if (fail > 0) process.exit(1)
