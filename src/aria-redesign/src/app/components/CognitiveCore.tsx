import { useId } from 'react'
import { motion, useReducedMotion } from 'motion/react'

export type CognitiveCoreState = 'idle' | 'listening' | 'thinking' | 'speaking'

interface CognitiveCoreProps {
  state: CognitiveCoreState
  amplitude?: number
  size?: number
  accent?: string
  muted?: boolean
  onClick?: () => void
  className?: string
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const stateLabel: Record<CognitiveCoreState, string> = {
  idle: 'KIVA en espera',
  listening: 'KIVA escuchando',
  thinking: 'KIVA procesando',
  speaking: 'KIVA hablando',
}

export default function CognitiveCore({
  state,
  amplitude = 0,
  size = 42,
  accent = '#38BDF8',
  muted = false,
  onClick,
  className = '',
}: CognitiveCoreProps) {
  const reducedMotion = useReducedMotion()
  const rawId = useId()
  const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '')
  const level = clamp(amplitude, 0, 1)
  const interactive = typeof onClick === 'function'
  const coreOpacity = muted ? 0.5 : 1
  const baseRadius = 12 + level * 3

  const orbitalAnimation = reducedMotion
    ? undefined
    : state === 'thinking'
      ? { rotate: 360 }
      : state === 'idle'
        ? { rotate: 360 }
        : undefined

  const orbitalTransition = reducedMotion
    ? undefined
    : state === 'thinking'
      ? { duration: 7, repeat: Number.POSITIVE_INFINITY, ease: 'linear' as const }
      : { duration: 26, repeat: Number.POSITIVE_INFINITY, ease: 'linear' as const }

  const breathingAnimation = reducedMotion
    ? undefined
    : state === 'idle'
      ? { scale: [1, 1.045, 1], opacity: [0.78, 1, 0.78] }
      : state === 'listening'
        ? { scale: [1, 1 + level * 0.08, 1], opacity: [0.72, 1, 0.72] }
        : { scale: [1, 1.025, 1], opacity: [0.82, 1, 0.82] }

  const breathingTransition = reducedMotion
    ? undefined
    : state === 'idle'
      ? { duration: 5, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' as const }
      : { duration: 1.2, repeat: Number.POSITIVE_INFINITY, ease: 'easeInOut' as const }

  return (
    <motion.button
      type="button"
      aria-label={stateLabel[state]}
      aria-pressed={interactive ? undefined : false}
      disabled={!interactive}
      onClick={onClick}
      className={`relative inline-flex shrink-0 items-center justify-center ${interactive ? 'cursor-pointer' : 'cursor-default'} ${className}`}
      style={{ width: size, height: size, opacity: coreOpacity }}
      animate={breathingAnimation}
      transition={breathingTransition}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        role="img"
        aria-hidden="true"
        className="overflow-visible"
      >
        <defs>
          <radialGradient id={`${id}-core`} cx="42%" cy="36%" r="70%">
            <stop offset="0%" stopColor="#E0F2FE" stopOpacity="0.95" />
            <stop offset="28%" stopColor={accent} stopOpacity="0.82" />
            <stop offset="72%" stopColor="#0F172A" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#090A0C" stopOpacity="1" />
          </radialGradient>
          <filter id={`${id}-glow`} x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <circle cx="32" cy="32" r="27" fill="none" stroke={accent} strokeOpacity="0.08" />
        <motion.g animate={orbitalAnimation} transition={orbitalTransition} style={{ transformOrigin: '32px 32px' }}>
          <ellipse cx="32" cy="32" rx="25" ry="10" fill="none" stroke={accent} strokeOpacity={state === 'thinking' ? 0.62 : 0.34} strokeWidth="0.8" />
          <ellipse cx="32" cy="32" rx="25" ry="10" fill="none" stroke={accent} strokeOpacity="0.16" strokeWidth="0.8" transform="rotate(60 32 32)" />
          <circle cx="57" cy="32" r="1.1" fill={accent} fillOpacity={state === 'thinking' ? 0.9 : 0.5} />
          <circle cx="7" cy="32" r="0.8" fill={accent} fillOpacity="0.45" />
        </motion.g>

        {state === 'speaking' && !reducedMotion
          ? [0, 1].map((wave) => (
              <motion.circle
                key={`wave-${wave}`}
                cx="32"
                cy="32"
                r={16 + wave * 4}
                fill="none"
                stroke={accent}
                strokeWidth="0.8"
                animate={{ scale: [0.82, 1.26], opacity: [0.54, 0] }}
                transition={{ duration: 1.8, repeat: Number.POSITIVE_INFINITY, delay: wave * 0.9, ease: 'easeOut' }}
                style={{ transformOrigin: '32px 32px' }}
              />
            ))
          : null}

        {state === 'listening' ? (
          <circle
            cx="32"
            cy="32"
            r={19 + level * 5}
            fill="none"
            stroke={accent}
            strokeWidth="0.8"
            strokeOpacity={0.36 + level * 0.45}
            strokeDasharray="2 3"
          />
        ) : null}

        <circle cx="32" cy="32" r={baseRadius} fill={`url(#${id}-core)`} filter={`url(#${id}-glow)`} />
        <circle cx="32" cy="32" r="4" fill="#E0F2FE" fillOpacity="0.68" />
        <circle cx="30.8" cy="30.5" r="1.2" fill="#FFFFFF" fillOpacity="0.9" />
      </svg>
    </motion.button>
  )
}
