/**
 * Medición de latencia de barge-in: el claim "<100ms" pasa de diseño a
 * empiria. buildBargeInLatencyReport es el contrato puro que usa MainWindow
 * con performance.now() reales; aquí se valida la aritmética y los bordes.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBargeInLatencyReport } from '../src/lib/bargeIn'

test('reporte: latencia total = stoppedAt - flankAt, con tick de 90ms registrado', () => {
  const r = buildBargeInLatencyReport(1_000, 1_075, 2.4, 90)
  assert.equal(r.totalMs, 75)
  assert.equal(r.stopExecMs, 2.4)
  assert.equal(r.tickQuantumMs, 90)
  assert.ok(r.flankAt === 1_000 && r.stoppedAt === 1_075)
})

test('reporte: dentro del claim <100ms con tick 90 + stop ~5ms', () => {
  // peor caso: flanco justo después de un tick (90ms de cuantización) + stop
  const r = buildBargeInLatencyReport(0, 95, 5, 90)
  assert.ok(r.totalMs < 100, `total ${r.totalMs}ms debe quedar bajo el claim de 100ms`)
})

test('reporte: stoppedAt anterior al flanco no produce latencia negativa', () => {
  const r = buildBargeInLatencyReport(1_000, 999, 1, 90)
  assert.equal(r.totalMs, 0)
})
