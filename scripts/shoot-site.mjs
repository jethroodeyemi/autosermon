/**
 * The screenshots the marketing site shows.
 *
 * They are captured from the real application, seeded with the kind of content
 * a service actually has, and written into web/public/shots. The features page
 * used to draw a labelled grey box instead, on the reasoning that a stock
 * image would be dishonest — but a real screenshot of the real product is
 * neither a stock image nor a placeholder.
 *
 *   npm run build && node scripts/shoot-site.mjs
 */
import { _electron as electron } from 'playwright'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = process.cwd()
/*
 * SHOTS_OUT, SHOTS_SIZE (e.g. 1920x1080) and SHOTS_FULL=1 make the Microsoft
 * Store's set: its screenshots are whole windows, 1366x768 or larger.
 */
const OUT = process.env.SHOTS_OUT ? resolve(process.env.SHOTS_OUT) : resolve(ROOT, 'web/public/shots')
const [W, H] = (process.env.SHOTS_SIZE ?? '1600x1000').split('x').map(Number)
const FULL = process.env.SHOTS_FULL === '1'
mkdirSync(OUT, { recursive: true })

const userData = mkdtempSync(join(tmpdir(), 'autosermon-site-shots-'))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const app = await electron.launch({
  args: [join(ROOT, 'out/main/index.js'), '--disable-gpu', '--no-sandbox', `--user-data-dir=${userData}`],
  env: {
    ...env,
    NODE_ENV: 'test',
    AUTOSERMON_E2E: '1',
    AUTOSERMON_USER_DATA: userData,
    AUTOSERMON_SKIP_ONBOARDING: '1'
  },
  timeout: 60_000
})

const page = await app.firstWindow()
await page.waitForLoadState('domcontentloaded')
await page.waitForSelector('header', { timeout: 30_000 })
// 16:10 at 2x: big enough to read, and the proportion the site lays out for.
await page.setViewportSize({ width: W, height: H })

const store = (fn, arg) => page.evaluate(fn, arg)
const shot = async (name, clip) => {
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(OUT, `${name}.png`), ...(clip && !FULL ? { clip } : {}) })
  console.log('shot', name)
}

/* ------------------------------------------------- 1. detection at work */

/*
 * Seeded rather than spoken: driving real speech through the recogniser would
 * make the picture depend on a model's mood. The shapes are exactly what the
 * live pipeline produces.
 */
const verse = (book, bookIndex, chapter, verseNo, text) => ({
  ref: `${book} ${chapter}:${verseNo}`,
  bookIndex,
  book,
  chapter,
  verse: verseNo,
  text,
  translation: 'KJV'
})

await store((seed) => {
  const now = Date.now()
  window.__STORE__.setState({
    transcript: seed.lines,
    detections: [
      {
        id: 'd1',
        kind: 'paraphrase',
        ref: 'Romans 8:28',
        verses: [seed.rom828],
        confidence: 84,
        sourceText: 'And we know that God works all things together for the good of those who love him.',
        at: now - 20_000,
        starred: false,
        read: false,
        wentLive: false
      },
      {
        id: 'd2',
        kind: 'direct',
        ref: 'Romans 1:1',
        verses: [seed.rom11],
        confidence: 100,
        sourceText: 'Turn with me this morning to the letter to the Romans.',
        at: now - 40_000,
        starred: false,
        read: true,
        wentLive: true
      }
    ],
    transcription: { state: 'listening', mode: 'local', elapsed: 2_612, level: 0.42 }
  })
}, {
  lines: [
    { id: 't1', t: 1_284, text: 'Turn with me this morning to the letter to the Romans.', final: true },
    { id: 't2', t: 1_293, text: 'Paul is writing to a church he has never met.', final: true },
    {
      id: 't3',
      t: 1_305,
      text: 'And we know that God works all things together for the good of those who love him.',
      final: true
    },
    { id: 't4', t: 1_317, text: 'That is not a promise that everything is good.', final: true },
    { id: 't5', t: 1_325, text: 'It is a promise that nothing is wasted.', final: false }
  ],
  rom828: verse(
    'Romans',
    45,
    8,
    28,
    'And we know that all things work together for good to them that love God, to them who are the called according to his purpose.'
  ),
  rom11: verse(
    'Romans',
    45,
    1,
    1,
    'Paul, a servant of Jesus Christ, called to be an apostle, separated unto the gospel of God,'
  )
})
/*
 * Through the action, not setState. And the screen is called 'verses': the
 * nav labels it "Bible", which is the name in every other part of the product.
 */
await store(() => window.__STORE__.getState().setScreen('verses'))
// Let the KJV index toasts finish so they are not in the picture.
await page.waitForTimeout(6_000)
await shot('detection')

/* ------------------------------------------------------ 2. slide editor */

await store(() => {
  const st = window.__STORE__.getState()
  const item = st.items.find((i) => (i.slides ?? []).length > 1) ?? st.items[0]
  if (item) st.openEditor(item.id, 0)
})
await page.waitForTimeout(1500)
// Select the text layer: an empty inspector saying "select something" is a
// worse picture of the editor than the controls an operator actually uses.
await page.locator('[class*="layerRow"], [class*="layer_"]').first().click({ timeout: 5_000 }).catch(() => {})
await page.waitForTimeout(800)
await shot('editor')
await page.keyboard.press('Escape')
await page.waitForTimeout(400)

/* -------------------------------------------------- 3. timer / recorder */

/*
 * Close the editor first. It is a full-screen overlay, so switching the screen
 * underneath it changes nothing visible — the "timer" shot was the editor.
 * Closed through the store rather than Escape, which can raise a discard
 * prompt if the click above dirtied the document.
 */
await store(() => window.__STORE__.getState().setOverlay({ editorOpen: false, editorItemId: null }))
await page.waitForTimeout(600)

await store(() => window.__STORE__.getState().setScreen('timer'))
await page.waitForTimeout(600)
await shot('timer')

/* ------------------------------------------------------- 4. AI settings */

// Outputs settings, and the theme editor, for a look at the new shape.
await store(() => window.__STORE__.getState().setSettingsPage('display'))
await page.waitForTimeout(900)
await shot('settings-outputs')
await store(() => window.__STORE__.getState().setOverlay({ layoutOpen: true }))
await page.waitForTimeout(1400)
await shot('theme-editor')
await store(() => window.__STORE__.getState().setOverlay({ layoutOpen: false }))
await page.waitForTimeout(400)

await store(() => window.__STORE__.getState().setSettingsPage('ai'))
await page.waitForTimeout(600)
/*
 * The top of the page only.
 *
 * Below the Defaults card each provider reports "Unable to load models" —
 * true here, because this throwaway profile has no account and no keys, and
 * meaningless on a marketing page. The claim being illustrated is the provider
 * and model picker, which is what this region holds. Cropped, never edited.
 */
await shot('ai-providers', { x: 0, y: 0, width: 1600, height: 600 })

await app.close()
rmSync(userData, { recursive: true, force: true })
console.log(`\nWrote site screenshots to ${OUT}`)
