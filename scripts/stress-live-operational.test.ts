/** Run: node scripts/run-electron-ts.js stress-live-operational.test.ts
 * Probe completion is distinct from the reported product PASS/FAIL.
 * No DeepSeek/LLM calls. ONNX embeddings use the real local model stack.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkOperationalCase, operationalOracles } from './stress-live-operational'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'
import { OnnxEmbedder } from '../src/aria-redesign/electron/memory/embeddings'

const ids = [30, 44, 50, 55, 60, 62, 64, 69, 73, 74, 75, 76, 78, 79, 92, 95, 96, 98, 99]

test('oracle #73: dispatch <20ms, awaited completion remains evidence, persistence is mandatory', () => {
  const evidence = { candidate: { summary: 'synthetic decision' }, logged: true, persisted: true,
    beforeCount: 1, afterCount: 2, dispatchMs: 19.999, completionMs: 250 }
  assert.equal(operationalOracles.consolidation(evidence), true, 'Slow completion must not fail the dispatch SLA')
  for (const mutation of [
    { dispatchMs: 20 }, { dispatchMs: -1 }, { dispatchMs: NaN }, { completionMs: Infinity },
    { completionMs: 1 }, { candidate: null }, { logged: false }, { persisted: false }, { afterCount: 1 },
  ]) assert.equal(operationalOracles.consolidation({ ...evidence, ...mutation }), false, JSON.stringify(mutation))
})

test('oracle #96: verified recovery OR controlled alert, never empty initialization or process failure', () => {
  const evidence = { beforeBytes: 8192, truncatedBytes: 512, probeCompleted: true, retryCompleted: true,
    controlledAlert: true, recovered: false }
  assert.equal(operationalOracles.truncatedDatabase(evidence), true, 'Prior truncated data need not be recoverable')
  assert.equal(operationalOracles.truncatedDatabase({ ...evidence, controlledAlert: false, recovered: true }), true)
  for (const mutation of [
    { controlledAlert: false }, { truncatedBytes: 0 }, { beforeBytes: 512 },
    { probeCompleted: false }, { retryCompleted: false },
  ]) assert.equal(operationalOracles.truncatedDatabase({ ...evidence, ...mutation }), false, JSON.stringify(mutation))
})

test('oracle #50: neutral baseline may retain statistics, but not promoted stale traits or kernel changes', () => {
  const evidence = { decayMeasured: true, fillersBelowFloor: true, baselineSafe: true,
    kernelBefore: 'synthetic-kernel-hash', kernelAfter: 'synthetic-kernel-hash', fullReset: false }
  assert.equal(operationalOracles.inactiveStyle(evidence), true, 'A nonempty vector is not a failure by itself')
  for (const mutation of [
    { decayMeasured: false }, { fillersBelowFloor: false }, { baselineSafe: false }, { kernelAfter: 'changed' },
  ]) assert.equal(operationalOracles.inactiveStyle({ ...evidence, ...mutation }), false, JSON.stringify(mutation))
})

test('oracle #92: pruned current turn with exact referenced L3 spill, not intact prompt or history-only spill', () => {
  const evidence = { currentChars: 40020, currentTokens: 8000, budget: 200, historicalSafe: true,
    currentPruned: true, currentSpillExact: true, currentReferenced: true, sentHistoryTokens: 200,
    chatCalls: 1, currentExact: false }
  assert.equal(operationalOracles.oversizedTurn(evidence), true, 'Pruning must not require intact current text')
  for (const mutation of [
    { currentChars: 30_000 }, { currentTokens: 200 }, { historicalSafe: false }, { currentPruned: false },
    { currentSpillExact: false }, { currentReferenced: false }, { sentHistoryTokens: 201 }, { chatCalls: 0 },
  ]) assert.equal(operationalOracles.oversizedTurn({ ...evidence, ...mutation }), false, JSON.stringify(mutation))
})

test('real operational probes: sequential, import-only helper, isolated fixtures and restored globals', { timeout: 180_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'operational-tests-'))
  const previousEnv = process.env.ARIA_DB_PATH
  const windowBefore = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const createBefore = OnnxEmbedder.create
  let service: MemoryService | undefined
  try {
    service = await MemoryService.create(path.join(dir, 'borrowed.db'))
    assert.equal(service.status().onnx, true, 'This execution must test real ONNX, not quietly substitute hashing')
    const beforeStatus = service.status()
    const results: Array<{ id: number; pass: boolean }> = []
    const expectedPass = new Set([30, 50, 62, 64, 74, 75, 76, 79, 95, 96, 99])
    const expectedFail = new Set([44, 55, 60, 69, 78, 92, 98])
    for (const id of ids) {
      await t.test(`case ${id}: observe real behavior`, async () => {
        const result = await checkOperationalCase(id, service!, dir)
        results.push({ id, pass: result.pass })
        console.log(JSON.stringify({ type: 'operational-evidence', id, ...result }))
        assert.equal(typeof result.pass, 'boolean')
        assert.ok(result.expected.length > 0)
        if (!result.pass) assert.ok(result.reason)
        assert.ok(!Object.hasOwn(result.actual as object, 'error'), 'Probe must reach its assertions; execution errors are not product failures')
        assert.ok(!Object.hasOwn(result.actual as object, 'cleanupErrors'), 'Probe must release all resources')
        if (expectedPass.has(id)) assert.equal(result.pass, true, `Expected supported operational requirement #${id}`)
        if (expectedFail.has(id)) assert.equal(result.pass, false, `Known unsupported requirement #${id} must not become a fake PASS`)
        if (id === 50) {
                  const actual = result.actual as { floor: number; after: { vector: { fillers: Record<string, number> }; fewshot: string }; neutralBaseline: { fewshot: string } }
                  assert.ok(Object.values(actual.after.vector.fillers).every((weight) => weight < actual.floor))
                  assert.equal(actual.after.fewshot, actual.neutralBaseline.fewshot, 'Residual voice must be neutral, not stale caricaturization')
                }
                if (id === 73) {
                  const actual = result.actual as { candidate: unknown; logged: boolean; persisted: boolean; beforeCount: number; afterCount: number; dispatchMs: number; completionMs: number }
                  assert.ok(actual.candidate)
                  assert.equal(actual.logged, true)
                  assert.equal(actual.persisted, true)
                  assert.equal(actual.afterCount, actual.beforeCount + 1)
                  assert.ok(Number.isFinite(actual.dispatchMs) && actual.dispatchMs >= 0)
                  assert.ok(Number.isFinite(actual.completionMs) && actual.completionMs >= actual.dispatchMs)
                  // Only dispatch is hardware/load dependent; completion is not a <20ms SLA.
                  assert.equal(result.pass, actual.dispatchMs < 20)
                }
                if (id === 92) {
                  const actual = result.actual as { currentChars: number; currentSpillExact: boolean; currentReferenced: boolean; bounded: boolean }
                  assert.ok(actual.currentChars > 30_000 && actual.currentChars <= 50_000, 'Giant input must allow exact forensic readback')
                  assert.equal(actual.bounded && actual.currentSpillExact && actual.currentReferenced, false, 'Real budget/spill gap remains unsupported')
                }
                if (id === 96) {
                  const actual = result.actual as { controlledAlert: boolean; recovered: boolean; handled: { realGuard: boolean; response: { ok?: boolean; error?: string } } }
                  assert.ok(actual.controlledAlert || actual.recovered)
                  if (actual.controlledAlert) {
                    assert.equal(actual.handled.realGuard, true)
                    assert.equal(actual.handled.response.ok, false)
                    assert.match(actual.handled.response.error!, /malformed|corrupt|not a database/i)
                  }
                }
        assert.equal(process.env.ARIA_DB_PATH, previousEnv)
        assert.equal(OnnxEmbedder.create, createBefore)
        assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'window'), windowBefore)
        assert.deepEqual(service!.status(), beforeStatus, 'Borrowed service must not be mutated or closed')
        assert.equal(fs.readdirSync(dir).filter((name) => name.startsWith('operational-')).length, 0)
      })
    }
    const unknown = await checkOperationalCase(-1, service, dir)
    assert.equal(unknown.pass, false)
    assert.match(unknown.reason!, /Unsupported/)
    console.log(JSON.stringify({ type: 'operational-statuses', results, llmCalls: 0 }))
  } finally {
    try { await service?.close() }
    finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }) }
  }
})
