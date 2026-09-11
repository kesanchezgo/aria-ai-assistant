/**
 * Retrieval evaluation metrics for the HOCMA benchmark.
 * TC-Acc (temporal-causal accuracy) and FFR (forensic fidelity) are defined
 * in docs/BENCHMARK_EVALUATION.md; here they are instantiated for the
 * retrieval layer (LLM-judge comes in a later phase).
 */

export function top1Accuracy(ranks: Array<number | null>): number {
  if (ranks.length === 0) return 0
  const hits = ranks.filter((rank) => rank === 1).length
  return hits / ranks.length
}

export function hitAtK(ranks: Array<number | null>, k: number): number {
  if (ranks.length === 0) return 0
  const hits = ranks.filter((rank) => rank !== null && rank <= k).length
  return hits / ranks.length
}

export function meanReciprocalRank(ranks: Array<number | null>): number {
  if (ranks.length === 0) return 0
  const sum = ranks.reduce<number>((acc, rank) => acc + (rank ? 1 / rank : 0), 0)
  return sum / ranks.length
}

/** Iterative Levenshtein distance (O(n*m) time, O(min(n,m)) space). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let previous = new Array<number>(b.length + 1)
  let current = new Array<number>(b.length + 1)
  for (let j = 0; j <= b.length; j += 1) previous[j] = j
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution)
    }
    const swap = previous
    previous = current
    current = swap
  }
  return previous[b.length]
}

/** Forensic Fidelity Rate: 1 - normalized edit distance. */
export function forensicFidelity(recovered: string, groundTruth: string): number {
  if (groundTruth.length === 0) return recovered.length === 0 ? 1 : 0
  const distance = levenshtein(recovered, groundTruth)
  return 1 - distance / Math.max(groundTruth.length, recovered.length)
}
