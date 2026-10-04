/**
 * "+ Add content → Live slides" starts the local server and opens the web display.
 *
 * It started the server on every plan, though the page is a Standard feature and
 * is refused below it, so a Free church got a browser tab onto a refusal and the
 * server running for nothing. And a port that was taken came back from the main
 * process as "not running", which the menu announced as "Live slides started".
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

async function liveSlides(h: Harness): Promise<void> {
  await h.page.getByRole('button', { name: /Add content/ }).first().click()
  await h.page.getByRole('menuitem', { name: 'Live slides' }).click()
}

const webEnabled = async (h: Harness): Promise<boolean> =>
  (await invoke<Settings>(h.page, 'settings:get')).display.web.enabled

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
    await liveSlides(free)
    await expect(toast(free, /Web output needs an AutoSermon account/)).toBeVisible()
    await free.page.waitForTimeout(800)
    expect((await status(free)).running, 'the server was started for a page the plan refuses').toBe(false)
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
    await invoke(pro?.page, 'server:stop').catch(() => undefined)
    await new Promise<void>((resolve) => (squatter ? squatter.close(() => resolve()) : resolve()))
    await pro?.close()
  })

  test('a port that is taken is reported, not announced as started', async () => {
    squatter = createServer()
    await new Promise<void>((resolve, reject) => {
      squatter!.once('error', reject)
      squatter!.listen(PORT, '0.0.0.0', resolve)
    })
    await liveSlides(pro)
    await expect(toast(pro, /Live slides could not start/)).toBeVisible()
    await expect(toast(pro, /Live slides started|Live slides available/)).toHaveCount(0)
    expect((await status(pro)).running).toBe(false)
    expect(await opened(pro), 'a browser was opened onto a server that is not there').toEqual([])
    await new Promise<void>((resolve) => squatter!.close(() => resolve()))
    squatter = null
  })

  test('starts the server, says where, and opens the display', async () => {
    await liveSlides(pro)
    await expect(toast(pro, /Live slides available at http:\/\/.+\/display/)).toBeVisible()
    const now = await status(pro)
    expect(now.running).toBe(true)
    expect(now.port).toBe(PORT)
    await expect.poll(async () => (await opened(pro)).length, { timeout: 5000 }).toBe(1)
    expect((await opened(pro))[0]).toBe(now.displayUrl)
    expect(now.displayUrl).toMatch(new RegExp(`:${PORT}/display$`))
  })

  test("the Local server row's Stop also leaves the web display off, and Start does not turn it on", async () => {
    await invoke(pro.page, 'settings:patch', { display: { web: { enabled: true } } })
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
