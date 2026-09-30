const MIN_SOUND_GAP_MS = 120
let lastPlayAtMs = 0

const resolveAudioContextCtor = () => {
  return (
    window.AudioContext
    || (window as typeof window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext
  )
}

const playTone = (
  ctx: AudioContext,
  freq: number,
  startTime: number,
  duration: number,
  gain: number,
  volume: number,
  type: OscillatorType = 'sine',
) => {
  const osc = ctx.createOscillator()
  const gn = ctx.createGain()

  osc.connect(gn)
  gn.connect(ctx.destination)

  osc.type = type
  osc.frequency.setValueAtTime(freq, startTime)

  const peak = gain * volume
  gn.gain.setValueAtTime(0, startTime)
  gn.gain.linearRampToValueAtTime(peak, startTime + 0.012)
  gn.gain.setValueAtTime(peak, startTime + 0.012)
  gn.gain.exponentialRampToValueAtTime(0.0001, startTime + duration)

  osc.start(startTime)
  osc.stop(startTime + duration + 0.01)
}

// Sound-cues mute (header speaker toggle). Persisted so the choice survives
// reloads; every chime route funnels through playIncomingAiSound.
const SOUND_CUES_KEY = 'kiva-sound-cues'
let soundCuesEnabled = (() => {
  try {
    return localStorage.getItem(SOUND_CUES_KEY) !== '0'
  } catch {
    return true
  }
})()

export const setSoundCuesEnabled = (enabled: boolean) => {
  soundCuesEnabled = enabled
  try {
    localStorage.setItem(SOUND_CUES_KEY, enabled ? '1' : '0')
  } catch {
    /* storage unavailable */
  }
}

export const areSoundCuesEnabled = () => soundCuesEnabled

export const playIncomingAiSound = async (volume = 1) => {
  if (typeof window === 'undefined' || !soundCuesEnabled) {
    return false
  }

  const now = performance.now()
  if (now - lastPlayAtMs < MIN_SOUND_GAP_MS) {
    return false
  }

  const AudioContextCtor = resolveAudioContextCtor()
  if (!AudioContextCtor) {
    return false
  }

  try {
    const ctx = new AudioContextCtor()
    const currentTime = ctx.currentTime

    // ARIA response chime from Figma Make.
    playTone(ctx, 440, currentTime, 0.18, 0.045, volume, 'triangle')
    playTone(ctx, 880, currentTime, 0.22, 0.11, volume, 'sine')
    playTone(ctx, 1108, currentTime + 0.1, 0.28, 0.07, volume, 'sine')
    playTone(ctx, 1320, currentTime + 0.18, 0.28, 0.045, volume, 'sine')

    lastPlayAtMs = now
    window.setTimeout(() => {
      void ctx.close().catch(() => {
        // no-op
      })
    }, 900)

    return true
  } catch {
    return false
  }
}