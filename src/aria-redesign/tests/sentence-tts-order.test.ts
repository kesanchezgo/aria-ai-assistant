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

function makeFakeFactory(log) {
  return (src: string, tag?: string) => {
    const id = tag?.includes('Primera') || tag?.includes('fallida') ? 'clip-A' : 'clip-B'
    return {
      volume: 1,
      src,
      onended: null,
      onerror: null,
      play() {
        // reproducción "real": dispara onended tras un tick
        setTimeout(() => {
          this.onended?.()
          log.play.push(id)
        }, 10)
        return Promise.resolve()
      },
      pause() {},
    } as unknown as HTMLAudioElement
  }
}

test('síntesis fallida: la oración fallida se marca y el turno avanza a la siguiente', async () => {
  const log: { play: string[] } = { play: [] }
  const scheduler = new SentenceTTSScheduler(
    async (text: string) => {
      if (text.includes('fallida')) return { ok: false } // la 1 falla al sintetizarse
      return { ok: true, audioBase64: Buffer.from(`audio:${text}`).toString('base64') }
    },
    1,
    () => {},
    { createAudio: makeFakeFactory(log) },
  )
  scheduler.feed('Primera oración fallida. Segunda oración que suena. ')
  await new Promise((r) => setTimeout(r, 250))
  scheduler.stop()
  // la fallida no se reproduce; la segunda sí, exactamente una vez
  assert.ok(!log.play.includes('clip-A'), `la fallida no debía sonar: ${JSON.stringify(log.play)}`)
  assert.equal(log.play.filter((c) => c === 'clip-B').length, 1, 'la siguiente suena exactamente una vez')
})

test('abortPlayback con pendientes: los clips no sonados nunca se reproducen', async () => {
  const playLog: string[] = []
  const pauseLog: string[] = []
  // Gate sobre la REPRODUCCIÓN: la primera oración se reproduce pero NUNCA
  // dispara onended (audio en reproducción indefinida) — así las oraciones
  // 2 y 3 quedan pendientes al hacer stop.
  const factory = (src: string, tag?: string) => {
    const id = tag?.includes('Uno') ? 'Uno' : tag?.includes('Dos') ? 'Dos' : 'Tres'
    return {
      volume: 1,
      src,
      onended: null as (() => void) | null,
      onerror: null as (() => void) | null,
      started: false,
      paused: false,
      play() {
        this.started = true
        playLog.push(id)
        // NO disparar onended: simular audio en reproducción indefinida
        return Promise.resolve()
      },
      pause() {
        this.paused = true
        pauseLog.push(id)
      },
    } as unknown as HTMLAudioElement
  }

  const scheduler = new SentenceTTSScheduler(
    async (text: string) => ({ ok: true, audioBase64: Buffer.from(`audio:${text}`).toString('base64') }),
    1,
    () => {},
    { createAudio: factory },
  )

  scheduler.feed('Uno. Dos. Tres. ')
  await new Promise((r) => setTimeout(r, 300))
  assert.ok(playLog.includes('Uno'), 'el clip Uno debe estar sonando antes del stop')

  scheduler.stop()
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(playLog, ['Uno'], `solo Uno debe sonar: ${JSON.stringify(playLog)}`)
  assert.ok(pauseLog.includes('Uno'), 'el clip activo debe recibir pause()')
})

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
  // CRÍTICO: mientras la cabeza esté bloqueada, NADA debe sonar (el bug
  // original sonaba la 2 aquí — este assert es el que detecta la regresión)
  assert.deepEqual(playOrder, [], `la 2 sonó mientras la 1 estaba bloqueada: ${JSON.stringify(playOrder)}`)
  // liberar la síntesis de la 1
  for (const gate of synthGates) gate()
  await new Promise((r) => setTimeout(r, 400))
  scheduler.stop()
  // la secuencia COMPLETA debe ser exactamente 1 → 2
  assert.deepEqual(playOrder, ['1', '2'], `orden completo: ${JSON.stringify(playOrder)}`)
})
