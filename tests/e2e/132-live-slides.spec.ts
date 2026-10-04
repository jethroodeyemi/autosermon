/**
 * The Program panel's own Web display switch (Output to preview ▾ → Web display).
 *
 * It started the server on every plan, though the page is a Standard feature and
 * is refused below it. A port that was taken came back from the main process as
 * "not running", which was announced as started, and left the switch on. And
 * turning the display off stopped the whole local server — the phone remote,
 * uploads, the API and sync with it — though only the display was asked to go.
 *
 * This used to be "+ Add content → Live slides", which promised content and
 * added none; the switch lives with the outputs, under the same name it has in
 * Settings → Outputs.
 */
import { expect, test } from '@playwright/test'
import { createServer, type Server } from 'node:net'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { ServerStatus } from '../../src/shared/ipc'
import type { Settings } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const PORT = 20_194

function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-132ls-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec132ls@church.test',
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

/** shell.openExternal is the real decision point; the browser itself must not open. */
async function recordOpened(h: Harness): Promise<void> {
  await h.app.evaluate(({ shell }) => {
    const box = globalThis as unknown as { __OPENED__?: string[] }
    box.__OPENED__ = []
    shell.openExternal = async (url: string): Promise<void> => {
      box.__OPENED__!.push(url)
    }
  })
}
const opened = (h: Harness): Promise<string[]> =>
  h.app.evaluate(() => (globalThis as unknown as { __OPENED__?: string[] }).__OPENED__ ?? [])

const status = (h: Harness): Promise<ServerStatus> => invoke<ServerStatus>(h.page, 'server:status')
const toast = (h: Harness, text: string | RegExp) => h.page.getByRole('status').filter({ hasText: text })

/** Output to preview ▾ → Web display, which turns the web display on or off. */
async function webDisplaySwitch(h: Harness): Promise<void> {
  await h.page.locator('button[title="Output to preview"]').click()
  await h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: /^Web display/ }).first().click()
}

const webEnabled = async (h: Harness): Promise<boolean> =>
  (await invoke<Settings>(h.page, 'settings:get')).display.web.enabled

const displayStatus = async (): Promise<number> => (await fetch(`http://127.0.0.1:${PORT}/display`)).status

/** Settings → Display → Web display, where the Local server row is. */
async function openWebDisplayPage(h: Harness): Promise<void> {
  await h.page.evaluate(() =>
    (
      window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, t?: string) => void } } }
    ).__STORE__
      .getState()
      .setSettingsPage('display', 'Web display')
  )
  await expect(h.page.locator('button[title="Start the local server"], button[title="Stop the local server"]')).toBeVisible()
}
const serverButton = (h: Harness, verb: 'Start' | 'Stop') => h.page.locator(`button[title="${verb} the local server"]`)

test.describe('below the plan', () => {
  let free: Harness
  test.beforeAll(async () => {
    free = await launch()
    await invoke(free.page, 'settings:patch', { network: { port: PORT } })
    await goTo(free.page, 'service')
    await recordOpened(free)
  })
  test.afterAll(async () => {
    await free?.close()
  })

  test('says the plan, starts no server and opens no browser', async () => {
    await webDisplaySwitch(free)
    await expect(toast(free, /Web output needs an AutoSermon account/)).toBeVisible()
    await free.page.waitForTimeout(800)
    expect((await status(free)).running, 'the server was started for a page the plan refuses').toBe(false)
    expect(await webEnabled(free)).toBe(false)
    expect(await opened(free)).toEqual([])
  })

  test("Settings → Display's Local server row starts and stops the server on any plan", async () => {
    // The server carries the remote, messages, uploads and the API; none of that is a paid feature.
    await openWebDisplayPage(free)
    await serverButton(free, 'Start').click()
    await expect(toast(free, 'Local server started')).toBeVisible()
    await expect.poll(async () => (await status(free)).running, { timeout: 8000 }).toBe(true)
    expect(await webEnabled(free), 'starting the server must not switch the web display on').toBe(false)
    await expect(toast(free, /Web output needs an AutoSermon account/)).toHaveCount(0)

    await serverButton(free, 'Stop').click()
    await expect.poll(async () => (await status(free)).running, { timeout: 8000 }).toBe(false)
  })
})

test.describe('on Standard', () => {
  let pro: Harness
  let squatter: Server | null = null
  test.beforeAll(async () => {
    pro = await launch({ userData: standardProfile() })
    await invoke(pro.page, 'settings:patch', { network: { port: PORT } })
    await goTo(pro.page, 'service')
    await recordOpened(pro)
  })
  test.afterAll(async () => {
    await invoke(pro?.page, 'settings:patch', { network: { api: { enabled: false } } }).catch(() => undefined)
    await invoke(pro?.page, 'server:stop').catch(() => undefined)
    await new Promise<void>((resolve) => (squatter ? squatter.close(() => resolve()) : resolve()))
    await pro?.close()
  })

  test('a port that is taken is reported, not announced as started, and the switch goes back off', async () => {
    squatter = createServer()
    await new Promise<void>((resolve, reject) => {
      squatter!.once('error', reject)
      squatter!.listen(PORT, '0.0.0.0', resolve)
    })
    await webDisplaySwitch(pro)
    await expect(toast(pro, /The web display could not start/)).toBeVisible()
    await expect(toast(pro, /Web display on|Web display live/)).toHaveCount(0)
    expect((await status(pro)).running).toBe(false)
    await expect.poll(() => webEnabled(pro), { message: 'the switch was left on with nothing behind it' }).toBe(false)
    await new Promise<void>((resolve) => squatter!.close(() => resolve()))
    squatter = null
  })

  test('starts the server and the display, and says where', async () => {
    await webDisplaySwitch(pro)
    await expect(toast(pro, /Web display live at http:\/\/.+\/display/)).toBeVisible()
    const now = await status(pro)
    expect(now.running).toBe(true)
    expect(now.port).toBe(PORT)
    expect(now.displayUrl).toMatch(new RegExp(`:${PORT}/display$`))
    expect(await webEnabled(pro)).toBe(true)
    expect(await displayStatus()).toBe(200)
    expect(await opened(pro), 'the switch opens no browser').toEqual([])
  })

  test('off with the API in use leaves the server for it and refuses only the display; with nothing else, it stops', async () => {
    await invoke(pro.page, 'settings:patch', { network: { api: { enabled: true } } })
    await webDisplaySwitch(pro)
    await expect(toast(pro, 'Web display off.')).toBeVisible()
    expect(await webEnabled(pro)).toBe(false)
    await pro.page.waitForTimeout(400)
    expect((await status(pro)).running, 'turning the display off stopped the server the API runs on').toBe(true)
    expect(await displayStatus()).toBe(403)

    await invoke(pro.page, 'settings:patch', { network: { api: { enabled: false } } })
    await webDisplaySwitch(pro)
    await expect.poll(() => webEnabled(pro)).toBe(true)
    await webDisplaySwitch(pro)
    await expect.poll(async () => (await status(pro)).running, { timeout: 8000 }).toBe(false)
  })

  test("the Local server row's Stop also leaves the web display off, and Start does not turn it on", async () => {
    await invoke(pro.page, 'settings:patch', { display: { web: { enabled: true } } })
    await invoke(pro.page, 'server:start')
    await openWebDisplayPage(pro)
    await expect(serverButton(pro, 'Stop')).toBeVisible()

    await serverButton(pro, 'Stop').click()
    await expect.poll(async () => (await status(pro)).running, { timeout: 8000 }).toBe(false)
    expect(await webEnabled(pro), 'nothing is serving the display, so the switch is off').toBe(false)

    await serverButton(pro, 'Start').click()
    await expect.poll(async () => (await status(pro)).running, { timeout: 8000 }).toBe(true)
    expect(await webEnabled(pro), 'starting the server is not turning the display on').toBe(false)
  })
})
