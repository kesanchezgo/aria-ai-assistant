import { contextBridge, ipcRenderer } from 'electron'

/** Espejo de AgentPhaseMark (electron/main/agentLoop.ts): trazas 2b de fase. */
interface AgentPhaseMark {
  phase: 'vendor_wait' | 'stream_round' | 'tool_exec' | 'discovery'
  ms: number
  round: number
  tool?: string
  at: string
}

interface ApiProxyStreamEvent {
  requestId: string
  type: 'chunk' | 'done' | 'error'
  chunk?: string
  status?: number
  body?: string
  error?: string
}

type VoiceEnvEngineName = 'F5' | 'Chatterbox' | 'Kokoro' | 'System'

interface VoiceEngineEnvStatus {
  engine: VoiceEnvEngineName
  status: 'ready' | 'missing-venv' | 'missing-package' | 'installing' | 'python-missing'
  package?: string
  modelCached?: boolean
  detail?: string
}

interface VoiceInstallProgressEvent {
  engine: VoiceEnvEngineName
  line: string
  done: boolean
  ok?: boolean
}

contextBridge.exposeInMainWorld('ariaDesktop', {
  getRuntimeConfig: () => ipcRenderer.invoke('aria:get-runtime-config'),
  setWindowViewMode: (mode: 'panel' | 'overlay') =>
    ipcRenderer.invoke('aria:set-window-view-mode', mode),
  setOverlayMousePassthrough: (enabled: boolean) =>
    ipcRenderer.invoke('aria:set-overlay-mouse-passthrough', enabled),
  openProactiveCenter: () => ipcRenderer.invoke('aria:open-proactive-center'),
  armDisplayCapture: () => ipcRenderer.invoke('aria:arm-display-capture'),
  acceptanceIdentity: () => ipcRenderer.invoke('aria:acceptance-identity') as Promise<{ runId: string | null; dbPath: string | null; acceptance: boolean }>,
  setOperator: (operator: string) =>
    ipcRenderer.invoke('aria:set-operator', operator) as Promise<{ ok: boolean; operator?: string; error?: string; needsOwnerAuth?: boolean; setup?: boolean }>,
  ownerAuthStatus: () =>
    ipcRenderer.invoke('aria:owner-auth-status') as Promise<{ ok: boolean; configured?: boolean; error?: string }>,
  ownerVerify: (payload: { pin: string; setup?: boolean }) =>
    ipcRenderer.invoke('aria:owner-verify', payload) as Promise<{ ok: boolean; operator?: string; error?: string; needsSetup?: boolean }>,
  ownerSetPin: (payload: { currentPin?: string; newPin: string }) =>
    ipcRenderer.invoke('aria:owner-set-pin', payload) as Promise<{ ok: boolean; error?: string }>,
  onOperatorChanged: (listener: (ev: { operator: string }) => void) => {
    const wrapped = (_event: unknown, ev: { operator: string }) => listener(ev)
    ipcRenderer.on('aria:operator-changed', wrapped)
    return () => { ipcRenderer.removeListener('aria:operator-changed', wrapped) }
  },
  selectWhisperFile: (kind: 'executable' | 'model') =>
    ipcRenderer.invoke('aria:select-whisper-file', kind) as Promise<{ ok: boolean; path?: string; error?: string }>,
  visionCapture: () => ipcRenderer.invoke('aria:vision-capture'),
  toolAuditRecent: () =>
    ipcRenderer.invoke('aria:tool-audit-recent') as Promise<{ ok: boolean; data?: Array<{ tool: string; argsJson: string; result: string; ok: boolean; timestamp: string }>; error?: string }>,
  onPlannerReminder: (listener: (ev: { text: string; seed: string; dueIn: number }) => void) => {
    const wrapped = (_event: unknown, ev: { text: string; seed: string; dueIn: number }) => listener(ev)
    ipcRenderer.on('aria:planner-reminder', wrapped)
    return () => { ipcRenderer.removeListener('aria:planner-reminder', wrapped) }
  },
  chatResponseStream: (payload: { input: unknown[]; instructions?: string; requestId: string }) =>
    ipcRenderer.invoke('aria:chat-response-stream', payload),
  chatStreamAbort: (requestId: string) => ipcRenderer.invoke('aria:chat-stream-abort', requestId),
    onChatStreamEvent: (listener: (ev: { requestId: string; type: 'chunk' | 'done' | 'phase'; chunk?: string; error?: string; phase?: AgentPhaseMark }) => void) => {
    const wrapped = (_event: unknown, ev: { requestId: string; type: 'chunk' | 'done' | 'phase'; chunk?: string; error?: string; phase?: AgentPhaseMark }) => listener(ev)
    ipcRenderer.on('aria:chat-stream-event', wrapped)
    return () => { ipcRenderer.removeListener('aria:chat-stream-event', wrapped) }
  },
  onOpenProactiveRequest: (listener: () => void) => {
    const wrapped = () => listener()
    ipcRenderer.on('aria:proactive-open-request', wrapped)
    return () => {
      ipcRenderer.removeListener('aria:proactive-open-request', wrapped)
    }
  },
  loadSessionBundle: (bundlePath?: string) =>
    ipcRenderer.invoke('aria:load-session-bundle', bundlePath),
  saveRuntimeConfig: (payload: {
    api?: Record<string, unknown>
    chat?: Record<string, unknown>
    audio?: Record<string, unknown>
    transcription?: Record<string, unknown>
    overlay?: Record<string, unknown>
    sessionHealth?: Record<string, unknown>
    memory?: Record<string, unknown>
  }) => ipcRenderer.invoke('aria:save-runtime-config', payload),
  listChatModels: (payload?: Record<string, unknown>) =>
    ipcRenderer.invoke('aria:chat-list-models', payload),
  probeChat: (payload?: Record<string, unknown>) =>
    ipcRenderer.invoke('aria:chat-probe', payload),
  sendChatResponse: (payload: { input: unknown[]; instructions?: string }) =>
    ipcRenderer.invoke('aria:chat-response', payload),
  probeApi: (payload?: {
    api?: Record<string, unknown>
  }) => ipcRenderer.invoke('aria:probe-api', payload),
  probeTranscription: (payload?: {
    transcription?: Record<string, unknown>
  }) => ipcRenderer.invoke('aria:probe-transcription', payload),
  apiRequest: (payload: {
    route: string
    method: string
    headers?: Record<string, string>
    body?: string
  }) => ipcRenderer.invoke('aria:api-request', payload),
  startApiRequestStream: (payload: {
    route: string
    method: string
    headers?: Record<string, string>
    body?: string
  }) => ipcRenderer.invoke('aria:api-request-stream-start', payload),
  cancelApiRequestStream: (requestId: string) =>
    ipcRenderer.invoke('aria:api-request-stream-cancel', requestId),
  onApiRequestStreamEvent: (listener: (payload: ApiProxyStreamEvent) => void) => {
    const wrapped = (_event: unknown, payload: ApiProxyStreamEvent) => {
      listener(payload)
    }

    ipcRenderer.on('aria:api-request-stream-event', wrapped)
    return () => {
      ipcRenderer.removeListener('aria:api-request-stream-event', wrapped)
    }
  },
  transcribeAudio: (waveBytes: Uint8Array) =>
    ipcRenderer.invoke('aria:transcribe-audio', waveBytes),
  transcribeAudioWithBridge: (waveBytes: Uint8Array, sessionId: string) =>
    ipcRenderer.invoke('aria:transcribe-audio-bridge', waveBytes, sessionId),
  voiceProbe: () => ipcRenderer.invoke('aria:voice-probe'),
  voiceStop: () => ipcRenderer.invoke('aria:voice-stop'),
  voiceSynthesize: (payload: { text?: string; engine?: string; style?: string; allowWhenDisabled?: boolean }) =>
    ipcRenderer.invoke('aria:voice-synthesize', payload),
  voiceEnvStatus: () => ipcRenderer.invoke('aria:voice-env-status') as Promise<VoiceEngineEnvStatus[]>,
  voiceEnvInstall: (engine: string) =>
    ipcRenderer.invoke('aria:voice-env-install', engine) as Promise<{ ok: boolean; error?: string }>,
  onVoiceInstallProgress: (listener: (payload: VoiceInstallProgressEvent) => void) => {
    const wrapped = (_event: unknown, payload: VoiceInstallProgressEvent) => {
      listener(payload)
    }

    ipcRenderer.on('aria:voice-install-progress', wrapped)
    return () => {
      ipcRenderer.removeListener('aria:voice-install-progress', wrapped)
    }
  },
  memoryStatus: () => ipcRenderer.invoke('aria:memory-status'),
  memoryFactoryReset: (payload: { confirmed?: boolean }) =>
    ipcRenderer.invoke('aria:memory-factory-reset', payload),
  memoryContext: (payload: { query?: string; limit?: number; taskScope?: string; projectId?: string | null; interlocutorName?: string | null }) =>
    ipcRenderer.invoke('aria:memory-context', payload),
  memorySearch: (payload: { query?: string; limit?: number; interlocutorName?: string | null }) =>
    ipcRenderer.invoke('aria:memory-search', payload),
  memoryLog: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('aria:memory-log', payload),
  memoryPreference: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('aria:memory-preference', payload),
  memoryConsolidate: (payload: { prompt?: string; reply?: string }) =>
    ipcRenderer.invoke('aria:memory-consolidate', payload),
  memoryIdentity: () => ipcRenderer.invoke('aria:memory-identity'),
  memoryList: (payload: { kind?: string; query?: string; limit?: number }) =>
    ipcRenderer.invoke('aria:memory-list', payload),
  memoryInvalidate: (payload: { id?: string }) =>
    ipcRenderer.invoke('aria:memory-invalidate', payload),
  memoryTaskSet: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('aria:memory-task-set', payload),
  memoryTaskGet: (payload: { scope?: string; projectId?: string | null; keyName?: string; operatorId?: string }) =>
    ipcRenderer.invoke('aria:memory-task-get', payload),
  memoryTaskClear: (payload: { scope?: string; projectId?: string | null; operatorId?: string }) =>
    ipcRenderer.invoke('aria:memory-task-clear', payload),
  memoryStyloObserve: (payload: { text?: string }) =>
    ipcRenderer.invoke('aria:memory-stylo-observe', payload),
  memoryInterlocutor: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('aria:memory-interlocutor', payload),
  memoryInterlocutorGet: (payload: { name?: string }) =>
    ipcRenderer.invoke('aria:memory-interlocutor-get', payload),
  memoryAspirationAdd: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('aria:memory-aspiration-add', payload),
  memoryForensicLog: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('aria:memory-forensic-log', payload),
  memoryForensicSearch: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('aria:memory-forensic-search', payload),
  memoryErase: (payload: { id?: string; reason?: string }) =>
    ipcRenderer.invoke('aria:memory-erase', payload),
  memoryForensicPurge: (payload: { id?: string; reason?: string }) =>
    ipcRenderer.invoke('aria:memory-forensic-purge', payload),
  memoryDeletePreference: (payload: { keyName?: string }) =>
    ipcRenderer.invoke('aria:memory-delete-preference', payload),
})
