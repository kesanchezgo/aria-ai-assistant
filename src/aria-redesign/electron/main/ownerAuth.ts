/**
 * Verificación real del propietario (auditoría FASE 1.1): el botón "Soy el
 * dueño" que cualquier operador secundario podía pulsar NO es verificación.
 * El dueño define un PIN la primera vez; la credencial vive como hash
 * PBKDF2-SHA512 salado en userData (nunca el PIN en claro; nunca en
 * appsettings). La elevación a OWNER pasa SIEMPRE por aquí, salvo el bypass
 * exclusivo del acceptance (KIVA_ACCEPTANCE=1 y no empaquetado).
 *
 * Módulo libre de Electron: el path del fichero de credencial lo inyecta
 * main (app.getPath('userData')) para poder testearlo con node:test.
 */
import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

export interface OwnerCredential {
  v: 1
  saltHex: string
  hashHex: string
  iterations: number
  createdAt: string
}

export const PBKDF2_ITERATIONS = 210_000
export const PIN_MIN_LENGTH = 4
export const PIN_MAX_LENGTH = 64

export function validatePin(pin: string): { ok: boolean; error?: string } {
  if (typeof pin !== 'string' || pin.trim().length < PIN_MIN_LENGTH) {
    return { ok: false, error: `El PIN del dueño necesita al menos ${PIN_MIN_LENGTH} caracteres.` }
  }
  if (pin.length > PIN_MAX_LENGTH) {
    return { ok: false, error: `El PIN del dueño no puede superar ${PIN_MAX_LENGTH} caracteres.` }
  }
  return { ok: true }
}

export function hashPin(pin: string, saltHex: string, iterations: number = PBKDF2_ITERATIONS): string {
  return pbkdf2Sync(pin, Buffer.from(saltHex, 'hex'), iterations, 32, 'sha512').toString('hex')
}

export function createCredential(pin: string): OwnerCredential {
  const saltHex = randomBytes(16).toString('hex')
  return {
    v: 1,
    saltHex,
    hashHex: hashPin(pin, saltHex),
    iterations: PBKDF2_ITERATIONS,
    createdAt: new Date().toISOString(),
  }
}

export function verifyPin(credential: OwnerCredential, pin: string): boolean {
  const candidate = Buffer.from(hashPin(pin, credential.saltHex, credential.iterations), 'hex')
  const stored = Buffer.from(credential.hashHex, 'hex')
  if (candidate.length !== stored.length) return false
  return timingSafeEqual(candidate, stored)
}

export function credentialPath(userDataDir: string): string {
  // userData puede venir del sandbox de acceptance (KIVA_USER_DATA_DIR): la
  // credencial del dueño vive y muere con el perfil de ese run.
  return `${userDataDir}/owner-credential.json`
}

export function loadCredential(userDataDir: string): OwnerCredential | null {
  const path = credentialPath(userDataDir)
  if (!existsSync(path)) return null
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as OwnerCredential
    if (raw?.v !== 1 || typeof raw.saltHex !== 'string' || typeof raw.hashHex !== 'string') return null
    return raw
  } catch {
    return null
  }
}

export function saveCredential(userDataDir: string, credential: OwnerCredential): void {
  const path = credentialPath(userDataDir)
  const tmpPath = `${path}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(credential, null, 2)}\n`, 'utf-8')
  renameSync(tmpPath, path)
}

/** Escritura atómica con directorio creado si no existe (primer arranque). */
export function ensureCredential(userDataDir: string, pin: string): { ok: boolean; error?: string } {
  const check = validatePin(pin)
  if (!check.ok) return { ok: false, error: check.error }
  try {
    const path = credentialPath(userDataDir)
    const dir = dirname(path)
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    saveCredential(userDataDir, createCredential(pin.trim()))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
