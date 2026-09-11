import type { IpcMain } from 'electron'
import { getMemoryService } from './service'

export interface MemoryIpcResult<T> {
  ok: boolean
  data?: T
  error?: string
}

async function guard<T>(action: () => Promise<T> | T): Promise<MemoryIpcResult<T>> {
  try {
    return { ok: true, data: await action() }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Registers memory IPC handlers. Every handler is failure-isolated: memory
 * problems must degrade to "no memory", never break the chat flow.
 */
export function registerMemoryIpc(ipcMain: IpcMain): void {
  ipcMain.handle('aria:memory-status', () => guard(async () => (await getMemoryService()).status()))
  ipcMain.handle('aria:memory-context', (_event, payload: { query?: string; limit?: number }) =>
    guard(async () => {
      const service = await getMemoryService()
      return service.context(payload?.query ?? '', payload?.limit ?? 5)
    }),
  )
  ipcMain.handle('aria:memory-search', (_event, payload: { query?: string; limit?: number }) =>
    guard(async () => (await getMemoryService()).search(payload?.query ?? '', payload?.limit ?? 5)),
  )
  ipcMain.handle('aria:memory-identity', () =>
    guard(async () => (await getMemoryService()).identity()),
  )
  ipcMain.handle('aria:memory-log', (_event, payload: Record<string, unknown>) =>
    guard(async () => (await getMemoryService()).log(payload)),
  )
  ipcMain.handle('aria:memory-preference', (_event, payload: Record<string, unknown>) =>
    guard(async () => (await getMemoryService()).preference(payload)),
  )
  ipcMain.handle('aria:memory-consolidate', (_event, payload: { prompt?: string; reply?: string }) =>
    guard(async () => {
      const service = await getMemoryService()
      return service.consolidate(payload?.prompt ?? '', payload?.reply ?? '')
    }),
  )

  ipcMain.handle(
    'aria:memory-list',
    (_event, payload: { kind?: string; query?: string; limit?: number }) =>
      guard(async () => {
        const service = await getMemoryService()
        if (payload?.kind === 'profile') return service.listProfile(payload.limit ?? 100)
        return service.listEpisodic(payload?.query ?? null, payload?.limit ?? 50)
      }),
  )
  ipcMain.handle('aria:memory-forensic-log', (_event, payload: Record<string, unknown>) =>
    guard(async () => (await getMemoryService()).logForensic(payload)),
  )
  ipcMain.handle('aria:memory-forensic-search', (_event, payload: Record<string, unknown>) =>
    guard(async () => (await getMemoryService()).searchForensic(payload)),
  )
  ipcMain.handle('aria:memory-invalidate', (_event, payload: { id?: string }) =>
    guard(async () => {
      const service = await getMemoryService()
      return service.invalidateEpisodic(payload?.id ?? '')
    }),
  )
  ipcMain.handle('aria:memory-delete-preference', (_event, payload: { keyName?: string }) =>
    guard(async () => {
      const service = await getMemoryService()
      return service.deleteProfile(payload?.keyName ?? '')
    }),
  )
}
