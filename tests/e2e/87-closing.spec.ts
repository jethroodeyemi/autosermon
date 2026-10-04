/**
 * Closing the operator's window.
 *
 * With an output open, closing it left that output on the screen with nothing
 * to drive it and AutoSermon running unseen — the offscreen thumbnail window
 * alone was enough to keep it alive. On Windows and Linux closing the window
 * is quitting; a Mac keeps the app in its Dock, as Mac apps do.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch } from './helpers'

test('closing the operator window quits, outputs and all', async () => {
  test.skip(process.platform === 'darwin', 'a Mac app stays in the Dock when its window closes')
  const h = await launch()
  try {
    await invoke(h.page, 'program:addOutput', 'Closing test', null, { windowed: true })
    await invoke(h.page, 'program:setLive', true)
    await expect.poll(() => h.app.windows().some((w) => w.url().includes('projection.html'))).toBe(true)

    const exited = new Promise<number | null>((done) => h.app.process().once('exit', (code) => done(code)))
    await h.page.evaluate(() => void (window as unknown as { autosermon: Record<string, () => Promise<void>> }).autosermon['window:close']()).catch(() => undefined) // the window can be gone before it answers
    const code = await Promise.race([exited, new Promise<'still running'>((done) => setTimeout(() => done('still running'), 15_000))])
    expect(code, 'AutoSermon was still running 15 s after its window closed').not.toBe('still running')
  } finally {
    await h.close()
  }
})
