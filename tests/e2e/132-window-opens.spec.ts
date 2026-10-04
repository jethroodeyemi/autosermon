/**
 * An output window that opens while the desk is working paints what is on air now.
 *
 * A window asks the main process for the program, the timer and the library's
 * looks, and painted when the slowest answer came in. The program's answer was
 * old by then if the operator had changed it in between, and the late arrival
 * overwrote the newer state that had been pushed meanwhile: the screen showed the
 * previous slide until the next change. Plugging in a projector mid-service, or
 * switching a screen back on, does exactly this.
 */
import { expect, test, type Page } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { Output } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'program:setDisplay', null)
  await invoke(h.page, 'program:setLive', true)
})

test.afterAll(async () => {
  await normalLooks().catch(() => undefined)
  if (h) {
    const outputs = await invoke<Output[]>(h.page, 'program:outputs').catch(() => [])
    for (const o of outputs.filter((x) => x.windowed)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
  }
  await h?.close()
})

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

async function awaitWindow(id: string): Promise<Page> {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const win = windowFor(id)
    if (win) {
      await win.waitForLoadState('domcontentloaded')
      return win
    }
    await h.page.waitForTimeout(100)
  }
  throw new Error('the window never opened')
}

const painted = (win: Page): Promise<string> => win.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim())

/** Slows the library's looks (themes, layouts) for a window, which is the slowest of the three answers. */
async function slowLooks(ms: number): Promise<void> {
  // Every call goes through the one router channel; wrap it and hold back only the looks.
  await h.app.evaluate(({ ipcMain }, delay) => {
    const g = globalThis as unknown as { __router?: Router }
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Router> })._invokeHandlers
    g.__router ??= handlers.get('autosermon:invoke')
    const real = g.__router!
    handlers.set('autosermon:invoke', async (e, key, ...a) => {
      if (key === 'library:looks') await new Promise((r) => setTimeout(r, delay))
      return real(e, key, ...a)
    })
  }, ms)
}

type Router = (e: unknown, key: string, ...a: unknown[]) => Promise<unknown>

async function normalLooks(): Promise<void> {
  await h.app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { __router?: Router }
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Router> })._invokeHandlers
    if (g.__router) handlers.set('autosermon:invoke', g.__router)
  })
}

test('a window that is still loading shows the slide put up while it loaded, not the one before', async () => {
  await invoke(h.page, 'program:show', { type: 'message', text: 'Before the window' })
  await slowLooks(3000)
  const out = await invoke<Output>(h.page, 'program:addOutput', 'Late window', null, { windowed: true })
  const win = await awaitWindow(out.id)

  // It has asked for the program by now and is waiting on the library.
  await h.page.waitForTimeout(1000)
  await invoke(h.page, 'program:show', { type: 'message', text: 'Put up while loading' })

  await expect.poll(() => painted(win), { timeout: 15_000 }).toContain('Put up while loading')
  // Past the delayed answer, which is what used to overwrite it.
  await h.page.waitForTimeout(3500)
  expect(await painted(win), 'the late answer from the first request overwrote the newer slide').toContain('Put up while loading')
  expect(await painted(win)).not.toContain('Before the window')
})

/** Mean absolute difference between two pictures of the same size, 0 for identical ones. */
async function pictureGap(audienceId: string, stageId: string, picture: string): Promise<{ audience: number; stage: number }> {
  return h.app.evaluate(
    async ({ BrowserWindow, nativeImage }, ids) => {
      const of = (id: string) =>
        BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(`output=${encodeURIComponent(id)}`))
      const shot = async (id: string): Promise<Buffer> => {
        const image = await of(id)!.webContents.capturePage()
        return (image.getSize().width > 640 ? image.resize({ width: 640, quality: 'good' }) : image).toBitmap()
      }
      const gap = (a: Buffer, b: Buffer): number => {
        if (a.length !== b.length) return Number.POSITIVE_INFINITY
        let sum = 0
        for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
        return sum / a.length
      }
      const snap = nativeImage.createFromDataURL(ids.picture).toBitmap()
      return { audience: gap(snap, await shot(ids.audienceId)), stage: gap(snap, await shot(ids.stageId)) }
    },
    { audienceId, stageId, picture }
  )
}

test('the picture of the output is the audience screen, even when a stage screen opened first', async () => {
  await normalLooks()
  // Only the four sample screens on, so the first audience screen is known whatever monitors this machine has.
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed) await invoke(h.page, 'program:removeOutput', o.id)
    else await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  }
  await invoke(h.page, 'program:show', { type: 'message', text: 'What the room sees' })
  // Stage is made before the audience screens, so its window is the first one open.
  const made = await invoke<Output[]>(h.page, 'program:setupScreens')
  const stage = made.find((o) => o.name === 'Stage')!
  // The first of them, which is the one the picture is taken of.
  const audience = made.find((o) => o.name === 'Livestream')!
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(stage.id)
  const audienceWin = await awaitWindow(audience.id)
  await expect.poll(() => painted(audienceWin), { timeout: 15_000 }).toContain('What the room sees')
  await h.page.waitForTimeout(1500)

  const picture = await invoke<string>(h.page, 'program:snapshot')
  test.skip(picture === '', 'no compositor available to capture the audience window')
  expect(picture.startsWith('data:image/')).toBe(true)
  const gap = await pictureGap(audience.id, stage.id, picture)
  expect(gap.audience, 'the picture is not of the audience screen').toBeLessThan(1)
  expect(gap.stage, 'the picture is of the stage screen').toBeGreaterThan(gap.audience)
})

/* ------------------------------------------------------------ page crashes */

/** Whether the output's page is alive, and what it paints; null while it is dead or gone. */
const paintedBy = (id: string): Promise<string | null> =>
  h.app.evaluate(async ({ BrowserWindow }, needle) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(needle))
    if (!win || win.isDestroyed() || win.webContents.isCrashed()) return null
    try {
      // A page that is dying never answers; it is not painting anything.
      const text = await Promise.race([
        win.webContents.executeJavaScript('document.body.innerText'),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500))
      ])
      return text === null ? null : String(text).replace(/\s+/g, ' ').trim()
    } catch {
      return null
    }
  }, `output=${encodeURIComponent(id)}`)

/** Kills the page, and returns once the app has been told it died. */
const crash = (id: string): Promise<void> =>
  h.app.evaluate(
    ({ BrowserWindow }, needle) =>
      new Promise<void>((resolve) => {
        const contents = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(needle))!.webContents
        contents.once('render-process-gone', () => resolve())
        contents.forcefullyCrashRenderer()
      }),
    `output=${encodeURIComponent(id)}`
  )

const isDead = (id: string): Promise<boolean> =>
  h.app.evaluate(
    ({ BrowserWindow }, needle) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes(needle))!
        .webContents.isCrashed(),
    `output=${encodeURIComponent(id)}`
  )

test('a screen whose page dies is loaded again and paints what is on air', async () => {
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:show', { type: 'message', text: 'Before the crash' })
  const out = await invoke<Output>(h.page, 'program:addOutput', 'Crashing window', null, { windowed: true })
  await awaitWindow(out.id)
  await expect.poll(() => paintedBy(out.id), { timeout: 15_000 }).toContain('Before the crash')

  await crash(out.id)
  // What is put up while the page is down is what it shows when it is back.
  await invoke(h.page, 'program:show', { type: 'message', text: 'Put up during the crash' })
  await expect
    .poll(() => paintedBy(out.id), { message: 'the screen stayed dead after its page crashed', timeout: 20_000 })
    .toContain('Put up during the crash')
})

test('a screen whose page keeps dying is not loaded again for ever', async () => {
  const out = await invoke<Output>(h.page, 'program:addOutput', 'Dying window', null, { windowed: true })
  await awaitWindow(out.id)
  await expect.poll(() => paintedBy(out.id), { timeout: 15_000 }).toContain('Put up during the crash')

  for (let n = 1; n <= 3; n++) {
    await crash(out.id)
    await expect
      .poll(() => paintedBy(out.id), { message: `crash ${n} was not recovered`, timeout: 20_000 })
      .toContain('Put up during the crash')
  }
  await crash(out.id)
  await h.page.waitForTimeout(3000)
  expect(await isDead(out.id), 'a page that died four times in a minute was loaded again').toBe(true)
})
