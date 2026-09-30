import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * HelpDot — an on-demand "?" affordance. Hand-drawn glyph (no icon library);
 * clicking reveals a portalled popover so it never clips inside the scrolling
 * settings body. Closes on outside-click, Escape, or scroll.
 */
export function HelpDot({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return
    const r = btnRef.current.getBoundingClientRect()
    const W = 268
    let left = r.left + r.width / 2 - W / 2
    left = Math.max(12, Math.min(left, window.innerWidth - W - 12))
    setPos({ top: r.bottom + 8, left })
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (
        btnRef.current?.contains(e.target as Node) ||
        popRef.current?.contains(e.target as Node)
      )
        return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const onScroll = () => setOpen(false)
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Qué es ${label}`}
        aria-expanded={open}
        className="grid size-4 shrink-0 place-items-center rounded-full border transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
        style={{
          borderColor: open ? 'var(--color-sky-core)' : 'var(--color-hairline-strong)',
          color: open ? 'var(--color-sky-core)' : 'var(--color-ink-600)',
          backgroundColor: open ? 'color-mix(in srgb, var(--color-sky-core) 12%, transparent)' : 'transparent',
        }}
      >
        <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4.4 4.4a1.7 1.7 0 1 1 2.5 1.5c-.6.35-.9.7-.9 1.35" />
          <circle cx="6" cy="9.2" r="0.55" fill="currentColor" stroke="none" />
        </svg>
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            role="tooltip"
            className="animate-rise fixed z-[70] w-[268px] rounded-lg border border-hairline-strong bg-surface/95 p-3 shadow-2xl backdrop-blur-xl"
            style={{ top: pos.top, left: pos.left }}
          >
            <div className="mb-1 font-mono text-[9px] tracking-[0.18em] text-sky-core">{label}</div>
            <p className="font-mono text-[10.5px] leading-relaxed tracking-[0.02em] text-ink-300">{text}</p>
          </div>,
          document.body,
        )}
    </>
  )
}

export function Field({
  label,
  hint,
  help,
  children,
  stacked,
}: {
  label: string
  hint?: string
  help?: string
  children: ReactNode
  stacked?: boolean
}) {
  return (
    <div
      className={
        stacked
          ? 'space-y-2 py-3.5'
          : 'flex items-center justify-between gap-6 py-3.5'
      }
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[11.5px] tracking-[0.07em] text-ink-100">{label}</span>
          {help && <HelpDot text={help} label={label} />}
        </div>
        {hint && <div className="mt-1 font-mono text-[10px] leading-relaxed tracking-wide text-ink-500">{hint}</div>}
      </div>
      <div className={stacked ? '' : 'shrink-0'}>{children}</div>
    </div>
  )
}

export function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!on)}
      className="relative h-5 w-9 rounded-full border border-hairline transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-sky-core/40 focus-visible:outline-none"
      style={{ backgroundColor: on ? 'var(--color-sky-core)' : 'transparent' }}
      role="switch"
      aria-checked={on}
    >
      <span
        className="absolute top-0.5 size-3.5 rounded-full"
        style={{
          left: on ? 'calc(100% - 1.125rem)' : '0.125rem',
          backgroundColor: on ? 'var(--color-obsidian)' : 'var(--color-ink-400)',
          transition: 'left 0.3s cubic-bezier(0.34,1.56,0.64,1), background-color 0.2s ease',
        }}
      />
    </button>
  )
}

export function Text({
  value,
  onChange,
  mono = true,
  wide,
  password,
  placeholder,
}: {
  value: string
  onChange: (v: string) => void
  mono?: boolean
  wide?: boolean
  password?: boolean
  placeholder?: string
}) {
  return (
    <input
      type={password ? 'password' : 'text'}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`${wide ? 'w-full' : 'w-56'} rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5 ${
        mono ? 'font-mono' : ''
      } text-[11px] text-ink-100 placeholder:text-ink-600 transition-colors focus:border-sky-core/40 focus:outline-none`}
    />
  )
}

export function Num({
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
  unit?: string
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-24 rounded-md border border-hairline bg-surface-deep/60 px-2.5 py-1.5 text-right font-mono text-[11px] text-ink-100 tabular-nums transition-colors focus:border-sky-core/40 focus:outline-none"
      />
      {unit && <span className="w-6 font-mono text-[10px] text-ink-600">{unit}</span>}
    </div>
  )
}

export function Slider({
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  value: number
  min: number
  max: number
  step: number
  unit?: string
  onChange: (v: number) => void
}) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1 w-40 cursor-pointer appearance-none rounded-full bg-hairline-strong accent-sky-core"
      />
      <span className="w-16 text-right font-mono text-[11px] text-ink-400 tabular-nums">
        {value}
        {unit && <span className="text-ink-600"> {unit}</span>}
      </span>
    </div>
  )
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { k: T; label: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div role="group" className="flex rounded-md border border-hairline p-0.5">
      {options.map((o) => {
        const active = o.k === value
        return (
          <button
            key={o.k}
            onClick={() => onChange(o.k)}
            aria-pressed={active}
            className="flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-[10px] tracking-[0.1em] whitespace-nowrap transition-all duration-200 hover:text-ink-100 active:scale-[0.97]"
            style={{
              color: active ? 'var(--color-obsidian)' : 'var(--color-ink-400)',
              backgroundColor: active ? 'var(--color-sky-core)' : 'transparent',
            }}
          >
            {/* shape cue: a filled dot marks the selected segment beyond colour */}
            {active && <span className="size-1 rounded-full bg-current" />}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
