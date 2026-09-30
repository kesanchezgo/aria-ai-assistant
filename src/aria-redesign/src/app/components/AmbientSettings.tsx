/* El archivo exporta componentes + hooks de lectura de prefs (convención del
   proyecto, ver ThemeContext): fast-refresh de HMR no aplica aquí. */
/* eslint-disable react-refresh/only-export-components */
import { useEffect, useState } from 'react'
import { setReactorVolume } from '../../lib/sound'

type AmbientKey = 'fieldIntensity' | 'murmurs' | 'reactor' | 'reactorVolume' | 'bootOnLaunch'

function readAmbient(): Record<string, number | boolean> {
  try {
    return (JSON.parse(window.localStorage.getItem('kiva-settings') || '{}')?.ambient ?? {}) as Record<string, number | boolean>
  } catch {
    return {}
  }
}

function writeAmbient(key: AmbientKey, value: number | boolean) {
  try {
    const raw = JSON.parse(window.localStorage.getItem('kiva-settings') || '{}')
    if (!raw.ambient) raw.ambient = {}
    raw.ambient[key] = value
    window.localStorage.setItem('kiva-settings', JSON.stringify(raw))
    window.dispatchEvent(new StorageEvent('storage', { key: 'kiva-settings', newValue: JSON.stringify(raw) }))
  } catch {
    /* storage unavailable */
  }
}

/** Lee una preferencia booleana de ambiente y se re-sincroniza cuando
    AmbientToggle la escribe (mismo documento: el StorageEvent se emite a mano). */
export function useAmbientFlag(key: AmbientKey): boolean {
  const [value, setValue] = useState(() => readAmbient()[key] !== false)
  useEffect(() => {
    const sync = () => setValue(readAmbient()[key] !== false)
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])
  return value
}

/** Igual que useAmbientFlag pero para valores numéricos (sliders). */
export function useAmbientNumber(key: AmbientKey, fallback: number): number {
  const [value, setValue] = useState(() => {
    const raw = readAmbient()[key]
    return typeof raw === 'number' ? raw : fallback
  })
  useEffect(() => {
    const sync = () => {
      const raw = readAmbient()[key]
      setValue(typeof raw === 'number' ? raw : fallback)
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key, fallback])
  return value
}

export function AmbientSlider({ fieldKey, min, max, step }: { fieldKey: AmbientKey; min: number; max: number; step: number }) {
  const [value, setValue] = useState(() => Number(readAmbient()[fieldKey] ?? (fieldKey === 'reactorVolume' ? 0.6 : 1)))
  useEffect(() => { if (fieldKey === 'reactorVolume') setReactorVolume(value) }, [value, fieldKey])
  return (
    <div className="flex items-center gap-3">
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(event) => { const next = Number(event.target.value); setValue(next); writeAmbient(fieldKey, next) }}
        className="h-1 w-40 cursor-pointer appearance-none rounded-full"
        style={{ accentColor: 'var(--aria-primary)', backgroundColor: 'var(--aria-border)' }}
      />
      <span className="w-16 text-right font-mono text-[11px] tabular-nums" style={{ color: 'var(--aria-text-muted)' }}>
        {value % 1 === 0 ? value : value.toFixed(2)}
      </span>
    </div>
  )
}

export function AmbientToggle({ fieldKey }: { fieldKey: AmbientKey }) {
  const [on, setOn] = useState(() => readAmbient()[fieldKey] !== false)
  return (
    <button type="button" onClick={() => { const next = !on; setOn(next); writeAmbient(fieldKey, next) }}
      className="relative h-5 w-9 rounded-full border transition-colors duration-300"
      style={{ borderColor: 'var(--aria-border-dim)', backgroundColor: on ? 'var(--aria-primary)' : 'transparent' }}
      role="switch" aria-checked={on}>
      <span className="absolute top-0.5 size-3.5 rounded-full"
        style={{ left: on ? 'calc(100% - 1.125rem)' : '0.125rem', backgroundColor: on ? 'var(--aria-bg-deep)' : 'var(--aria-text-muted)', transition: 'left 0.3s cubic-bezier(0.34,1.56,0.64,1), background-color 0.2s ease' }}
      />
    </button>
  )
}
