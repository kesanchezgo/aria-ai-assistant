import { useState } from 'react'
import { play } from '../../lib/sound'

function CopyGlyph({ done }: { done: boolean }) {
  return done ? (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 12.5 9 17.5 20 6.5" />
    </svg>
  ) : (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M15 5H6a2 2 0 0 0-2 2v9" />
    </svg>
  )
}

export function CodeBlock({ lang, value }: { lang: string; value: string }) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      play('toggle')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* clipboard unavailable */
    }
  }

  return (
    <div className="my-4 overflow-hidden rounded-lg border border-hairline bg-surface-deep">
      <div className="flex items-center justify-between border-b border-hairline px-3 py-1.5">
        <span className="font-mono text-[10px] tracking-[0.2em] text-ink-400">{lang}</span>
        <button
          onClick={copy}
          aria-label={copied ? 'Código copiado' : 'Copiar código'}
          className={`flex items-center gap-1.5 font-mono text-[10px] tracking-[0.2em] transition-colors ${
            copied ? 'text-emerald-ok' : 'text-ink-600 hover:text-sky-core'
          }`}
        >
          <CopyGlyph done={copied} />
          <span className="w-[3.5em] text-left">{copied ? 'COPIED' : 'COPY'}</span>
        </button>
      </div>
      <div className="flex overflow-x-auto">
        {/* Line gutter — decorative, excluded from selection & clipboard */}
        <div
          aria-hidden
          className="shrink-0 select-none border-r border-hairline px-3 py-3 text-right font-mono text-[12.5px] leading-relaxed text-ink-600 tabular-nums"
        >
          {value.split('\n').map((_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <pre className="min-w-0 flex-1 px-4 py-3">
          <code className="font-mono text-[12.5px] leading-relaxed text-ink-100">{value}</code>
        </pre>
      </div>
    </div>
  )
}
