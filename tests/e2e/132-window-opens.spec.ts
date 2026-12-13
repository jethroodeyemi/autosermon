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
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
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
  // Stage first, as the header's Stage button, so its window is the first one open.
  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', true)
  await awaitWindow(stage.id)
  await invoke(h.page, 'program:setLive', true)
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

/**
 * Kills the page's process, as a crash would, and returns once the app has
 * been told it died. The system's kill, not forcefullyCrashRenderer(): that
 * one makes the page write out its memory first, which on Linux can outlast
 * the test (a 23 GB core under WSL) before the app hears of it.
 */
const crash = (id: string): Promise<void> =>
  h.app.evaluate(
    ({ BrowserWindow }, needle) =>
      new Promise<void>((resolve) => {
        const contents = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(needle))!.webContents
        contents.once('render-process-gone', () => resolve())
        process.kill(contents.getOSProcessId(), 'SIGKILL')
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

/* ------------------------------------------- the desk and the stream window */

/**
 * The main window and the stream window used to only log a crashed renderer
 * (windows.ts), leaving the desk a dead rectangle the operator could not
 * recover from short of restarting the app mid-service. They now reload the
 * same way an output does.
 *
 * Playwright's own `Page` object is permanently unusable once its renderer
 * reports `crash` — even after Electron reloads the same window — so these
 * read the recovered window back through the main process (`BrowserWindow` +
 * `executeJavaScript`), exactly as `paintedBy` does for an output above,
 * rather than through `h.page`.
 */
test.describe('the main window and the stream window recover from a crash too', () => {
  test('a crashed main window reloads and boots again with the service state', async () => {
    const h2 = await launch()
    try {
      await invoke(h2.page, 'program:show', { type: 'message', text: 'Before the main window crashed' })

      await h2.app.evaluate(
        ({ BrowserWindow }) =>
          new Promise<void>((resolve) => {
            const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('output='))!
            win.webContents.once('render-process-gone', () => resolve())
            process.kill(win.webContents.getOSProcessId(), 'SIGKILL')
          })
      )

      // A fresh renderer process starts with empty JS state; seeing the
      // message again proves `boot()` re-read it from the main process,
      // not that anything survived in memory.
      await expect
        .poll(
          () =>
            h2.app.evaluate(({ BrowserWindow }) => {
              const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('output='))!
              if (win.webContents.isCrashed()) return null
              return win.webContents
                .executeJavaScript('JSON.stringify(window.__STORE__ && window.__STORE__.getState().program.content)')
                .catch(() => null)
            }),
          { timeout: 20_000, message: 'the main window never came back after crashing' }
        )
        .toContain('Before the main window crashed')
    } finally {
      await h2.close()
    }
  })

  test('a crashed stream window reloads and re-engages', async () => {
    const h2 = await launch()
    try {
      await invoke(h2.page, 'settings:patch', { features: { stream: true } })
      await invoke(h2.page, 'stream:watch', true)

      const streamText = (): Promise<string | null> =>
        h2.app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('stream.html'))
          if (!win || win.webContents.isCrashed()) return null
          return win.webContents.executeJavaScript('typeof window.__streamRecord').catch(() => null)
        })

      await expect.poll(streamText, { timeout: 15_000, message: 'the stream window never opened' }).toBe('function')

      await h2.app.evaluate(
        ({ BrowserWindow }) =>
          new Promise<void>((resolve) => {
            const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('stream.html'))!
            win.webContents.once('render-process-gone', () => resolve())
            process.kill(win.webContents.getOSProcessId(), 'SIGKILL')
          })
      )

      await expect
        .poll(streamText, { timeout: 20_000, message: 'the stream window never came back after crashing' })
        .toBe('function')
      // The reloaded page reports in again, so a run on air can pick it up.
      await expect
        .poll(async () => (await invoke<{ engine: { ready: boolean } }>(h2.page, 'stream:state')).engine.ready, {
          timeout: 20_000,
          message: 'the reloaded stream page never said it was ready'
        })
        .toBe(true)
    } finally {
      await invoke(h2.page, 'stream:watch', false).catch(() => undefined)
      await h2.close()
    }
  })
})
