import { useEffect, useRef, useState } from 'react'
import { CodeBlock } from './CodeBlock'
import { FOCUS_REASON, MODES, type Inspector, type Mode, type Segment, type Turn, type TurnFocus } from '../lib/kiva'

/**
 * Live micro-seal above each KIVA reply — the twin visibly declares how it
 * approached this turn. In AUTO it reasons freely and self-selects the register;
 * a shift announces itself. This is the JARVIS-like touch: KIVA decides, the
 * human doesn't drive a mode selector.
 */
function FocusSeal({ focus, modes }: { focus: TurnFocus; modes: Mode[] }) {
  const mode = modes.find((m) => m.id === focus.modeId) ?? modes[modes.length - 1]
  const free = focus.auto && focus.modeId === 'general'

  // Free reasoning reads as titanium/sky; a specialized register wears its accent.
  const color = free ? '#38bdf8' : mode.accent
  const label = !focus.auto
    ? `lente fija · ${mode.label}`
    : free
      ? 'razonando libre'
      : focus.shifted
        ? `reenfoqué · ${mode.label}`
        : `foco · ${mode.label}`

  // KIVA thinks out loud when it self-selects a register (AUTO) — most vividly
  // the moment it re-focuses. A pinned lens is the human's choice, so no rationale.
  const reason = focus.auto && (focus.shifted || free) ? FOCUS_REASON[focus.modeId] : null

  return (
    <div className="animate-seal mb-2.5">
      <div className="flex items-center gap-2">
        <span className="animate-spark" style={{ color }}>
          {/* four-point spark — the moment KIVA commits to a register */}
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l1.7 6.3L20 11l-6.3 1.7L12 21l-1.7-8.3L4 11l6.3-1.7L12 3Z" />
          </svg>
        </span>
        <span className="font-mono text-[10px] tracking-[0.22em] uppercase" style={{ color }}>
          {label}
        </span>
        <span className="h-px flex-1 max-w-[64px]" style={{ background: `linear-gradient(90deg, ${color}55, transparent)` }} />
      </div>
      {reason && (
        <div className="mt-1.5 flex items-start gap-2 pl-[4px]">
          <span className="mt-[6px] h-2.5 w-px shrink-0" style={{ backgroundColor: color, opacity: 0.45 }} />
          <span className="font-mono text-[10px] leading-relaxed tracking-[0.02em] text-ink-400 italic">
            {reason}
          </span>
        </div>
      )}
    </div>
  )
}

/** Reveals text at ~12ms per character, matching the ARIA stream cadence.
 *  Honours prefers-reduced-motion by revealing the full text at once. */
function Typewriter({ text }: { text: string }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    const reduce =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      setN(text.length)
      return
    }
    setN(0)
    const iv = setInterval(() => {
      setN((v) => {
        if (v >= text.length) {
          clearInterval(iv)
          return v
        }
        return v + 1
      })
    }, 12)
    return () => clearInterval(iv)
  }, [text])
  return (
    <>
      {text.slice(0, n)}
      {n < text.length && <span className="text-sky-core">▍</span>}
    </>
  )
}

function Body({ segments, streaming }: { segments: Segment[]; streaming?: boolean }) {
  return (
    <div className="space-y-3">
      {segments.map((seg, i) => {
        if (seg.kind === 'code') return <CodeBlock key={i} lang={seg.lang} value={seg.value} />
        if (seg.kind === 'quote')
          return (
            <blockquote
              key={i}
              className="border-l-2 border-sky-core/40 pl-4 text-[15px] leading-[1.7] tracking-[-0.004em] text-pretty text-ink-400 italic"
            >
              {seg.value}
            </blockquote>
          )
        return (
          <p key={i} className="text-[15.5px] leading-[1.72] tracking-[-0.006em] text-pretty text-ink-100">
            {streaming ? <Typewriter text={seg.value} /> : seg.value}
          </p>
        )
      })}
    </div>
  )
}

function CognitiveInspector({ data }: { data: Inspector }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mb-3">
      <button
        onClick={() => setOpen((v) => !v)}
        className="group flex items-center gap-2 rounded-md border border-hairline bg-surface/60 px-2.5 py-1 font-mono text-[11px] tracking-[0.08em] backdrop-blur-xl transition-colors hover:border-hairline-strong"
      >
        <span
          className="size-1.5 rounded-full bg-sky-core"
          style={{ boxShadow: '0 0 6px var(--color-sky-core)' }}
        />
        <span className="text-sky-core">{data.layer}: {data.link}</span>
        <span className="text-ink-600">·</span>
        <span className="text-ink-400">Trust: {data.trust.toFixed(1)}</span>
        <span className="text-ink-600">·</span>
        <span className="text-ink-400">Latency: {data.latency.toFixed(1)}s</span>
        <span className="text-ink-600 transition-transform group-hover:text-ink-400">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="animate-rise mt-1.5 ml-2 space-y-1 border-l border-hairline pl-3">
          {data.sources.map((s) => (
            <div key={s.id} className="font-mono text-[11px] leading-relaxed">
              <span className="text-emerald-ok">◇ {s.label}</span>
              <span className="ml-2 text-ink-600">{s.id}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function ConversationStream({ turns, modes = MODES }: { turns: Turn[]; modes?: Mode[] }) {
  // Stagger only the turns present at first paint — a cascade on load reads as the
  // session materialising. Turns appended live (a new reply) must enter at once,
  // not wait behind a delay meant for the initial batch.
  const initialCount = useRef(turns.length)
  return (
    <div className="mx-auto w-full max-w-3xl px-6 pt-16 pb-44">
      <div>
        {turns.map((turn, i) => (
          <article
            key={turn.id}
            className="animate-rise border-b border-white/[0.04] py-6 last:border-b-0"
            style={{ animationDelay: i < initialCount.current ? `${Math.min(i, 6) * 40}ms` : '0ms' }}
          >
            {turn.role === 'operator' ? (
              <div>
                <div className="mb-1.5 font-mono text-[10.5px] tracking-[0.18em] text-ink-600 uppercase">
                  ❯ [{turn.operator}]
                </div>
                <div className="text-[14.5px] leading-[1.65] tracking-[-0.004em] text-pretty text-ink-400">
                  {turn.segments.map((s) => (s.kind === 'text' ? s.value : '')).join(' ')}
                </div>
              </div>
            ) : (
              <div>
                <div className="mb-2 flex items-center gap-2 font-mono text-[10.5px] tracking-[0.28em] text-sky-core/80 uppercase">
                  <span aria-hidden>◇</span> KIVA
                  <span className="h-px w-6 bg-gradient-to-r from-sky-core/40 to-transparent" />
                </div>
                {turn.focus && <FocusSeal focus={turn.focus} modes={modes} />}
                {turn.inspector && <CognitiveInspector data={turn.inspector} />}
                <Body segments={turn.segments} streaming={turn.streaming} />
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  )
}
