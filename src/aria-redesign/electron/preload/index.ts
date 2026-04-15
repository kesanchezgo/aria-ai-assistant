import { contextBridge, ipcRenderer } from 'electron'

interface ApiProxyStreamEvent {
  requestId: string
  type: 'chunk' | 'done' | 'error'
  chunk?: string
  status?: number
  body?: string
  error?: string
}

contextBridge.exposeInMainWorld('ariaDesktop', {
  getRuntimeConfig: () => ipcRenderer.invoke('aria:get-runtime-config'),
  loadSessionBundle: (bundlePath?: string) =>
    ipcRenderer.invoke('aria:load-session-bundle', bundlePath),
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
})
