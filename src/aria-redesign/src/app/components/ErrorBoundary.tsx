import { Component, type ErrorInfo, type ReactNode } from 'react'

interface ErrorBoundaryState {
  error: Error | null
}

/** Última barrera: un crash de React muestra un panel de recuperación en vez
 *  de una ventana en blanco (el HUD y la consola montan esto en su raíz). */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[KIVA] render crash:', error, info.componentStack)
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-obsidian p-8 text-center font-mono text-ink-100">
          <div className="text-[11px] tracking-[0.3em] text-amber-tac">KIVA // ERROR DE INTERFAZ</div>
          <p className="max-w-md text-[13px] leading-relaxed text-ink-400">
            La interfaz se recuperó de un error. Tu sesión y memoria están intactas.
          </p>
          <pre className="max-w-lg overflow-auto rounded-lg border border-hairline bg-surface/50 p-3 text-left text-[11px] text-ink-600">
            {this.state.error.message}
          </pre>
          <button
            type="button"
            onClick={() => { this.setState({ error: null }) }}
            className="rounded-lg border border-sky-core/50 px-4 py-2 text-[11px] tracking-[0.2em] text-sky-core transition-colors hover:bg-sky-core/10"
          >
            REINTENTAR
          </button>
          <button
            type="button"
            onClick={() => { window.location.reload() }}
            className="rounded-lg border border-hairline px-4 py-2 text-[11px] tracking-[0.2em] text-ink-400 transition-colors hover:text-ink-100"
          >
            RECARGAR
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
