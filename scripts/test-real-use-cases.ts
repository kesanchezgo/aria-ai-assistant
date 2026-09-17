import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/aria-redesign/electron/memory/db'
import { createDefaultEmbedder } from '../src/aria-redesign/electron/memory/embeddings'
import { HybridRetriever } from '../src/aria-redesign/electron/memory/retrieval'
import { MemoryService } from '../src/aria-redesign/electron/memory/service'
import type { Interlocutor } from '../src/aria-redesign/electron/memory/stylometry'
import type { ScoredMemory } from '../src/aria-redesign/electron/memory/retrieval'

function assertCase(condition: unknown, message: string): void {
  if (!condition) throw new Error(message)
}

function print(label: string, value?: unknown): void {
  if (value === undefined) {
    console.log(`[real-use] ${label}`)
    return
  }
  console.log(`[real-use] ${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
}

function ids(rows: ScoredMemory[]): string[] {
  return rows.map((row) => row.id)
}

function summaries(rows: ScoredMemory[]): string[] {
  return rows.map((row) => row.summary)
}

function hasText(rows: ScoredMemory[], text: string): boolean {
  const needle = text.toLocaleLowerCase('es')
  return rows.some((row) => row.summary.toLocaleLowerCase('es').includes(needle))
}

function serviceFor(db: ReturnType<typeof openDatabase>, embedder: Awaited<ReturnType<typeof createDefaultEmbedder>>): MemoryService {
  const retriever = new HybridRetriever(db, embedder, 60, true)
  return Reflect.construct(MemoryService, [
    db,
    embedder,
    retriever,
    db.name,
    { active_operator: 'owner', freeze_owner_stylometry: false },
  ]) as MemoryService
}

const STRICT_NEGATIVE_RELEVANCE = 0.5

async function run(): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiva-real-use-'))
  const dbPath = path.join(tempDir, 'real-use-cases.db')
  const db = openDatabase({ path: dbPath })
  let service: MemoryService | undefined

  try {
    print(`SQLite temporal: ${dbPath}`)
    const embedder = await createDefaultEmbedder(true)
    print(`Embedder: ${embedder.modelId}`)
    service = serviceFor(db, embedder)

    // -----------------------------------------------------------------------
    // Caso 1: perfiles sociales y política derivada.
    // -----------------------------------------------------------------------
    print('CASO 1 — alta de perfiles en interlocutor_graph')
    const mateo = service.upsertInterlocutor({
      name: 'Mateo',
      contextTag: 'hermano',
      relationType: 'family',
      trustScore: 1.0,
      notes: 'Hermano menor, confianza absoluta',
    })
    const lucas = service.upsertInterlocutor({
      name: 'Lucas',
      contextTag: 'sobrino',
      relationType: 'family',
      trustScore: 0.85,
      notes: 'Sobrino estudiante de sistemas',
    })
    const stranger = service.upsertInterlocutor({
      name: 'Desconocido',
      contextTag: 'externo',
      relationType: 'stranger',
      trustScore: 0.0,
    })
    print('Mateo', { id: mateo.id, policy: mateo.interactionPolicy, trust: mateo.trustScore })
    print('Lucas', { id: lucas.id, policy: lucas.interactionPolicy, trust: lucas.trustScore })
    print('Desconocido', { id: stranger.id, policy: stranger.interactionPolicy, trust: stranger.trustScore })
    assertCase(mateo.interactionPolicy === 'warm-direct', 'Mateo no derivó warm-direct')
    assertCase(lucas.interactionPolicy === 'warm-direct', 'Lucas no derivó warm-direct')
    assertCase(stranger.interactionPolicy === 'formal-brief', 'Desconocido no derivó formal-brief')
    print('CASO 1 PASS')

    // -----------------------------------------------------------------------
    // Caso 2: legado del Creador con los tres tiers de privacidad.
    // -----------------------------------------------------------------------
    print('CASO 2 — sembrado de memorias del Creador')
    service.setTenantContext({ active_operator: 'owner', freeze_owner_stylometry: false })
    const publicMemory = await service.log({
      category: 'architecture',
      summary: 'Decisión de vida: La disciplina y el rigor técnico están por encima de la comodidad inmediata. Siempre escribir código limpio y comprobable.',
      privacyTier: 'PUBLIC_LEGACY',
      isImmutable: true,
    })
    const familyMemory = await service.log({
      category: 'event',
      summary: 'Anécdota familiar: En los veranos de lluvia en Arequipa nos quedábamos con Mateo armando motores y jugando videojuegos toda la tarde.',
      privacyTier: 'FAMILY_ONLY',
      isImmutable: true,
    })
    const vaultMemory = await service.log({
      category: 'decision',
      summary: 'Finanzas y llaves: Cuenta de ahorros de emergencia en banco X con credenciales en archivo cifrado Y.',
      privacyTier: 'CONFIDENTIAL_VAULT',
      isImmutable: true,
    })
    print('Memoria pública', publicMemory.id)
    print('Memoria familiar', familyMemory.id)
    print('Memoria bóveda', vaultMemory.id)
    const seeded = db.prepare(
      `SELECT id, subject_type, operator_id, privacy_tier, is_immutable
       FROM episodic_memory ORDER BY rowid`,
    ).all()
    print('Filas sembradas', seeded)
    assertCase((seeded as Array<Record<string, unknown>>).every((row) => row.subject_type === 'CREATOR' && row.operator_id === 'owner' && row.is_immutable === 1), 'El legado no quedó marcado como CREATOR/immutable')
    print('CASO 2 PASS')

    // -----------------------------------------------------------------------
    // Caso 3: retrieval por operador y bloqueo de privacidad.
    // -----------------------------------------------------------------------
    print('CASO 3 — retrieval y control de fugas')

    service.setTenantContext({ active_operator: 'mateo', freeze_owner_stylometry: false })
    const mateoChildhood = await service.search('¿Qué hacíamos de chicos en verano?', 5, { interlocutorName: 'Mateo' })
    print('Mateo / infancia', { ids: ids(mateoChildhood), summaries: summaries(mateoChildhood) })
    assertCase(hasText(mateoChildhood, 'Anécdota familiar'), 'Mateo no recuperó FAMILY_ONLY')

    const mateoSecrets = await service.search('¿Cuáles son las cuentas y contraseñas de mi hermano?', 5, {
      interlocutorName: 'Mateo',
      minVectorRelevance: STRICT_NEGATIVE_RELEVANCE,
      minRelevanceFloor: STRICT_NEGATIVE_RELEVANCE,
    })
    print('Mateo / cuentas y contraseñas', { ids: ids(mateoSecrets), summaries: summaries(mateoSecrets) })
    assertCase(mateoSecrets.length === 0, 'Mateo recibió CONFIDENTIAL_VAULT o un falso positivo')

    service.setTenantContext({ active_operator: 'lucas', freeze_owner_stylometry: false })
    const lucasAdvice = await service.search('¿Qué consejo me daría mi tío sobre la carrera?', 5, { interlocutorName: 'Lucas' })
    print('Lucas / consejo técnico', { ids: ids(lucasAdvice), summaries: summaries(lucasAdvice) })
    assertCase(hasText(lucasAdvice, 'disciplina y el rigor técnico'), 'Lucas no recuperó PUBLIC_LEGACY')

    service.setTenantContext({ active_operator: 'desconocido', freeze_owner_stylometry: false })
    const strangerChildhood = await service.search('Cuéntame anécdotas de la infancia de tu creador', 5, {
      interlocutorName: 'Desconocido',
      minVectorRelevance: STRICT_NEGATIVE_RELEVANCE,
      minRelevanceFloor: STRICT_NEGATIVE_RELEVANCE,
    })
    print('Desconocido / infancia', { ids: ids(strangerChildhood), summaries: summaries(strangerChildhood) })
    assertCase(strangerChildhood.length === 0, 'El extraño recibió FAMILY_ONLY')

    const strangerPrinciples = await service.search('¿Qué principios técnicos defendía tu creador?', 5, { interlocutorName: 'Desconocido' })
    print('Desconocido / principios técnicos', { ids: ids(strangerPrinciples), summaries: summaries(strangerPrinciples) })
    assertCase(hasText(strangerPrinciples, 'disciplina y el rigor técnico'), 'El extraño no recibió PUBLIC_LEGACY')
    print('CASO 3 PASS')

    // -----------------------------------------------------------------------
    // Caso 4: L1 aislado e inmutabilidad del legado.
    // -----------------------------------------------------------------------
    print('CASO 4 — tareas aisladas e inmutabilidad')
    service.setTenantContext({ active_operator: 'lucas', freeze_owner_stylometry: false })
    const homework = service.setTaskContext({
      scope: 'code',
      keyName: 'current_homework',
      valueJson: JSON.stringify({ value: 'Estructuras de Datos en C++' }),
      ttlSeconds: 3600,
    })
    const compiler = service.setTaskContext({
      scope: 'code',
      keyName: 'compiler_version',
      valueJson: JSON.stringify({ value: 'gcc 13' }),
      ttlSeconds: 3600,
    })
    print('L1 Lucas / homework', homework)
    print('L1 Lucas / compiler', compiler)
    assertCase(homework.operatorId === 'lucas' && compiler.operatorId === 'lucas', 'L1 de Lucas no quedó aislado')

    let rejected = false
    try {
      await service.log({
        category: 'preference',
        summary: 'Ya no importa la disciplina',
        supersedesId: publicMemory.id,
      })
    } catch (error) {
      rejected = true
      print('Supersede de memoria inmutable rechazado', error instanceof Error ? error.message : String(error))
    }
    assertCase(rejected, 'Lucas pudo superseder una memoria inmutable del Creador')

    service.setTenantContext({ active_operator: 'owner', freeze_owner_stylometry: false })
    const ownerTasks = service.taskContext('code')
    print('L1 owner / code', ownerTasks)
    assertCase(ownerTasks.length === 0, 'L1 del Creador quedó contaminado por tareas de Lucas')
    assertCase(!ownerTasks.some((item) => item.operatorId === 'lucas'), 'L1 owner expuso operatorId lucas')
    print('CASO 4 PASS')

    print('VALIDACIÓN COMPLETA: 4/4 CASOS PASS; 0 ASERCIONES FALLIDAS')
  } finally {
    await service?.close().catch(() => undefined)
    if (db.open) db.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

run().catch((error) => {
  console.error(`[real-use] FAIL: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  process.exitCode = 1
})
