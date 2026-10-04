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
