/**
 * Settings → Outputs › Web display and Timer tabs, driven through the real
 * controls, against a real server on a real port and a real browser page at
 * /display — the same rig spec 57 and 132-web-output use.
 *
 * Two real bugs live here:
 *   - the Web display switch called `server:stop` on its way off, which also
 *     drops Remote, Messages, the upload page, the API and sync — services
 *     the switch's own label never mentions;
 *   - the URL row built a link from the LAN address even while the server
 *     was stopped, so Copy and Open handed out an address that never answers.
 */
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { card, clearClipboard, clipboardText, numberRow, openPage, recordShell, selectRow, shellCalls, switchRow } from './settings-kit'
import type { Output, ServerStatus, Settings } from '../../src/shared/types'

let h: Harness
let browser: Browser
let display: Page
const PORT = 20_200

/** Everything this spec writes carries this prefix (rule 6). */
const P = '133w'

/** A profile on Standard, the plan that includes the web display (see spec 57). */
function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-133w-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec133w@church.test',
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
  await recordShell(h)
  await openPage(h, 'display', 'Web display')

  browser = await chromium.launch()
  display = await browser.newPage()
})

test.afterAll(async () => {
  await browser?.close()
  if (h) {
    await invoke(h.page, 'settings:patch', {
      network: { remoteMedia: { enabled: false }, remote: { pin: '' }, api: { enabled: false }, syncMode: 'off' },
      display: { web: { enabled: false, outputId: null }, timer: { show: false, fontSize: 150 } }
    }).catch(() => undefined)
    await invoke(h.page, 'server:stop').catch(() => undefined)
  }
  await h?.close()
})

const settingsOf = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const status = (): Promise<ServerStatus> => invoke<ServerStatus>(h.page, 'server:status')

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, what: string, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms
  let last = await read()
  while (Date.now() < deadline) {
    last = await read()
    if (ok(last)) return last
    await h.page.waitForTimeout(100)
  }
  throw new Error(`${what}: last saw ${JSON.stringify(last)}`)
}

/* --------------------------------------------------------------- tests */

test('the Web display switch starts the server, and Local server shows it running', async () => {
  expect((await status()).running).toBe(false)
  await switchRow(h.page, 'Web display').click()
  await until(() => status().then((s) => s.running), (v) => v === true, 'the Web display switch never started the server')
  expect((await settingsOf()).display.web.enabled).toBe(true)

  await display.goto(`http://127.0.0.1:${PORT}/display`)
  await display.waitForTimeout(500)
  expect(await display.locator('#stage').count()).toBeGreaterThan(0)
})

test('B4: turning the Web display off leaves the server running for Remote, the API or sync, but refuses /display itself', async () => {
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: true }, remote: { pin: '135790' } } })

  await switchRow(h.page, 'Web display').click()
  await until(() => settingsOf().then((s) => s.display.web.enabled), (v) => v === false, 'the switch never turned off')
  // Give any (wrong) stop a moment to land before asserting it did not.
  await h.page.waitForTimeout(500)
  expect((await status()).running, 'the API being on must keep the server up').toBe(true)

  // The switch's own route is gated, not the server: /display refuses,
  // Remote — a page the switch never named — keeps answering.
  const displayRes = await fetch(`http://127.0.0.1:${PORT}/display`)
  expect(displayRes.status, '/display must refuse once the switch is off').toBe(403)
  expect(await displayRes.text()).toContain('The web display is off.')

  const remoteRes = await fetch(`http://127.0.0.1:${PORT}/remote`)
  expect(remoteRes.status, 'Remote must keep answering while only the display is off').toBe(200)
  expect(await remoteRes.text()).toContain('action="/remote/pin"')

  await invoke(h.page, 'settings:patch', { network: { api: { enabled: false }, remote: { pin: '' } } })
})

test('B4: with nothing else needing it, turning the Web display off stops the server', async () => {
  await switchRow(h.page, 'Web display').click()
  await until(() => status().then((s) => s.running), (v) => v === true, 'the switch never turned the server back on')

  await switchRow(h.page, 'Web display').click()
  await until(() => status().then((s) => s.running), (v) => v === false, 'the switch never stopped the server once nothing else needed it')
})

test('B4: a failed start leaves the switch off, not lit with a server that never came up', async () => {
  // Hold the port with a plain socket so the real server start fails.
  const { createServer } = await import('node:net')
  const blocker = createServer()
  await new Promise<void>((resolve, reject) => {
    blocker.once('error', reject)
    blocker.listen(PORT, '0.0.0.0', resolve)
  })
  try {
    await switchRow(h.page, 'Web display').click()
    const toastLocator = h.page.locator('[role="status"]').filter({ hasText: /could not start/i })
    await expect(toastLocator).toBeVisible({ timeout: 10_000 })
    expect((await settingsOf()).display.web.enabled, 'a failed start must not leave the switch on').toBe(false)
  } finally {
    await new Promise<void>((resolve) => blocker.close(() => resolve()))
  }
})

test('B7: the URL row disappears while the server is stopped, and comes back once it starts', async () => {
  expect((await status()).running).toBe(false)
  const web = card(h.page, 'Web display')
  await expect(web.locator('text=Start the server to get a URL')).toBeVisible()
  await expect(web.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0)

  await switchRow(h.page, 'Web display').click()
  await until(() => status().then((s) => s.running), (v) => v === true, 'the switch never started the server')
  await expect(web.getByRole('button', { name: 'Open', exact: true })).toBeVisible()
})

test('#35/#36: URL Copy and Open use the real address, not a guess', async () => {
  const url = (await status()).displayUrl!
  const web = card(h.page, 'Web display')
  await clearClipboard(h)
  await web.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => clipboardText(h)).toBe(url)

  await web.getByRole('button', { name: 'Open', exact: true }).click()
  await expect.poll(() => shellCalls(h).then((c) => c.external)).toContain(url)
})

test('#37: Mirrors changes which screen the browser follows', async () => {
  const a = await invoke<Output>(h.page, 'program:addOutput', `${P} Mirror A`, null, { windowed: true })
  const b = await invoke<Output>(h.page, 'program:addOutput', `${P} Mirror B`, null, { windowed: true })
  await invoke(h.page, 'program:updateOutput', a.id, { background: '#ff0000', enabled: true })
  await invoke(h.page, 'program:updateOutput', b.id, { background: '#0000ff', enabled: true })
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)

  const sel = selectRow(h.page, 'Mirrors')
  await sel.selectOption(a.id)
  await display.goto(`http://127.0.0.1:${PORT}/display`)
  const bg = () => display.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await until(bg, (c) => c === 'rgb(255, 0, 0)', 'Mirrors never pointed the browser at screen A')

  await sel.selectOption(b.id)
  await display.reload()
  await until(bg, (c) => c === 'rgb(0, 0, 255)', 'Mirrors never followed the change to screen B')

  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
  await invoke(h.page, 'program:removeOutput', a.id)
  await invoke(h.page, 'program:removeOutput', b.id)
  await sel.selectOption('')
})

test('B5: the browser follows the mirrored screen’s own blackout and timer switch, not only the program-wide ones', async () => {
  const out = await invoke<Output>(h.page, 'program:addOutput', `${P} Mirror C`, null, { windowed: true, enabled: true })
  await invoke(h.page, 'settings:patch', { display: { web: { outputId: out.id }, timer: { show: true } } })
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 90 })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'timer:hide', false)

  await display.goto(`http://127.0.0.1:${PORT}/display`)
  const scene = () =>
    display.evaluate(() => ({
      black: getComputedStyle(document.getElementById('black')!).opacity,
      tbar: getComputedStyle(document.getElementById('tbar')!).opacity
    }))

  // The screen's own "Timer on this screen" is on; the browser shows it
  // without the program-wide "Show timer" switch needing to agree per output.
  await invoke(h.page, 'program:updateOutput', out.id, { showTimer: true })
  await until(scene, (s) => s.tbar === '1', 'the mirrored screen’s own timer switch never reached the browser')

  // Blacking out THIS screen alone must black out the browser that mirrors it.
  await invoke(h.page, 'program:updateOutput', out.id, { blackout: true })
  await until(scene, (s) => s.black === '1' && s.tbar !== '1', 'the mirrored screen’s own blackout never reached the browser')
  await invoke(h.page, 'program:updateOutput', out.id, { blackout: false })

  // Turning the screen's own timer off hides it even while the program-wide switch stays on.
  await invoke(h.page, 'program:updateOutput', out.id, { showTimer: false })
  await until(scene, (s) => s.tbar !== '1', 'the mirrored screen’s own timer switch never hid the browser timer')

  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
  await invoke(h.page, 'program:removeOutput', out.id)
  await invoke(h.page, 'settings:patch', { display: { web: { outputId: null }, timer: { show: false } } })
})

test('B5: a mirrored screen turned into a stage screen lets go of Mirrors instead of leaving a stale, silently-ignored choice', async () => {
  const out = await invoke<Output>(h.page, 'program:addOutput', `${P} Mirror D`, null, { windowed: true, enabled: true })
  await invoke(h.page, 'settings:patch', { display: { web: { outputId: out.id } } })
  await until(() => settingsOf().then((s) => s.display.web.outputId), (v) => v === out.id, 'Mirrors never picked the new screen')

  await invoke(h.page, 'program:updateOutput', out.id, { role: 'stage' })
  await until(() => settingsOf().then((s) => s.display.web.outputId), (v) => v === null, 'turning the mirrored screen into a stage screen never let Mirrors go')
  await expect(selectRow(h.page, 'Mirrors')).toHaveValue('')

  await invoke(h.page, 'program:removeOutput', out.id)
})

test('B8: changing the Port while the server runs shows a restart note, and Restart server applies it', async () => {
  expect((await status()).running).toBe(true)
  const field = numberRow(h.page, 'Port', 1024, 65535)
  await field.fill(String(PORT + 1))
  await field.press('Enter')

  const note = h.page.locator('text=/Still on port \\d+ until the server restarts/')
  await expect(note).toBeVisible()

  await h.page.getByRole('button', { name: 'Restart server' }).click()
  await until(() => status().then((s) => s.port), (p) => p === PORT + 1, 'Restart server never applied the new port')
  await expect(note).toHaveCount(0)

  const field2 = numberRow(h.page, 'Port', 1024, 65535)
  await field2.fill(String(PORT))
  await field2.press('Enter')
  await h.page.getByRole('button', { name: 'Restart server' }).click()
  await until(() => status().then((s) => s.port), (p) => p === PORT, 'restoring the port never took effect')
})

test('#34: Local server Stop stops the server and leaves the web display off; Start starts it alone', async () => {
  expect((await status()).running).toBe(true)
  expect((await settingsOf()).display.web.enabled).toBe(true)

  await h.page.locator('button[title="Stop the local server"]').click()
  await until(() => status().then((s) => s.running), (v) => v === false, 'Stop never stopped the server')
  expect((await settingsOf()).display.web.enabled, 'with no server there is nothing to show').toBe(false)
  await expect(switchRow(h.page, 'Web display')).toHaveAttribute('title', 'Web display — currently off')

  await h.page.locator('button[title="Start the local server"]').click()
  await until(() => status().then((s) => s.running), (v) => v === true, 'Start never started the server')
  expect((await settingsOf()).display.web.enabled, 'starting the server does not turn the web display on').toBe(false)
  const res = await fetch(`http://127.0.0.1:${PORT}/display`)
  expect(res.status, 'the display stays refused while its switch is off').toBe(403)

  await switchRow(h.page, 'Web display').click()
  await until(() => settingsOf().then((s) => s.display.web.enabled), (v) => v === true, 'the Web display switch never came back on')
})

test('#39: Network settings opens the Network page', async () => {
  await h.page.getByRole('button', { name: 'Network settings' }).click()
  await expect(h.page.locator('section h1').first()).toHaveText('Network')
  await openPage(h, 'display', 'Web display')
})

test('#41/#42: Show timer and Font size reach the browser display', async () => {
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 90 })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'timer:hide', false)

  await openPage(h, 'display', 'Timer')
  await switchRow(h.page, 'Show timer').click()
  await until(() => settingsOf().then((s) => s.display.timer.show), (v) => v === true, 'Show timer never reached settings')

  const font = numberRow(h.page, 'Font size', 24, 600)
  await font.fill('222')
  await font.press('Enter')

  await display.goto(`http://127.0.0.1:${PORT}/display`)
  const tbar = () =>
    display.evaluate(() => {
      const el = document.getElementById('tbar')
      return el ? { opacity: getComputedStyle(el).opacity, size: el.style.fontSize } : null
    })
  await until(tbar, (v) => v?.opacity === '1', 'the timer bar never showed on the browser display')
  expect((await tbar())?.size).toBe('222px')

  await switchRow(h.page, 'Show timer').click()
  await until(tbar, (v) => v?.opacity !== '1', 'turning Show timer off never hid the browser timer bar')

  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
})

test('with no audience screen to follow, the browser keeps to the program-wide Show timer', async () => {
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  const roles = new Map(outputs.map((o) => [o.id, o.role]))
  for (const o of outputs) await invoke(h.page, 'program:updateOutput', o.id, { role: 'stage' })

  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'timer:hide', false)
  await invoke(h.page, 'settings:patch', { display: { timer: { show: true } } })

  await display.goto(`http://127.0.0.1:${PORT}/display`)
  const opacity = () => display.evaluate(() => getComputedStyle(document.getElementById('tbar')!).opacity)
  await until(opacity, (v) => v === '1', 'with only stage screens, Show timer never reached the browser')

  await invoke(h.page, 'settings:patch', { display: { timer: { show: false } } })
  await until(opacity, (v) => v !== '1', 'with only stage screens, Show timer off never hid the browser timer')

  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
  for (const [id, role] of roles) await invoke(h.page, 'program:updateOutput', id, { role })
})
