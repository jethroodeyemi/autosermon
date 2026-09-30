/**
 * Props and messages in the browser display.
 *
 * The browser is a screen like any other: it paints the props and messages
 * layers over the slide, follows the Layers of the screen it mirrors, keeps a
 * ticker running through every update, and no longer dips the whole picture
 * each time something unrelated changes.
 */
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { Output, ServerStatus } from '../../src/shared/types'

let h: Harness
let browser: Browser
let display: Page
let mirrored: Output
const PORT = 19_896

/** A profile on Standard, the plan that includes the web display (see spec 57). */
function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-96-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec96@church.test',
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

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch({ userData: standardProfile() })
  await invoke(h.page, 'settings:patch', { network: { port: PORT } })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)

  // The browser mirrors a placeholder of its own, so the test can change its Layers.
  mirrored = await invoke<Output>(h.page, 'program:addOutput', '96 Browser', null, { windowed: true })
  await invoke(h.page, 'settings:patch', { display: { web: { outputId: mirrored.id } } })
  await invoke(h.page, 'program:setLive', true)

  browser = await chromium.launch()
  display = await browser.newPage()
  await display.goto(`http://127.0.0.1:${PORT}/display`)
  await display.waitForTimeout(800)
})

test.afterAll(async () => {
  await browser?.close()
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'settings:patch', { display: { web: { outputId: null } } }).catch(() => undefined)
    if (mirrored) await invoke(h.page, 'program:removeOutput', mirrored.id).catch(() => undefined)
    await invoke(h.page, 'server:stop').catch(() => undefined)
  }
  await h?.close()
})

const layerText = (id: 'propl' | 'msgl'): Promise<string> =>
  display.evaluate((host) => (document.getElementById(host)?.innerText ?? '').replace(/\s+/g, ' ').trim(), id)

const sceneText = (): Promise<string> =>
  display.evaluate(() =>
    Array.from(document.querySelectorAll('.scene'))
      .map((s) => (s as HTMLElement).innerText)
      .join(' ')
  )

test('a prop reaches the browser, over the slide', async () => {
  await invoke(h.page, 'program:show', { type: 'message', text: '96 UNDER' })
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await expect.poll(() => layerText('propl'), { timeout: 10_000 }).toContain('Your church')
  await expect.poll(sceneText, { timeout: 10_000 }).toContain('96 UNDER')
})

test('the browser follows the Layers of the screen it mirrors', async () => {
  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { props: false } })
  await expect.poll(() => layerText('propl'), { timeout: 10_000 }).toBe('')
  expect(await sceneText(), 'the slide went with the props').toContain('96 UNDER')

  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { props: true, slides: false } })
  await expect.poll(() => layerText('propl'), { timeout: 10_000 }).toContain('Your church')
  await expect.poll(sceneText, { timeout: 10_000 }).not.toContain('96 UNDER')
  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { slides: true } })
  await expect.poll(sceneText, { timeout: 10_000 }).toContain('96 UNDER')
})

test('a message reaches the browser with its fill-ins, and follows the Messages layer', async () => {
  await invoke(h.page, 'program:showMessage', 'msg-nursery', { Child: 'Noah' })
  await expect.poll(() => layerText('msgl'), { timeout: 10_000 }).toContain('Parent of Noah, please come to the nursery')

  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { messages: false } })
  await expect.poll(() => layerText('msgl'), { timeout: 10_000 }).toBe('')
  await invoke(h.page, 'program:updateOutput', mirrored.id, { layers: { messages: true } })
  await expect.poll(() => layerText('msgl'), { timeout: 10_000 }).toContain('Parent of Noah')
  await invoke(h.page, 'program:hideMessage', 'msg-nursery')
  await expect.poll(() => layerText('msgl'), { timeout: 10_000 }).toBe('')
})

test('a ticker scrolls in the browser, and keeps going through an unrelated update', async () => {
  await invoke(h.page, 'program:showProp', 'prop-announcements')
  const at = (): Promise<number | null> =>
    display.evaluate(() => {
      const track = document.querySelector('#propl [data-prop="prop-announcements"] .scr-t') as HTMLElement | null
      return track ? track.getBoundingClientRect().left : null
    })
  await expect.poll(at, { timeout: 10_000 }).not.toBeNull()
  const first = (await at())!
  await display.waitForTimeout(700)
  const moved = (await at())!
  expect(Math.abs(moved - first), 'the ticker stood still').toBeGreaterThan(2)

  // The slide scene is not rebuilt for a change that is not its own.
  const scenesBefore = await display.evaluate(() => Array.from(document.querySelectorAll('.scene')).map((s) => s.innerHTML))
  const element = await display.evaluate(() => {
    const el = document.querySelector('#propl [data-prop="prop-announcements"]') as HTMLElement & { __mark?: number }
    el.__mark = 96
    return true
  })
  expect(element).toBe(true)
  await invoke(h.page, 'program:updateOutput', mirrored.id, { name: '96 Browser renamed' })
  await invoke(h.page, 'program:showProp', 'prop-lower-third')
  await display.waitForTimeout(700)
  const kept = await display.evaluate(
    () => (document.querySelector('#propl [data-prop="prop-announcements"]') as (HTMLElement & { __mark?: number }) | null)?.__mark
  )
  expect(kept, 'the ticker was rebuilt by an update that did not concern it').toBe(96)
  const scenesAfter = await display.evaluate(() => Array.from(document.querySelectorAll('.scene')).map((s) => s.innerHTML))
  expect(scenesAfter, 'the slide was rebuilt, and dipped, for a prop going up').toEqual(scenesBefore)
  await invoke(h.page, 'program:clear')
})

test('the control API reports the props and messages up, and puts a prop up and down', async () => {
  const token = 'spec-96-token'
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: true, token } } })
  const api = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: any }> => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    return { status: res.status, json: await res.json() }
  }

  let res = await api('POST', '/output/prop', { id: 'prop-corner-text' })
  expect(res.status).toBe(200)
  expect(res.json.on).toBe(true)
  await invoke(h.page, 'program:showMessage', 'msg-announcement')
  res = await api('GET', '/status')
  expect(res.json.output.props).toEqual([{ id: 'prop-corner-text', name: 'Corner text' }])
  expect(res.json.output.messages.map((m: { id: string }) => m.id)).toEqual(['msg-announcement'])

  // Without `on` it toggles; a prop that is not there is a 404, not a crash.
  res = await api('POST', '/output/prop', { id: 'prop-corner-text' })
  expect(res.json.on).toBe(false)
  expect((await api('POST', '/output/prop', { id: 'no-such-prop' })).status).toBe(404)
  await api('POST', '/output/prop', { id: 'prop-lower-third', on: true })
  await api('POST', '/output/clear-props')
  res = await api('GET', '/status')
  expect(res.json.output.props).toEqual([])
  // Clear on the API means every layer, messages included.
  await api('POST', '/output/clear')
  res = await api('GET', '/status')
  expect(res.json.output.messages).toEqual([])
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: false, token: '' } } })
})
