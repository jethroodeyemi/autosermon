/**
 * The browser display, opened the way an operator checks it.
 *
 * It is a screen like any other, so it has to show what the program is
 * showing, follow a screen the operator chose, and — when it is black — say
 * why, because a black browser tab is indistinguishable from a broken one.
 */
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { Output, ServerStatus, Theme } from '../../src/shared/types'

let h: Harness
let browser: Browser
let display: Page
const PORT = 19_857

/**
 * A profile signed in on Standard, the plan that includes the web display.
 *
 * The same account.json the main process keeps after a gateway sync, so the
 * app boots believing it, with no gateway or token involved (see spec 32).
 */
function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-57-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec57@church.test',
        plan: 'standard',
        active: true,
        usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
      },
      unreported: { credits: 0, minutes: 0 }
    }),
    'utf8'
  )
  return dir
}

test.beforeAll(async () => {
  h = await launch({ userData: standardProfile() })
  // A port of this spec's own: another spec on the default would lose the race.
  await invoke(h.page, 'settings:patch', { network: { port: PORT }, display: { web: { enabled: true } } })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)

  browser = await chromium.launch()
  display = await browser.newPage()
  await display.goto(`http://127.0.0.1:${PORT}/display`)
  await display.waitForTimeout(800)
})

test.afterAll(async () => {
  await browser?.close()
  await invoke(h?.page, 'server:stop').catch(() => undefined)
  await h?.close()
})

const painted = (): Promise<string> =>
  display.evaluate(() =>
    Array.from(document.querySelectorAll('.scene'))
      .map((s) => (s as HTMLElement).innerText)
      .join(' ')
      .trim()
  )

const hint = (): Promise<string> =>
  display.evaluate(() => {
    const el = document.getElementById('offair')
    if (!el) return ''
    return getComputedStyle(el).opacity === '0' ? '' : (el.innerText ?? '').trim()
  })

test('a slide on the program reaches the browser', async () => {
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:show', { type: 'message', text: '57 ON THE WEB' })
  await expect.poll(painted, { timeout: 10_000 }).toContain('57 ON THE WEB')
  expect(await hint(), 'nothing is wrong, so nothing should be said').toBe('')
})

test('with the output off the page says so instead of looking broken', async () => {
  await invoke(h.page, 'program:setLive', false)
  /*
   * A black page and a failed page look identical. The projector shows black
   * because that is correct; the operator checking the URL needs to be able
   * to tell the difference.
   */
  await expect.poll(hint, { timeout: 10_000 }).toContain('Output is off')

  await invoke(h.page, 'program:setLive', true)
  await expect.poll(hint, { timeout: 10_000 }).toBe('')
})

test('a blackout says that too, and is not confused with being off', async () => {
  await invoke(h.page, 'program:blackout', true)
  await expect.poll(hint, { timeout: 10_000 }).toContain('Blacked out')
  await invoke(h.page, 'program:blackout', false)
  await expect.poll(hint, { timeout: 10_000 }).toBe('')
})

test('the operator can choose which screen the browser mirrors', async () => {
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  expect(outputs.length, 'no screens to choose between').toBeGreaterThan(0)
  const wanted = outputs[outputs.length - 1]

  await invoke(h.page, 'settings:patch', { display: { web: { outputId: wanted.id } } })
  await invoke(h.page, 'program:setLive', false)
  await expect
    .poll(hint, { timeout: 10_000 })
    .toContain(wanted.name)

  await invoke(h.page, 'settings:patch', { display: { web: { outputId: null } } })
  await invoke(h.page, 'program:setLive', true)
})

test('the mirrored screen’s own colour shows wherever nothing covers it', async () => {
  // A livestream's chroma-key green, the same colour the desktop output paints.
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  const mirror = outputs.find((o) => o.enabled) ?? outputs[0]!

  await invoke(h.page, 'program:updateOutput', mirror.id, { background: '#00b140' })
  try {
    await expect
      .poll(() => display.evaluate(() => getComputedStyle(document.body).backgroundColor), { timeout: 10_000 })
      .toBe('rgb(0, 177, 64)')
  } finally {
    await invoke(h.page, 'program:updateOutput', mirror.id, { background: null })
  }
})

test('the media layer reaches the browser under the slide', async () => {
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:showMedia', { type: 'solid', value: '#123456' })
  await expect
    .poll(
      async () =>
        display.evaluate(() => {
          const el = document.getElementById('medial')
          return el ? getComputedStyle(el).backgroundColor : ''
        }),
      { timeout: 10_000 }
    )
    .toBe('rgb(18, 52, 86)')

  await invoke(h.page, 'program:clearMedia')
  await expect
    .poll(
      async () =>
        display.evaluate(() => {
          const el = document.getElementById('medial')
          return el ? el.getAttribute('style') ?? '' : ''
        }),
      { timeout: 10_000 }
    )
    .toBe('')
  await invoke(h.page, 'program:clear')
})

test('a verse fades or cuts as the mirrored screen’s theme says', async () => {
  /*
   * Verses are set in themes, and whether a verse's words cross-fade as they
   * change (the theme editor's Animations › New words) is the one control for
   * this now. The browser follows the scripture theme of the screen it
   * mirrors, the way each screen follows its own.
   */
  const verse = {
    type: 'scripture',
    ref: 'John 3:16',
    translation: 'KJV',
    verses: [{ ref: 'John 3:16', bookIndex: 43, book: 'John', chapter: 3, verse: 16, text: '57 For God so loved', translation: 'KJV' }]
  }
  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  const base = snap.themes.find((t) => t.id === 'layout-scripture')!
  expect(base.textMotion?.change, 'the scripture theme that ships cross-fades its words').toBe('fade')
  // The same theme with its words cutting in.
  const { textMotion: _fades, ...still } = base
  const cut: Theme = { ...still, id: '57-theme-cut', name: '57 Cut', system: false }
  await invoke(h.page, 'library:saveTheme', cut)
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  const mirrored = outputs[0]!
  await invoke(h.page, 'settings:patch', { display: { web: { outputId: mirrored.id } } })
  await invoke(h.page, 'program:updateOutput', mirrored.id, { scriptureLayoutId: cut.id })

  const duration = (): Promise<string> =>
    display.evaluate(() => {
      const shown = Array.from(document.querySelectorAll<HTMLElement>('.scene')).find((s) => s.innerText.includes('57 For God'))
      return shown ? shown.style.transitionDuration : ''
    })

  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:show', verse)
  await expect.poll(duration, { timeout: 10_000 }).toBe('0ms')

  await invoke(h.page, 'program:updateOutput', mirrored.id, { scriptureLayoutId: base.id })
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:show', verse)
  await expect.poll(duration, { timeout: 10_000 }).not.toBe('0ms')

  await invoke(h.page, 'program:updateOutput', mirrored.id, { scriptureLayoutId: null })
  await invoke(h.page, 'settings:patch', { display: { web: { outputId: null } } })
  await invoke(h.page, 'library:deleteTheme', cut.id).catch(() => undefined)
  await invoke(h.page, 'program:clear')
})

test('on a plan without the web display the page says so instead of showing the program', async () => {
  /*
   * Only the Web display switch used to check the plan, while the server it
   * starts is also started by Network, the remote link and the media window —
   * so /display answered on every plan. Signing out drops to Free.
   */
  await invoke(h.page, 'account:signOut')
  const res = await fetch(`http://127.0.0.1:${PORT}/display`)
  expect(res.status).toBe(403)
  const page = await res.text()
  expect(page, 'the page must say what is missing').toContain('Web output needs an AutoSermon account on Standard.')
  expect(page, 'and must not be the display').not.toContain('id="stage"')

  const index = await (await fetch(`http://127.0.0.1:${PORT}/`)).text()
  expect(index, 'the start page must not link to a refused page').not.toContain('href="/display"')
})
