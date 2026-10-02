import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import pkg from './package.json'

/** Source maps only for a coverage build, so scripts/e2e-coverage-report.mjs can map the run back onto src. */
const sourcemap = Boolean(process.env.COVERAGE)

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    /*
     * The renderer has always been built with the real version; the main
     * process asked Electron for it. Unpackaged, `app.getVersion()` answers
     * with Electron's own version, so a development run told the LAN pages,
     * the backups and the crash reports that AutoSermon was version 33.
     */
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
    build: {
      sourcemap,
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          // The NVIDIA engine's thread: its own file, started by path (see nvidia/driver.ts).
          'nvidia-worker': resolve('src/main/services/transcription/nvidia/worker.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: { sourcemap, rollupOptions: { input: { index: resolve('src/preload/index.ts') } } }
  },
  renderer: {
    root: 'src/renderer',
    resolve: {
      alias: {
        '@': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react()],
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
    build: {
      sourcemap,
      /*
       * electron-vite leaves the renderer unminified unless told: 1.7 MB of
       * script parsed by every window at every launch, the audience outputs
       * included. Minified it is a little over half that.
       */
      minify: 'esbuild',
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          projection: resolve('src/renderer/projection.html')
        }
      }
    }
  }
})
