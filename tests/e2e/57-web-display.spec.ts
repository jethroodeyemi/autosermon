/**
 * The browser display, opened the way an operator checks it.
 *
 * It is a screen like any other, so it has to show what the program is
 * showing, follow a screen the operator chose, and — when it is black — say
 * why, because a black browser tab is indistinguishable from a broken one.
 */
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { Output, ServerStatus } from '../../src/shared/types'

let h: Harness
let browser: Browser
let display: Page
const PORT = 19_857

test.beforeAll(async () => {
  h = await launch()
  // A port of this spec's own: another spec on the default would lose the race.
  await invoke(h.page, 'settings:patch', { network: { port: PORT } })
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
