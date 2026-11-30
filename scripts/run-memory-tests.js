/* Runs the HOCMA test suite under Electron-as-Node so that the native
 * better-sqlite3 binary (built for the Electron ABI) loads correctly. */
const { spawnSync } = require('node:child_process')
const path = require('node:path')

const ariaRedesignDir = path.join(__dirname, '..', 'src', 'aria-redesign')
const electronPackage = require(path.join(ariaRedesignDir, 'node_modules', 'electron'))

const result = spawnSync(
  electronPackage,
  [
    '--import',
    'tsx',
    '--test',
    path.join(__dirname, '..', 'tests', 'memory-engine.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-service.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-forensic-regression.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-l1-regression.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-chat-l1-regression.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-style-regression.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-live-prompt.test.ts'),
    path.join(__dirname, '..', 'tests', 'legacy-mode-regression.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-reset-regression.test.ts'),
    path.join(__dirname, '..', 'tests', 'chat-compat.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-tenant.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-cross-operator-isolation.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-consolidation-supersede.test.ts'),
    path.join(__dirname, '..', 'tests', 'memory-workbench-contracts.test.ts'),
  ],
  {
  cwd: ariaRedesignDir,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  stdio: 'inherit',
})

process.exit(result.status === null ? 1 : result.status)
