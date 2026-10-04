import { resolve } from 'node:path'
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Ships the stable identity kernel next to the bundled main process so
 * loadIdentityKernel() resolves via its import.meta.url default in
 * packaged builds too (dev falls back to process.cwd()).
 */
const copyIdentityAsset = () => ({
  name: 'copy-identity-asset',
  closeBundle: () => {
    mkdirSync(resolve('out/main'), { recursive: true })
    copyFileSync(
      resolve('electron/memory/identity-kernel.es.md'),
      resolve('out/main/identity-kernel.es.md'),
    )
    // db.ts resolves migrations next to the bundled main module.
    for (const file of readdirSync(resolve('electron/memory'))) {
      if (file === 'schema.sql' || /^migration-v\d+\.sql$/.test(file)) {
        copyFileSync(resolve('electron/memory', file), resolve('out/main', file))
      }
    }
  },
})

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), copyIdentityAsset()],
    build: {
      lib: {
        entry: 'electron/main/index.ts',
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      lib: {
        entry: 'electron/preload/index.ts',
      },
      rollupOptions: {
        output: {
          format: 'cjs',
          entryFileNames: '[name].js',
        },
      },
    },
  },
  renderer: {
    root: '.',
    build: {
      rollupOptions: {
        input: resolve('index.html'),
      },
    },
    resolve: {
      alias: {
        '@renderer': resolve('src'),
      },
    },
    plugins: [react(), tailwindcss()],
  },
})
