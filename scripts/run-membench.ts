/* Runs the HOCMA retrieval benchmark and writes a JSON report.
 * Flags:
 *   --seed=N         dataset seed (default 1337)
 *   --paraphrase     paraphrastic queries (zero lexical overlap) */
import fs from 'node:fs'
import path from 'node:path'
import { createEnvJudgeClient } from '../src/aria-redesign/electron/memory/eval/judge'
import { runMembench } from '../src/aria-redesign/electron/memory/eval/runner'

async function main(): Promise<void> {
  const seedArg = process.argv.find((arg) => arg.startsWith('--seed='))
  const seed = seedArg ? Number(seedArg.split('=')[1]) : 1337
  const paraphrase = process.argv.includes('--paraphrase')
  const alphaArg = process.argv.find((arg) => arg.startsWith('--alpha='))
  const alpha = alphaArg ? Number(alphaArg.split('=')[1]) : 1
  console.log(`membench: seed=${String(seed)} paraphrase=${String(paraphrase)} alpha=${String(alpha)}`)
  const judge = process.argv.includes('--judge') ? createEnvJudgeClient() : null
  if (process.argv.includes('--judge') && !judge) {
    console.log('judge: skipped (set ARIA_JUDGE_BASE_URL / ARIA_JUDGE_API_KEY / ARIA_JUDGE_MODEL to enable)')
  }
  const report = await runMembench(seed, { paraphrase, coverageAlpha: alpha, judge })
  const outDir = path.join(__dirname, '..', 'research', 'results')
  fs.mkdirSync(outDir, { recursive: true })
  const suffix = `${paraphrase ? '-paraphrase' : ''}${alpha === 1 ? '' : `-alpha${String(alpha)}`}`
  const file = path.join(outDir, `membench-seed${String(seed)}${suffix}.json`)
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  for (const [system, data] of Object.entries(report.systems)) {
    console.log(
      `[${system}] temporal top1=${data.temporal_horizon.top1.toFixed(3)} mrr=${data.temporal_horizon.mrr.toFixed(3)} | causal top1=${data.causal_contradiction.top1.toFixed(3)} mrr=${data.causal_contradiction.mrr.toFixed(3)} | needle top1=${data.needle_haystack.top1.toFixed(3)} | profile top1=${data.abstract_profile.top1.toFixed(3)}`,
    )
  }
  const noCausal = report.systems.noCausal
  console.log(
    `[noCausal] temporal top1=${noCausal.temporal_horizon.top1.toFixed(3)} | causal top1=${noCausal.causal_contradiction.top1.toFixed(3)} (stale-decision risk)`,
  )
  const hybridLatency = report.latencyMs.hybrid
  console.log(`latency hybrid: p50=${String(Math.round(hybridLatency.p50))}ms p95=${String(Math.round(hybridLatency.p95))}ms`)
  if (report.judge.enabled) {
    console.log(`judge TC-Acc: ${report.judge.tcAcc.toFixed(3)} over ${String(report.judge.cases)} cases`)
  }
  console.log(`forensic FFR: mean=${report.forensicFfr.mean.toFixed(4)} min=${report.forensicFfr.minimum.toFixed(4)} (${String(report.forensicFfr.cases)} cases)`)
  console.log(`report: ${file}`)
}

main().catch((error) => {
  console.error('membench failed:', error)
  process.exit(1)
})
