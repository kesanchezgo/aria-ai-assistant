// Regresión FIFO estricta del scheduler TTS (review 2026-10-05): la oración 2
// puede terminar de sintetizarse ANTES que la 1 — nunca debe saltar en la
// reproducción (antes sonaba 2→1).
// Ejecutar: npx tsx tests/sentence-tts-order.test.ts (desde src/aria-redesign)
import test from 'node:test'
import assert from 'node:assert/strict'
import { SentenceTTSScheduler } from '../src/lib/sentenceTTS'
import type { AudioPlaybackQueueDeps } from '../src/lib/audioPlaybackQueue'

class FakeAudio {
  volume = 1
  src = ''
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  ended = false
  constructor(readonly id: string, private readonly onFinish: () => void) {}
  play(): Promise<void> {
    // reproducción "real": dispara onended tras un tick
    setTimeout(() => {
      this.ended = true
      this.onended?.()
      this.onFinish()
    }, 10)
    return Promise.resolve()
  }
  pause() {}
}

test('FIFO estricto: la oración 2 lista antes no salta delante de la 1', async () => {
  const playOrder: string[] = []
  const synthGates: Array<() => void> = []
  const synth = (text: string) =>
    new Promise<{ ok: boolean; audioBase64?: string }>((resolve) => {
      // la oración 1 espera un gate manual: la 2 terminará de sintetizarse antes
      if (text.toLowerCase().includes('primera')) synthGates.push(() => resolve({ ok: true, audioBase64: Buffer.from(`audio:${text}`).toString('base64') }))
      else resolve({ ok: true, audioBase64: Buffer.from(`audio:${text}`).toString('base64') })
    })

  const makeFakeAudio = (src: string, tag?: string) =>
    new FakeAudio(tag?.includes('Primera') ? 'clip-1' : 'clip-2', () => playOrder.push(tag?.includes('Primera') ? '1' : '2')) as unknown as HTMLAudioElement

  const playbackDeps: AudioPlaybackQueueDeps = { createAudio: makeFakeAudio }
  const scheduler = new SentenceTTSScheduler(synth, 1, () => {}, playbackDeps)

  scheduler.feed('Primera oración. Segunda oración. ')
  // la 2 ya está sintetizada y lista; la 1 sigue en el gate
  await new Promise((r) => setTimeout(r, 50))
  playOrder.length = 0 // descartar lo que sonara antes del gate
  // liberar la síntesis de la 1
  for (const gate of synthGates) gate()
  await new Promise((r) => setTimeout(r, 400))
  scheduler.stop()

  const first = playOrder[0]
  assert.equal(first, '1', `orden de reproducción: ${playOrder.join(' → ')} — la 1 debía sonar primero`)
})
