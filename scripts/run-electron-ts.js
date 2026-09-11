/* Generic runner: executes a TypeScript script under Electron-as-Node so
 * native modules built for the Electron ABI (better-sqlite3) load correctly.
 * Usage: node scripts/run-electron-ts.js <script-name.ts> [args...] */
const { spawnSync } = require('node:child_process')
const path = require('node:path')

const ariaRedesignDir = path.join(__dirname, '..', 'src', 'aria-redesign')
const electronPackage = require(path.join(ariaRedesignDir, 'node_modules', 'electron'))
const target = path.resolve(__dirname, process.argv[2] || '')
if (!target) {
  console.error('usage: node run-electron-ts.js <script.ts> [args...]')
  process.exit(1)
}

const result = spawnSync(electronPackage, ['--import', 'tsx', target, ...process.argv.slice(3)], {
  cwd: ariaRedesignDir,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  stdio: 'inherit',
})

process.exit(result.status === null ? 1 : result.status)
