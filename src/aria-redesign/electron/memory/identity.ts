import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_IDENTITY_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'identity-kernel.es.md',
)

/**
 * The stable identity kernel (voice, values, behavioral protocol). Dynamic
 * facts live in user_core_profile / episodic_memory; this file only carries
 * what must never drift. Bundle note: ship the asset alongside the compiled
 * main process (electron-vite externalize/copy) or pass an explicit path.
 */
export function loadIdentityKernel(overridePath?: string): string {
  const file = overridePath ?? process.env['ARIA_IDENTITY_PATH'] ?? DEFAULT_IDENTITY_PATH
  return fs.readFileSync(file, 'utf8').trim()
}
