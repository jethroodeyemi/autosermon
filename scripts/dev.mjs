/**
 * Launches the app for development.
 *
 * Exists for one reason: some shells (and some editor terminals) export
 * ELECTRON_RUN_AS_NODE=1, which makes the Electron binary behave like plain
 * Node. `require('electron')` then returns a path string instead of the API,
 * `electron.app` is undefined, and the main process dies before it opens a
 * window with a confusing "Cannot read properties of undefined (reading
 * 'isPackaged')".
 *
 * Rather than asking anyone to remember to unset it, this strips the variable
 * and hands off to electron-vite. The E2E harness does the same thing for the
 * same reason (see tests/e2e/helpers.ts).
 *
 *   node scripts/dev.mjs            # dev server + app
 *   node scripts/dev.mjs preview    # run the built output
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const mode = process.argv[2] === 'preview' ? 'preview' : 'dev'

const env = { ...process.env }
const stripped = []
for (const name of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_OVERRIDE_DIST_PATH']) {
  if (env[name]) {
    delete env[name]
    stripped.push(name)
  }
}
if (stripped.length) {
  console.log(`[dev] ignoring ${stripped.join(', ')} — it would stop Electron opening a window`)
}

const bin = join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-vite.cmd' : 'electron-vite')
if (!existsSync(bin)) {
  console.error('electron-vite is not installed. Run: npm install')
  process.exit(1)
}

const child = spawn(bin, [mode], { cwd: ROOT, env, stdio: 'inherit', shell: process.platform === 'win32' })
child.on('exit', (code) => process.exit(code ?? 0))
