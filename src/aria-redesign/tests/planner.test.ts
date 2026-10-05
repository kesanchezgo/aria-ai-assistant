// Test que importa y ejecuta la función REAL del planner
import { extractDueDateForTest } from '../electron/main/planner'

const tests = [
  {
    name: 'viernes (dicho hoy)',
    summary: 'entrego el informe el viernes',
    saidAt: new Date(),
    expectMatch: true,
  },
  {
    name: 'hoy (dicho hoy)',
    summary: 'termino el reporte hoy',
    saidAt: new Date(),
    expectMatch: true,
  },
  {
    name: 'mañana (dicho hoy)',
    summary: 'envío el código mañana',
    saidAt: new Date(),
    expectMatch: true,
  },
  {
    name: 'hoyo (NO debe matchear)',
    summary: 'hay un hoyo en el camino',
    saidAt: new Date(),
    expectMatch: false,
  },
  {
    name: 'viernes (dicho hace 10 días — vencido)',
    summary: 'entrego el informe el viernes',
    saidAt: new Date(Date.now() - 10 * 86_400_000),
    expectMatch: false,
  },
]

let pass = 0
let fail = 0
for (const t of tests) {
  const result = extractDueDateForTest(t.summary, t.saidAt)
  const hasResult = result !== null
  const ok = t.expectMatch ? hasResult : !hasResult
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${t.name} → ${result ? JSON.stringify(result) : 'null'}`)
}
console.log(`\n${pass} pass, ${fail} fail`)
if (fail > 0) process.exit(1)
