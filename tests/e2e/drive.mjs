/**
 * Manual driver: launches the built app and walks it like an operator would,
 * capturing a screenshot per screen. Not part of the Playwright suite — this is
 * the "actually look at it" pass.
 *
 *   node tests/e2e/drive.mjs [outDir]
 */
import { _electron as electron } from '@playwright/test'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OUT = process.argv[2] ?? 'shots'
mkdirSync(OUT, { recursive: true })

const userData = mkdtempSync(join(tmpdir(), 'as-drive-'))
const env = { ...process.env, AUTOSERMON_E2E: '1' }
delete env.ELECTRON_RUN_AS_NODE

const problems = []
const note = (msg) => {
  problems.push(msg)
  console.log('  ISSUE:', msg)
}

const app = await electron.launch({
  args: ['out/main/index.js', '--disable-gpu', '--no-sandbox', `--user-data-dir=${userData}`],
  env,
  timeout: 60_000
})

const page = await app.firstWindow()
await page.waitForLoadState('domcontentloaded')
page.on('pageerror', (e) => note(`pageerror: ${e.message}`))
page.on('console', (m) => {
  if (m.type() === 'error') {
    const t = m.text()
    // React dev warnings about act() are noise here.
    if (!/Warning:.*act\(/.test(t)) note(`console: ${t.slice(0, 200)}`)
  }
})

await page.waitForSelector('header', { timeout: 30_000 })
await page.waitForFunction(() => window.__STORE__?.getState().ready === true, undefined, { timeout: 40_000 })

const state = (path) =>
  page.evaluate(
    (p) => p.split('.').reduce((a, k) => a?.[k], window.__STORE__.getState()),
    path
  )

const shot = async (name) => {
  await page.waitForTimeout(450)
  await page.screenshot({ path: join(OUT, `${name}.png`) })
  console.log(`  shot: ${name}.png`)
}

const step = async (label, fn) => {
  console.log(`\n== ${label}`)
  try {
    await fn()
  } catch (err) {
    note(`${label}: ${err.message}`)
  }
}

// ---------------------------------------------------------------- onboarding

await step('Onboarding', async () => {
  const skip = page.getByRole('button', { name: /^Skip$/ })
  if (await skip.isVisible().catch(() => false)) {
    await shot('00-onboarding')
    await skip.click()
    await page.waitForTimeout(400)
  }
  if (await page.getByRole('dialog').isVisible().catch(() => false)) {
    note('a dialog is still open after Skip')
  }
})

// ------------------------------------------------------------------ service

await step('Presentation screen', async () => {
  await shot('01-service')
  const cards = page.locator('[data-slide-index]')
  const n = await cards.count()
  console.log(`  slide cards: ${n}`)
  if (n === 0) note('no slide cards rendered on the Presentation screen')
})

await step('Select and go live', async () => {
  const cards = page.locator('[data-slide-index]')
  if ((await cards.count()) > 1) {
    await cards.nth(1).click()
    await page.waitForTimeout(250)
    const sel = await state('selectedSlideIndex')
    if (sel !== 1) note(`clicking slide 2 set selectedSlideIndex=${sel}, expected 1`)
    await cards.nth(1).dblclick()
    await page.waitForTimeout(500)
    const live = await state('liveKey')
    if (!live) note('double-click did not send the slide live')
    else console.log(`  liveKey: ${live}`)
    await shot('02-service-live')
  }
})

await step('Thumbnail size', async () => {
  const range = page.locator('input[type="range"]').first()
  if (await range.isVisible().catch(() => false)) {
    await range.fill('380')
    await page.waitForTimeout(400)
    const w = await state('thumbWidth')
    if (w !== 380) note(`thumb size slider set thumbWidth=${w}, expected 380`)
  } else {
    note('no thumbnail size slider found')
  }
})

await step('Slide context menu', async () => {
  const card = page.locator('[data-slide-index]').first()
  await card.click({ button: 'right' })
  await page.waitForTimeout(350)
  const menu = page.locator('[role="menu"]')
  if (!(await menu.isVisible().catch(() => false))) {
    note('right-clicking a slide opened no menu')
    return
  }
  const text = await menu.innerText()
  for (const want of ['Go live', 'Duplicate', 'Delete']) {
    if (!text.includes(want)) note(`slide menu is missing "${want}"`)
  }
  await shot('03-slide-menu')
  await page.keyboard.press('Escape')
})

// -------------------------------------------------------------------- bible

await step('Bible screen', async () => {
  await page.click('header nav button:has-text("Bible")')
  await page.waitForTimeout(700)
  await shot('04-bible')
  const verses = await state('chapterVerses')
  console.log(`  chapter verses loaded: ${Array.isArray(verses) ? verses.length : 'n/a'}`)
  if (!Array.isArray(verses) || verses.length === 0) note('Bible screen loaded no chapter verses')
})

await step('Scripture search', async () => {
  await page.evaluate(() => window.__STORE__.getState().setVerseTab('chat'))
  await page.waitForTimeout(400)
  const input = page.getByPlaceholder(/Bible reference or phrase/i)
  if (!(await input.isVisible().catch(() => false))) {
    note('no search composer on the Chat tab')
    return
  }
  await input.fill('in the beginning')
  await input.press('Enter')
  await page.waitForFunction(
    () => {
      const e = window.__STORE__.getState().chatEntries
      return e.length > 0 && !e[e.length - 1].loading
    },
    undefined,
    { timeout: 25_000 }
  )
  const entries = await state('chatEntries')
  const last = entries[entries.length - 1]
  console.log(`  "${last.query}" -> ${last.results.length} results${last.error ? ` (error: ${last.error})` : ''}`)
  if (last.error) note(`search errored: ${last.error}`)
  if (last.results.length === 0) note('search for "in the beginning" returned nothing')
  await shot('05-bible-search')
})

// -------------------------------------------------------------------- timer

await step('Timer screen', async () => {
  await page.click('header nav button:has-text("Timer")')
  await page.waitForTimeout(600)
  await shot('06-timer')
  const sessions = await state('schedule.sessions')
  console.log(`  schedule sessions: ${Array.isArray(sessions) ? sessions.length : 'n/a'}`)
  if (!Array.isArray(sessions) || sessions.length === 0) note('timer schedule is empty')
})

await step('Timer runs', async () => {
  await page.evaluate(async () => {
    await window.autosermon['timer:set']({ mode: 'countdown', duration: 90 })
    await window.autosermon['timer:reset']()
    await window.autosermon['timer:start']()
  })
  await page.waitForTimeout(2200)
  const t = await page.evaluate(() => window.autosermon['timer:state']())
  console.log(`  running=${t.running} remaining=${t.remaining}`)
  if (!t.running) note('timer did not start')
  if (t.remaining >= 90) note(`timer is not counting down (remaining=${t.remaining})`)
  await shot('07-timer-running')
  await page.evaluate(() => window.autosermon['timer:pause']())
})

// ----------------------------------------------------------------- recorder

await step('Recorder screen', async () => {
  await page.click('header nav button:has-text("Recorder")')
  await page.waitForTimeout(800)
  await shot('08-recorder')
})

// ----------------------------------------------------------------- settings

await step('Settings screen', async () => {
  await page.evaluate(() => window.__STORE__.getState().setSettingsPage('account'))
  await page.waitForTimeout(600)
  await shot('09-settings-account')

  const pages = [
    'permissions', 'transcription', 'bible', 'ai', 'display', 'themes', 'songs',
    'recovery', 'templates', 'integrations', 'recorder', 'network', 'features',
    'midi', 'hotkeys', 'version'
  ]
  for (const id of pages) {
    await page.evaluate((p) => window.__STORE__.getState().setSettingsPage(p), id)
    await page.waitForTimeout(320)
    const heading = await page.locator('h1').first().innerText().catch(() => '')
    if (!heading.trim()) note(`settings page "${id}" rendered no heading`)
    await page.screenshot({ path: join(OUT, `10-settings-${id}.png`) })
  }
  console.log(`  captured ${pages.length} settings pages`)
})

// ----------------------------------------------------------------- overlays

await step('Command palette', async () => {
  await page.evaluate(() => window.__STORE__.getState().setScreen('service'))
  await page.waitForTimeout(300)
  await page.keyboard.press('Control+k')
  await page.waitForTimeout(500)
  const input = page.getByPlaceholder(/Search title, artist, lyric/i)
  if (!(await input.isVisible().catch(() => false))) {
    note('Ctrl+K did not open the command palette')
    return
  }
  await input.fill('Amazing')
  await page.waitForTimeout(700)
  await shot('11-palette')
  await page.keyboard.press('Escape')
})

await step('Assistant drawer', async () => {
  await page.keyboard.press('Shift+A')
  await page.waitForTimeout(600)
  if (!(await state('assistantOpen'))) note('Shift+A did not open the assistant')
  await shot('12-assistant')
  await page.keyboard.press('Escape')
})

await step('Slide editor', async () => {
  await page.evaluate(() => window.__STORE__.getState().openEditor())
  await page.waitForTimeout(900)
  if (!(await state('editorOpen'))) note('the slide editor did not open')
  await shot('13-editor')
  await page.evaluate(() => window.__STORE__.getState().closeOverlays())
  await page.waitForTimeout(400)
})

await step('Scripture theme', async () => {
  await page.evaluate(() => window.__STORE__.getState().openThemeEditor('layout-scripture'))
  await page.waitForTimeout(900)
  await shot('14-scripture-theme')
  await page.evaluate(() => window.__STORE__.getState().closeOverlays())
  await page.waitForTimeout(400)
})

await step('Translations modal', async () => {
  await page.evaluate(() => window.__STORE__.getState().setOverlay({ translationsModal: true }))
  await page.waitForTimeout(900)
  await shot('15-translations')
  await page.evaluate(() => window.__STORE__.getState().closeOverlays())
})

// -------------------------------------------------------------------- report

console.log('\n' + '='.repeat(60))
if (problems.length === 0) {
  console.log('No issues found.')
} else {
  console.log(`${problems.length} issue(s):`)
  problems.forEach((p, i) => console.log(`${String(i + 1).padStart(2)}. ${p}`))
}
console.log('='.repeat(60))

await app.close()
