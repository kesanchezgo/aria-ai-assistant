import { useEffect, useMemo, useState } from 'react'

/**
 * Shared live-telemetry primitives so the console and the HUD read as the same
 * powered-on instrument — one clock, the same needles, everywhere KIVA lives.
 *
 * `useLiveTelemetry` owns a single low-frequency heartbeat and prefers real
 * signals (the last reply's latency, live streaming throughput) over ambient
 * drift. `Readout` is the faint labelled value used in the margins.
 */

export type Telemetry = { clock: string; coh: string; lat: string; thru: string }

export function useLiveTelemetry(latencyMs?: number | null, thru?: number | null): Telemetry {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000)
    return () => clearInterval(id)
  }, [])

  return useMemo(() => {
    const now = new Date()
    const hh = String(now.getUTCHours()).padStart(2, '0')
    const mm = String(now.getUTCMinutes()).padStart(2, '0')
    const ss = String(now.getUTCSeconds()).padStart(2, '0')
    const wave = Math.sin(tick / 7)
    return {
      clock: `${hh}:${mm}:${ss}Z`,
      coh: `${(99.1 + wave * 0.4).toFixed(1)}%`,
      // Prefer real turn latency; fall back to an ambient idle drift.
      lat: latencyMs != null ? `${latencyMs}ms` : `${Math.round(46 + wave * 9)}ms`,
      // Live throughput while streaming; otherwise a quiet resting draw.
      thru: thru != null ? `${thru} t/s` : `${Math.round(24 + Math.cos(tick / 5) * 10)} t/s`,
    }
  }, [tick, latencyMs, thru])
}

/** A single margin readout — a faint labelled value with a state pip. */
export function Readout({ label, value, color, align = 'left' }: { label: string; value: string; color: string; align?: 'left' | 'right' }) {
  return (
    <div className={`flex items-center gap-2 ${align === 'right' ? 'flex-row-reverse' : ''}`}>
      <span className="size-1 rounded-full" style={{ backgroundColor: color, boxShadow: `0 0 5px ${color}` }} />
      <span className="font-mono text-[9px] leading-none tracking-[0.24em] text-ink-800">{label}</span>
      <span className="font-mono text-[9px] leading-none tracking-[0.18em] text-ink-600 tabular-nums">{value}</span>
    </div>
  )
}
