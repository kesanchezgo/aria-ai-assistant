/**
 * useTurnStream — capa React del ciclo de turno (extracción 3/3 de
 * MainWindow). La lógica vive en lib/turnStream.ts (framework-agnostic,
 * testeada con node:test); este hook SOLO construye las deps desde el
 * estado del componente y expone sendPromptWithBackend. Sin comportamiento
 * propio: ver docs/turn-stream-contract.md.
 */
import { play } from '../../lib/sound'
import { consolidateTurn } from '../../lib/memoryBridge'
import { sendWithOpenAiProviderStreaming } from '../../lib/chatProvider'
import {
  runTurnStream,
  type TurnStreamDeps,
  type TurnStatsSnapshot,
  type TurnCounters,
  type TurnMessageDraft,
  type TurnRuntimeConfig,
} from '../../lib/turnStream'
import type { SentenceTTSScheduler } from '../../lib/sentenceTTS'
import type { AriaApiClient } from '../../lib/ariaApi'

/** Deps que el hook inyecta por su cuenta (no vienen del componente). */
type HookSuppliedDeps =
  | 'sendWithOpenAiProviderStreaming'
  | 'consolidateTurn'
  | 'play'
  | 'nowClock'

/** Lo que MainWindow aporta: estado, refs y callbacks del ciclo del turno. */
export type UseTurnStreamInputs<F = unknown> = Omit<
  TurnStreamDeps<F>,
  HookSuppliedDeps
>

const nowClock = () => {
  return new Date().toLocaleTimeString('en', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export const useTurnStream = <F = unknown>(inputs: UseTurnStreamInputs<F>) => {
  const sendPromptWithBackend = async (
    prompt: string,
    fallbackText: string,
    signal?: AbortSignal,
    allowRecovery = true,
    imageBase64?: string,
  ) => {
    const deps: TurnStreamDeps<F> = {
      ...inputs,
      play,
      nowClock,
      sendWithOpenAiProviderStreaming,
      consolidateTurn,
    }
    await runTurnStream(deps, { prompt, fallbackText, signal, allowRecovery, imageBase64 })
  }
  return { sendPromptWithBackend }
}

// Re-export de tipos usados por el llamador al construir las inputs.
export type {
  TurnStreamDeps,
  TurnStatsSnapshot,
  TurnCounters,
  TurnMessageDraft,
  TurnRuntimeConfig,
}
export type { SentenceTTSScheduler, AriaApiClient }
