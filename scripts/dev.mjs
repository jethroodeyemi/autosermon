/**
 * Launches the app for development.
 *
 * It strips ELECTRON_RUN_AS_NODE first: some shells (and some editor
 * terminals) export ELECTRON_RUN_AS_NODE=1, which makes the Electron binary
 * behave like plain Node. `require('electron')` then returns a path string
 * instead of the API, `electron.app` is undefined, and the main process dies
 * before it opens a window with a confusing "Cannot read properties of
 * undefined (reading 'isPackaged')". The E2E harness does the same thing for
 * the same reason (see tests/e2e/helpers.ts).
 *
 * It always runs the app on a profile of its own, in .cache/profiles, never the
 * one the installed app uses: the Microsoft Store copy of AutoSermon keeps its
 * library, settings and sign-in in %APPDATA%\autosermon, and a dev run there
 * would read and rewrite a church's real data. The developer's own profile is
 * .cache/profiles/dev (moved out of %APPDATA% on 30 Sep 2026, when the Store
 * build was installed on this machine).
 *
 *   node scripts/dev.mjs                     # dev server + app, the dev profile
 *   node scripts/dev.mjs preview             # run the built output
 *   node scripts/dev.mjs --profile new-user  # another profile, kept in .cache/profiles/new-user
 *     --fresh        empty it first: a brand-new user (npm run dev:fresh)
 *     --with-models  copy the dev profile's speech engines and models into it, skipping their 1.3 GB download
 *     --live         sign in and see plans against https://autosermon.app, not localhost:3000
 */
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const mode = args.includes('preview') ? 'preview' : 'dev'
const flag = (name) => args.includes(`--${name}`)
const profileAt = args.indexOf('--profile')
const profile = profileAt >= 0 ? args[profileAt + 1] : 'dev'

const env = { ...process.env }
/** Arguments for Electron itself. */
const electronArgs = []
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

/**
 * Where the speech models to copy with --with-models are: the dev profile's,
 * else the installed app's own. Only ever read from.
 */
const modelsSource = () => {
  const dev = join(ROOT, '.cache', 'profiles', 'dev', 'models')
  if (existsSync(dev)) return dev
  const own =
    process.platform === 'win32'
      ? join(env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'autosermon')
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support', 'autosermon')
        : join(env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'autosermon')
  return join(own, 'models')
}

if (profile !== null) {
  if (!/^[\w-]+$/.test(profile ?? '')) {
    console.error('--profile needs a name of letters, digits, - or _, such as: --profile new-user')
    process.exit(1)
  }
  const profiles = join(ROOT, '.cache', 'profiles')
  const dir = join(profiles, profile)
  if (relative(profiles, dir).startsWith('..')) process.exit(1)
  if (flag('fresh') && existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true })
    console.log(`[dev] started ${profile} over: nothing in it`)
  }
  mkdirSync(dir, { recursive: true })
  if (flag('with-models')) {
    const models = modelsSource()
    if (existsSync(models) && models !== join(dir, 'models') && !existsSync(join(dir, 'models'))) {
      cpSync(models, join(dir, 'models'), { recursive: true, filter: (src) => !src.endsWith('.part') })
      console.log(`[dev] copied your speech models into ${profile}`)
    }
  }
  // After electron-vite's `--`, which it hands to Electron. Not ELECTRON_CLI_ARGS: its parser always
  // has a `--` list, empty or not, and overwrites that variable with it — this app then opened your own profile.
  electronArgs.push(`--user-data-dir=${dir}`)
  console.log(`[dev] profile ${profile}: ${dir}`)
}
if (flag('live')) {
  env.AUTOSERMON_GATEWAY = 'https://autosermon.app'
  console.log('[dev] signing in against https://autosermon.app')
}

const bin = join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-vite.cmd' : 'electron-vite')
if (!existsSync(bin)) {
  console.error('electron-vite is not installed. Run: npm install')
  process.exit(1)
}

// On Windows the .cmd runs through the shell, which splits unquoted arguments at spaces.
const quoted = (arg) => (process.platform === 'win32' && /\s/.test(arg) ? `"${arg}"` : arg)
const cli = electronArgs.length ? [mode, '--', ...electronArgs.map(quoted)] : [mode]
const child = spawn(bin, cli, { cwd: ROOT, env, stdio: 'inherit', shell: process.platform === 'win32' })
child.on('exit', (code) => process.exit(code ?? 0))
