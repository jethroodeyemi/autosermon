/**
 * Drives the real app and writes screenshots to shots/ so a human can look at
 * what the tests only assert about.
 *
 *   node tests/e2e/shoot.mjs
 */
import { _electron as electron } from 'playwright'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = process.cwd()
const OUT = resolve(ROOT, 'shots')
mkdirSync(OUT, { recursive: true })

const userData = mkdtempSync(join(tmpdir(), 'autosermon-shots-'))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const app = await electron.launch({
  args: [join(ROOT, 'out/main/index.js'), '--disable-gpu', '--no-sandbox', `--user-data-dir=${userData}`],
  env: { ...env, NODE_ENV: 'test', AUTOSERMON_E2E: '1', AUTOSERMON_USER_DATA: userData, AUTOSERMON_SKIP_ONBOARDING: '1' },
  timeout: 60_000
})

const page = await app.firstWindow()
await page.waitForLoadState('domcontentloaded')
await page.waitForSelector('header', { timeout: 30_000 })
await page.setViewportSize({ width: 1600, height: 1000 })

const store = (fn, arg) => page.evaluate(fn, arg)
const shot = async (name) => {
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
  console.log('shot', name)
}

// --- the five workspaces
for (const screen of ['service', 'verses', 'timer', 'recorder']) {
  await store((s) => window.__STORE__.getState().setScreen(s), screen)
  await shot(screen)
}

// --- settings pages
for (const pageId of ['account', 'bible', 'display', 'features', 'hotkeys', 'version']) {
  await store((p) => window.__STORE__.getState().setSettingsPage(p), pageId)
  await shot(`settings-${pageId}`)
}

// --- update banner, each state
await store(() => window.__STORE__.getState().setScreen('service'))
for (const [name, update] of [
  ['available', { state: 'available', version: '2.1.0' }],
  ['downloading', { state: 'downloading', version: '2.1.0', percent: 63 }],
  ['ready', { state: 'ready', version: '2.1.0' }]
]) {
  await store((u) => window.__STORE__.setState({ update: u, updateDismissed: null }), update)
  await shot(`update-${name}`)
}
await store(() => window.__STORE__.setState({ update: { state: 'idle' } }))

// --- the onboarding walkthrough
await store(() => window.__STORE__.getState().setOverlay({ onboardingOpen: true }))
await shot('onboarding-1-welcome')
for (const step of ['2-account', '3-display', '4-bible', '5-ai']) {
  await page.getByRole('button', { name: 'Next' }).click()
  await shot(`onboarding-${step}`)
}
await page.keyboard.press('Escape')

// --- every step of the interactive tour
await store(() => window.__STORE__.getState().setOverlay({ onboardingOpen: false, tourOpen: true }))
for (let i = 1; i <= 9; i++) {
  await shot(`tour-${String(i).padStart(2, '0')}`)
  const next = page.getByRole('button', { name: 'Next' })
  if (!(await next.isVisible().catch(() => false))) break
  await next.click()
}
await page.keyboard.press('Escape')

// --- light theme, to prove the tokens flip
await store(() => window.__STORE__.getState().patchSettings({ ui: { theme: 'light' } }))
await store(() => window.__STORE__.getState().setScreen('service'))
await shot('service-light')
await store(() => window.__STORE__.getState().patchSettings({ ui: { theme: 'dark' } }))

await app.close()
rmSync(userData, { recursive: true, force: true })
console.log(`\nWrote screenshots to ${OUT}`)
