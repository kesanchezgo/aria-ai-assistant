import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { dialog } from 'electron'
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

/** Confirmación destructiva NATIVA: el flag del renderer no es consentimiento. */
async function nativeConfirm(title: string, detail: string): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Confirmar', 'Cancelar'],
    defaultId: 1,
    cancelId: 1,
    title,
    message: title,
    detail,
    noLink: true,
  })
  return response === 0
}

/**
 * Registers memory IPC handlers. Every handler is failure-isolated: memory
 * problems must degrade to "no memory", never break the chat flow.
 */
export function registerMemoryIpc(
  ipcMain: IpcMain,
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean,
): void {
  ipcMain.handle('aria:memory-status', () => guard(async () => (await getMemoryService()).status()))
  ipcMain.handle('aria:memory-factory-reset', (event) =>
    guard(async () => {
      if (!isTrustedSender(event)) throw new Error('Canal no autorizado para esta ventana.')
      // la confirmación destructiva la pide el MAIN con diálogo nativo; el
      // flag del renderer solo abre la puerta, no concede el borrado
      const confirmed = await nativeConfirm(
        'KIVA — Borrado total de memoria',
        'Se eliminarán TODOS los niveles de memoria (L1/L2/L3, perfil, forense). Esta acción no se puede deshacer.',
      )
      if (!confirmed) throw new Error('factory reset cancelado por el usuario')
      return (await getMemoryService()).factoryReset()
    }),
  )
  ipcMain.handle('aria:memory-context', (_event, payload: { query?: string; limit?: number; taskScope?: string; projectId?: string | null; interlocutorName?: string | null }) =>
    guard(async () => {
      const service = await getMemoryService()
      return service.context(payload?.query ?? '', payload?.limit ?? 5, payload?.taskScope, payload?.projectId ?? null, payload?.interlocutorName ?? null)
    }),
  )
  ipcMain.handle('aria:memory-search', (_event, payload: { query?: string; limit?: number; interlocutorName?: string | null }) =>
    guard(async () => (await getMemoryService()).search(payload?.query ?? '', payload?.limit ?? 5, { interlocutorName: payload?.interlocutorName ?? null })),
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
        if (payload?.kind === 'aspirations') return service.listAspirations(payload.limit ?? 50)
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
  ipcMain.handle('aria:memory-erase', (event, payload: { id?: string; reason?: string }) =>
    guard(async () => {
      if (!isTrustedSender(event)) throw new Error('Canal no autorizado para esta ventana.')
      const service = await getMemoryService()
      return service.eraseEpisodic(payload?.id ?? '', payload?.reason ?? 'user-request')
    }),
  )
  ipcMain.handle('aria:memory-forensic-purge', (event, payload: { id?: string; reason?: string }) =>
    guard(async () => {
      if (!isTrustedSender(event)) throw new Error('Canal no autorizado para esta ventana.')
      const confirmed = await nativeConfirm(
        'KIVA — Purga forense',
        'El artefacto forense se sobrescribirá y no será recuperable. Esta acción no se puede deshacer.',
      )
      if (!confirmed) throw new Error('purga forense cancelada por el usuario')
      const service = await getMemoryService()
      return service.purgeForensic(payload?.id ?? '', payload?.reason ?? 'user-request')
    }),
  )
  ipcMain.handle('aria:memory-task-set', (_event, payload: Record<string, unknown>) =>
    guard(async () => (await getMemoryService()).setTaskContext(payload)),
  )
  ipcMain.handle('aria:memory-task-get', (_event, payload: { scope?: string; projectId?: string | null; keyName?: string; operatorId?: string }) =>
    guard(async () => {
      const service = await getMemoryService()
      return service.taskContext(payload?.scope, payload?.projectId ?? null, payload?.operatorId).filter((item) =>
        payload?.keyName ? item.keyName === payload.keyName : true,
      )
    }),
  )
  ipcMain.handle('aria:memory-task-clear', (_event, payload: { scope?: string; projectId?: string | null; operatorId?: string }) =>
    guard(async () => (await getMemoryService()).clearTaskContext(payload ?? {})),
  )
  ipcMain.handle('aria:memory-stylo-observe', (_event, payload: { text?: string }) =>
    guard(async () => {
      const service = await getMemoryService()
      service.observeStyle(payload?.text ?? '')
      return { ok: true }
    }),
  )
  ipcMain.handle('aria:memory-interlocutor', (_event, payload: Record<string, unknown>) =>
    guard(async () => (await getMemoryService()).upsertInterlocutor(payload)),
  )
  ipcMain.handle('aria:memory-interlocutor-get', (_event, payload: { name?: string }) =>
    guard(async () => (await getMemoryService()).getInterlocutor(payload?.name ?? '')),
  )
  ipcMain.handle('aria:memory-aspiration-add', (_event, payload: Record<string, unknown>) =>
    guard(async () => (await getMemoryService()).addAspiration(payload)),
  )
  ipcMain.handle('aria:memory-delete-preference', (_event, payload: { keyName?: string }) =>
    guard(async () => {
      const service = await getMemoryService()
      return service.deleteProfile(payload?.keyName ?? '')
    }),
  )
}
