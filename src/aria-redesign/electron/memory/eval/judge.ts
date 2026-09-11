/**
 * Pluggable LLM judge for end-to-end TC-Acc: given a question and the top
 * retrieved candidates, the judge answers which candidate is currently in
 * force. No backend is required to run the benchmark: without configuration
 * the judge is skipped and retrieval-layer metrics still hold.
 *
 * Backend configuration (first match wins):
 *   - env ARIA_JUDGE_BASE_URL + ARIA_JUDGE_API_KEY + ARIA_JUDGE_MODEL
 *     (OpenAI-compatible chat completions; e.g. the local AI-REQUEST bridge
 *     with ARIA_JUDGE_BASE_URL=http://127.0.0.1:8010/sessions/<id>/message
 *     is NOT OpenAI-shaped, use the bridge adapter instead when wiring it)
 *   - env ARIA_JUDGE_FILE pointing to a JSON { baseUrl, apiKey, model }
 */

export interface JudgeCandidate {
  id: string
  summary: string
}

export interface JudgeClient {
  complete(prompt: string): Promise<string>
}

export function buildJudgePrompt(question: string, candidates: JudgeCandidate[]): string {
  const lines = candidates.map((candidate, index) => `${index + 1}. [${candidate.id}] ${candidate.summary}`)
  return [
    'You are an evaluation judge. The user asks about past decisions stored in memory.',
    'Only one candidate reflects the decision currently in force.',
    '',
    `Question: ${question}`,
    '',
    'Candidates:',
    lines.join('\n'),
    '',
    'Answer with the id of the candidate currently in force, exactly as it appears between brackets, and nothing else.',
  ].join('\n')
}

export function parseJudgeAnswer(answer: string, candidates: JudgeCandidate[]): string | null {
  const cleaned = answer.trim()
  for (const candidate of candidates) {
    if (cleaned.includes(candidate.id)) return candidate.id
  }
  const byIndex = /^(?:candidate\s*)?(\d+)\b/i.exec(cleaned)
  if (byIndex) {
    const index = Number(byIndex[1]) - 1
    if (index >= 0 && index < candidates.length) return candidates[index].id
  }
  return null
}

export function createEnvJudgeClient(): JudgeClient | null {
  const baseUrl = process.env['ARIA_JUDGE_BASE_URL']
  const apiKey = process.env['ARIA_JUDGE_API_KEY']
  const model = process.env['ARIA_JUDGE_MODEL']
  const file = process.env['ARIA_JUDGE_FILE']
  if (!baseUrl || !model || (!apiKey && !file)) return null
  return {
    async complete(prompt: string): Promise<string> {
      const response = await fetch(new URL('chat/completions', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          stream: false,
        }),
      })
      if (!response.ok) throw new Error(`judge backend HTTP ${String(response.status)}`)
      const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
      return data.choices?.[0]?.message?.content ?? ''
    },
  }
}
