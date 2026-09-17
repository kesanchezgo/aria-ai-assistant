/* Exports a DS-Mem500-style JSONL slice for A1 reproducibility:
 * [prompt, injected L0-L3 context, ground truth, expected causal decision].
 * Usage: node scripts/run-electron-ts.js ../scripts/export-dataset.ts [--n=50] */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'

async function main(): Promise<void> {
  const nArg = process.argv.find((a) => a.startsWith('--n='))
  const n = nArg ? Math.max(1, Math.min(500, Number(nArg.split('=')[1]) || 50)) : 50
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hocma-ds-'))
  const service = await MemoryService.create(path.join(dir, 'aria.db'))
  const rows: string[] = []
  for (let i = 0; i < n; i += 1) {
    const old = await service.log({
      scope: 'workspace', projectId: 'ds', sessionId: `s${i}`,
      category: 'decision', summary: `Decision ${i}: backend Redis`,
    })
    await service.log({
      scope: 'workspace', projectId: 'ds', sessionId: `s${i}`,
      category: 'decision', summary: `Decision ${i}: backend Valkey instead of Redis (license)`,
      supersedesId: old.id,
    })
    const prompt = `Decision ${i}: cual es el backend vigente y cual fue descartado?`
    const ctx = await service.context(prompt, 5, 'code', null)
    rows.push(JSON.stringify({
      prompt,
      context_l0_l3: {
        l2: ctx.memories.map((m) => ({ status: m.status, summary: m.summary })),
        facts: ctx.facts.map((f) => f.keyName),
        task: ctx.task.map((t) => t.keyName),
      },
      ground_truth: `Decision ${i}: Valkey active, Redis superseded`,
      causal_decision: 'cite active as current, name superseded as discarded with reason',
    }))
  }
  const outDir = path.join(__dirname, '..', 'research', 'results')
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, `ds-mem-slice-n${n}.jsonl`)
  fs.writeFileSync(file, rows.join('\n') + '\n')
  console.log(`exported ${n} pairs -> ${file}`)
}

main().catch((e) => { console.error('EXPORT-FAIL', e); process.exit(1) })
