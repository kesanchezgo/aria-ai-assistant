/* Ensures better-sqlite3 matches the Electron ABI after npm install.
 * - Skips on CI (tests run under plain node there, node ABI is correct).
 * - Skips when the current binary already loads under Electron.
 * - Otherwise fetches the Electron prebuild via prebuild-install. */
const { execFileSync } = require('node:child_process')
const path = require('node:path')

const ariaRedesignDir = path.join(__dirname, '..', 'src', 'aria-redesign')

if (process.env.CI) {
  console.log('[fix-electron-native] CI detected: keeping node ABI')
  process.exit(0)
}

const electronPackage = require(path.join(ariaRedesignDir, 'node_modules', 'electron'))
const electronVersion = require(path.join(ariaRedesignDir, 'node_modules', 'electron', 'package.json')).version

function loadsUnderElectron() {
  try {
    // abrir y cerrar una base en memoria: un mero require puede pasar aunque
    // el binding nativo no coincida con el ABI de Electron (falso positivo)
    execFileSync(electronPackage, ['-e', "const db = require('better-sqlite3')(':memory:'); db.close();"], {
      cwd: ariaRedesignDir,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'ignore',
    })
    return true
  } catch {
    return false
  }
}

if (loadsUnderElectron()) {
  console.log('[fix-electron-native] better-sqlite3 already matches Electron ABI')
  process.exit(0)
}

try {
  execFileSync(
    'npx',
    ['prebuild-install', '--runtime', 'electron', '--target', electronVersion],
    { cwd: path.join(ariaRedesignDir, 'node_modules', 'better-sqlite3'), stdio: 'inherit' },
  )
  console.log(`[fix-electron-native] better-sqlite3 switched to Electron ${String(electronVersion)} ABI`)
} catch (error) {
  console.warn('[fix-electron-native] could not fetch Electron prebuild:', error instanceof Error ? error.message : String(error))
}
