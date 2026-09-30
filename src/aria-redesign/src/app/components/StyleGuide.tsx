import { CognitiveCore, type CognitiveCoreState } from './CognitiveCore'
import { CodeBlock } from './CodeBlock'

const TOKENS = [
  { name: 'obsidian', value: '#08090A', note: 'Canvas base' },
  { name: 'surface', value: '#0F1115', note: 'Paneles flotantes' },
  { name: 'surface-deep', value: '#0B0D11', note: 'Bloques de código' },
  { name: 'sky-core', value: '#38BDF8', note: 'Activo · enlaces causales' },
  { name: 'amber-tac', value: '#F59E0B', note: 'Advertencia · memoria inmutable' },
  { name: 'emerald-ok', value: '#10B981', note: 'Audio vivo · estado OK' },
  { name: 'ink-100', value: '#F4F4F5', note: 'Texto editorial' },
  { name: 'ink-400', value: '#B4B4BD', note: 'Texto secundario' },
  { name: 'ink-600', value: '#8B8B95', note: 'Metadatos · muted' },
]

const STATES: { state: CognitiveCoreState; label: string; hz: string }[] = [
  { state: 'idle', label: 'IDLE', hz: 'pulse 0.2 Hz · cian' },
  { state: 'listening', label: 'LISTENING', hz: 'arcos ← amplitud · esmeralda' },
  { state: 'thinking', label: 'THINKING', hz: 'órbita rápida · ámbar' },
  { state: 'speaking', label: 'SPEAKING', hz: 'núcleo activo · cian' },
]

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-hairline pt-6">
      <h2 className="mb-4 font-mono text-[11px] tracking-[0.3em] text-sky-core/70">{title}</h2>
      {children}
    </section>
  )
}

/** StyleGuide — the design system as a live reference, not a PDF. */
export function StyleGuide({ onExit }: { onExit: () => void }) {
  return (
    <div className="fixed inset-0 z-[85] overflow-y-auto bg-obsidian text-ink-100">
      <header className="fixed inset-x-0 top-0 z-30 flex h-8 items-center justify-between border-b border-hairline bg-surface/70 px-4 backdrop-blur-2xl">
        <span className="font-mono text-[11px] tracking-[0.2em] text-ink-400">
          KIVA <span className="text-ink-600">//</span> DESIGN TOKENS
        </span>
        <button
          onClick={onExit}
          className="font-mono text-[10px] tracking-[0.2em] text-ink-600 transition-colors hover:text-ink-100"
        >
          [BACK TO CONSOLE]
        </button>
      </header>

      <div className="mx-auto max-w-4xl space-y-8 px-6 pt-16 pb-20">
        <div>
          <div className="font-mono text-[11px] tracking-[0.35em] text-ink-400">
            TACTICAL HUD <span className="text-ink-600">//</span> COGNITIVE CONSOLE
          </div>
          <h1 className="mt-2 text-3xl leading-tight font-light tracking-tight">
            Guía de estilos <span className="text-ink-600">·</span> Core Obsidian
          </h1>
        </div>

        <Block title="COLOR TOKENS">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {TOKENS.map((t) => (
              <div key={t.name} className="rounded-lg border border-hairline bg-surface/50 p-3">
                <div
                  className="mb-3 h-12 w-full rounded-md border border-hairline"
                  style={{ backgroundColor: t.value }}
                />
                <div className="font-mono text-[11px] text-ink-100">{t.name}</div>
                <div className="font-mono text-[10px] tracking-wide text-ink-600">{t.value}</div>
                <div className="mt-1 text-[11px] text-ink-400">{t.note}</div>
              </div>
            ))}
          </div>
        </Block>

        <Block title="TYPOGRAPHY">
          <div className="space-y-4">
            <div className="rounded-lg border border-hairline bg-surface/50 p-4">
              <div className="mb-2 font-mono text-[10px] tracking-[0.2em] text-ink-600">
                GEIST SANS · EDITORIAL
              </div>
              <p className="text-[22px] leading-snug">La memoria inmutable nunca se reescribe.</p>
              <p className="mt-1 text-[15px] leading-relaxed text-ink-400">
                Texto de lectura a 15px, leading relajado, para el stream documental.
              </p>
            </div>
            <div className="rounded-lg border border-hairline bg-surface/50 p-4">
              <div className="mb-2 font-mono text-[10px] tracking-[0.2em] text-ink-600">
                JETBRAINS MONO · METADATA
              </div>
              <p className="font-mono text-[11px] tracking-[0.15em] text-ink-100">
                [CORE: v6 OPERATIONAL] · [MEMORY: 121 PASS] · [LATENCY: 2.4ms]
              </p>
            </div>
          </div>
        </Block>

        <Block title="COGNITIVE CORE · STATES">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {STATES.map((s) => (
              <div
                key={s.state}
                className="flex flex-col items-center gap-3 rounded-lg border border-hairline bg-surface/50 py-6"
              >
                <CognitiveCore size={92} state={s.state} amplitude={s.state === 'listening' ? 0.7 : 0} />
                <div className="text-center">
                  <div className="font-mono text-[11px] tracking-[0.2em] text-ink-100">{s.label}</div>
                  <div className="mt-0.5 font-mono text-[9px] tracking-wide text-ink-600">{s.hz}</div>
                </div>
              </div>
            ))}
          </div>
        </Block>

        <Block title="CODE BLOCK">
          <CodeBlock
            lang="JAVA"
            value={`public MemoryView resolve(GraphNode node, Operator op) {
    if (!node.tenantId().equals(op.tenantId())) {
        throw new TenantIsolationException(node.id(), op.id());
    }
    return causalGate.project(node, op.trustLevel());
}`}
          />
        </Block>
      </div>
    </div>
  )
}
