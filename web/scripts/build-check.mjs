/**
 * A production build that does not disturb a running dev server.
 *
 * `next dev` and `next build` share `.next` by default and lay out vendor
 * chunks differently, so building while the dev server is up leaves it
 * serving a tree it cannot resolve ("Cannot find module
 * './vendor-chunks/@clerk.js'") until the directory is deleted. This points
 * the build at its own directory instead.
 *
 *   node scripts/build-check.mjs
 */
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const bin = join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'next.cmd' : 'next')

const child = spawn(bin, ['build'], {
  cwd: ROOT,
  env: { ...process.env, NEXT_DIST_DIR: '.next-check' },
  stdio: 'inherit',
  shell: process.platform === 'win32'
})
child.on('exit', (code) => process.exit(code ?? 0))
