// Fugas cross-tenant en la memoria (revisión 2026-10-05):
//   - listProfile: el perfil core del dueño no se lee con operador secundario
//   - identity(): los compromisos del dueño no alcanzan a un operador
//   - dedup forense por sha256: un operador no puede confirmar por hash la
//     existencia de un artefacto personal del dueño (oráculo)
// Corre con el runner oficial (Electron-as-Node): scripts/run-memory-tests.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'

test('dual-tenant: perfil, compromisos y oráculo forense quedan tras el owner', async () => {
  const dbPath = join(tmpdir(), `kiva-tenant-test-${Date.now()}.db`)
  const service = await MemoryService.create(dbPath)
  try {
    // ── owner registra datos personales ──
    service.setTenantContext({ active_operator: 'owner' })
    const ownerEpisode = (await service.log({ category: 'commitment', summary: 'ENTREGA-SECRETA-4466 el viernes', privacyTier: 'CONFIDENTIAL_VAULT' })) as { data?: { id?: string } } | { id?: string }
    const ownerEpisodeId = ('data' in ownerEpisode ? ownerEpisode.data?.id : (ownerEpisode as { id?: string }).id) ?? ''

    assert.ok(Array.isArray(service.listProfile()), 'owner: listProfile accesible')

    const ownerArtifact = (await service.logForensic({
      eventType: 'raw_log',
      scope: 'personal',
      sessionId: 'acceptance-owner',
      payload: 'CONTENIDO-SECRETO-4466 plan privado del dueño',
    })) as { id: string }

    // ── operador secundario ──
    service.setTenantContext({ active_operator: 'operator' })

    assert.equal(service.listProfile().length, 0, 'operador NO lee el perfil core del dueño')

    const identityOperator = service.identity() as unknown as { commitments: Array<{ summary: string }> }
    assert.ok(
      !JSON.stringify(identityOperator.commitments).includes('ENTREGA-SECRETA-4466'),
      'operador NO ve compromisos del dueño',
    )

    // oráculo por hash: mismo payload → el operador NO recibe el id del artefacto personal
    const operatorArtifact = (await service.logForensic({
      eventType: 'raw_log',
      scope: 'personal',
      sessionId: 'acceptance-operator',
      payload: 'CONTENIDO-SECRETO-4466 plan privado del dueño',
    })) as { id: string }
    assert.notEqual(operatorArtifact.id, ownerArtifact.id, 'dedup forense no cruza al artefacto personal del owner')

    // ── owner vuelve: dedup propio y compromisos visibles ──
    service.setTenantContext({ active_operator: 'owner' })
    const ownerAgain = (await service.logForensic({
      eventType: 'raw_log',
      scope: 'personal',
      sessionId: 'acceptance-owner',
      payload: 'CONTENIDO-SECRETO-4466 plan privado del dueño',
    })) as { id: string }
    assert.equal(ownerAgain.id, ownerArtifact.id, 'owner: dedup propio sigue funcionando')

    const identityOwner = service.identity() as unknown as { commitments: Array<{ summary: string }> }
    assert.ok(
      JSON.stringify(identityOwner.commitments).includes('ENTREGA-SECRETA-4466'),
      'owner sigue viendo sus compromisos',
    )

    // intento negativo: el operador NO puede borrar memoria del dueño
    service.setTenantContext({ active_operator: 'operator' })
    assert.throws(
      () => service.eraseEpisodic(ownerEpisodeId, 'acceptance-negative'),
      /immutable|operator/,
      'eraseEpisodic del dueño debe lanzar para un operador',
    )
  } finally {
    service.setTenantContext({ active_operator: 'owner' })
    try { await service.close() } catch { /* cierre best-effort */ }
    await rm(dbPath, { force: true })
    await rm(`${dbPath}-wal`, { force: true })
    await rm(`${dbPath}-shm`, { force: true })
  }
})
