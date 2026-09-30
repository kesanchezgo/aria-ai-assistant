/**
 * Tiny WebAudio cue engine — synthesised, no assets. A JARVIS console should
 * have a voice of its own: soft, tonal confirmations that never nag. Every cue
 * is a short blip (or a two-note motif) shaped by a quick attack/decay envelope,
 * kept low in gain so it reads as "presence" rather than "notification".
 *
 * The context is created lazily on the first cue (browsers require a user
 * gesture) and muting is honoured before any node is built, so nothing plays
 * when the user has silenced the console or asked the OS to reduce motion.
 */
export type Cue =
  | 'open' // palette / panel opens
  | 'close' // dismiss
  | 'send' // dispatch a query
  | 'seal' // reply lands
  | 'listen-on' // start listening
  | 'listen-off' // stop listening
  | 'toggle' // small switch / operator change
  | 'error'

let ctx: AudioContext | null = null
let muted = false

const KEY = 'kiva-sound-muted'

/** Read the persisted mute preference (defaults to on/unmuted). */
export function initSound(): boolean {
  try {
    muted = localStorage.getItem(KEY) === '1'
  } catch {
    muted = false
  }
  return !muted
}

/** Returns the new enabled state after toggling. */
export function toggleMuted(): boolean {
  muted = !muted
  try {
    localStorage.setItem(KEY, muted ? '1' : '0')
  } catch {
    /* storage unavailable */
  }
  if (muted) stopReactor()
  else play('toggle') // audible confirmation when re-enabling
  return !muted
}

export function isSoundOn(): boolean {
  return !muted
}

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    ctx = new AC()
  }
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

/** One shaped tone. gain stays low; the envelope avoids clicks. */
function tone(freq: number, start: number, dur: number, peak: number, type: OscillatorType = 'sine') {
  const ac = ctx
  if (!ac) return
  const osc = ac.createOscillator()
  const gain = ac.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, start)
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  osc.connect(gain).connect(ac.destination)
  osc.start(start)
  osc.stop(start + dur + 0.02)
}

// Two-note motifs (Hz). Rising = affirmative, falling = dismissive.
const CUES: Record<Cue, { notes: [number, number?]; dur: number; peak: number; type?: OscillatorType }> = {
  open: { notes: [523.25, 783.99], dur: 0.12, peak: 0.05 }, // C5 → G5
  close: { notes: [523.25, 392.0], dur: 0.1, peak: 0.04 }, // C5 → G4
  send: { notes: [659.25], dur: 0.08, peak: 0.05, type: 'triangle' }, // E5 tick
  seal: { notes: [659.25, 987.77], dur: 0.16, peak: 0.055 }, // E5 → B5
  'listen-on': { notes: [440.0, 659.25], dur: 0.14, peak: 0.05 }, // A4 → E5
  'listen-off': { notes: [659.25, 440.0], dur: 0.12, peak: 0.045 }, // E5 → A4
  toggle: { notes: [880.0], dur: 0.06, peak: 0.04, type: 'triangle' }, // A5 blip
  error: { notes: [220.0, 180.0], dur: 0.18, peak: 0.05, type: 'sawtooth' },
}

/* ── Ambient reactor drone ──────────────────────────────────────────────
 * A continuous, almost-subliminal bed so the console feels powered on rather
 * than silent-until-poked. Two detuned low sines + a faint partial through a
 * slow-moving lowpass; a master gain kept very low. `setReactorLevel` spins it
 * up as KIVA thinks/speaks and settles it at rest. Honors mute like the cues.
 */
type Reactor = {
  master: GainNode
  filter: BiquadFilterNode
  oscs: OscillatorNode[]
  lfo: OscillatorNode
}
let reactor: Reactor | null = null
let reactorLevel = 0.12
let reactorVolume = 0.6 // 0..1 user-set loudness multiplier

const REACTOR_BASE_GAIN = 0.02

/** Effective resting gain given the current state level and user volume. */
function reactorGain() {
  return REACTOR_BASE_GAIN * reactorVolume * (0.7 + reactorLevel * 2.4)
}

export function startReactor() {
  if (muted || reactor) return
  const ac = context()
  if (!ac) return
  const master = ac.createGain()
  master.gain.setValueAtTime(reactorGain(), ac.currentTime)
  const filter = ac.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(220, ac.currentTime)
  filter.Q.setValueAtTime(0.7, ac.currentTime)
  // Slow cutoff movement so the bed breathes instead of sitting flat.
  const lfo = ac.createOscillator()
  const lfoGain = ac.createGain()
  lfo.frequency.setValueAtTime(0.07, ac.currentTime)
  lfoGain.gain.setValueAtTime(60, ac.currentTime)
  lfo.connect(lfoGain).connect(filter.frequency)
  const oscs = [55, 55.3, 110].map((f, i) => {
    const o = ac.createOscillator()
    o.type = i === 2 ? 'triangle' : 'sine'
    o.frequency.setValueAtTime(f, ac.currentTime)
    const g = ac.createGain()
    g.gain.setValueAtTime(i === 2 ? 0.25 : 1, ac.currentTime)
    o.connect(g).connect(filter)
    o.start()
    return o
  })
  filter.connect(master).connect(ac.destination)
  lfo.start()
  reactor = { master, filter, oscs, lfo }
}

export function stopReactor() {
  if (!reactor) return
  const ac = ctx
  const r = reactor
  reactor = null
  if (!ac) return
  const t = ac.currentTime
  r.master.gain.cancelScheduledValues(t)
  r.master.gain.setValueAtTime(r.master.gain.value, t)
  r.master.gain.exponentialRampToValueAtTime(0.0001, t + 0.4)
  setTimeout(() => {
    try {
      r.oscs.forEach((o) => o.stop())
      r.lfo.stop()
    } catch {
      /* already stopped */
    }
  }, 460)
}

/** 0..1 — how "spun up" the reactor is; maps to gain + brightness. */
export function setReactorLevel(level: number) {
  reactorLevel = Math.max(0, Math.min(1, level))
  if (!reactor || !ctx) return
  const t = ctx.currentTime
  reactor.master.gain.cancelScheduledValues(t)
  reactor.master.gain.exponentialRampToValueAtTime(Math.max(0.0001, reactorGain()), t + 0.6)
  reactor.filter.frequency.cancelScheduledValues(t)
  reactor.filter.frequency.linearRampToValueAtTime(180 + reactorLevel * 520, t + 0.6)
}

/** Set the user's reactor loudness (0..1); applies live if running. */
export function setReactorVolume(v: number) {
  reactorVolume = Math.max(0, Math.min(1, v))
  if (!reactor || !ctx) return
  const t = ctx.currentTime
  reactor.master.gain.cancelScheduledValues(t)
  reactor.master.gain.exponentialRampToValueAtTime(Math.max(0.0001, reactorGain()), t + 0.3)
}

export function play(cue: Cue) {
  if (muted) return
  const ac = context()
  if (!ac) return
  const spec = CUES[cue]
  const now = ac.currentTime
  tone(spec.notes[0], now, spec.dur, spec.peak, spec.type)
  if (spec.notes[1] != null) tone(spec.notes[1], now + spec.dur * 0.55, spec.dur, spec.peak * 0.9, spec.type)
}
