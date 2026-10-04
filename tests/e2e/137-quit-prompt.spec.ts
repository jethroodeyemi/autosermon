/**
 * Closing the window or choosing Exit while a recording runs asks first, with
 * the system's prompt; Cancel keeps everything as it was, Quit leaves. With
 * nothing running, Exit leaves without a question.
 *
 * The prompt is answered from the main process, as an operator's click would.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'

/** Replaces the system prompt with one that answers `responses` in turn, and records what it was asked. */
async function answerPrompts(h: Harness, responses: number[], delayMs = 0): Promise<void> {
  await h.app.evaluate(({ dialog }, [list, wait]) => {
    const box = globalThis as unknown as { __ASKED__?: Array<{ message: string; detail: string; buttons: string[] }> }
    box.__ASKED__ = []
    const queue = [...(list as number[])]
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = (args.length > 1 ? args[1] : args[0]) as { message: string; detail: string; buttons: string[] }
      box.__ASKED__!.push({ message: options.message, detail: options.detail, buttons: options.buttons })
      // The operator takes a moment to answer, so a spec can see the question before the app goes.
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait as number))
      return { response: queue.shift() ?? 1, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  }, [responses, delayMs] as const)
}
const asked = (h: Harness): Promise<Array<{ message: string; detail: string; buttons: string[] }>> =>
  h.app.evaluate(() => (globalThis as unknown as { __ASKED__?: Array<{ message: string; detail: string; buttons: string[] }> }).__ASKED__ ?? [])

/** The operator's window, closed as its Close button would. */
const closeMainWindow = (h: Harness): Promise<void> =>
  h.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.isVisible() && !/output=|stream\.html/.test(w.webContents.getURL()))
    win?.close()
  })

/** File → Exit (or the app menu's Quit on a Mac), clicked. */
const exitFromMenu = (h: Harness): Promise<void> =>
  h.app.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | null => {
      for (const item of items) {
        if (item.label === 'Exit' || item.label === 'Quit AutoSermon') return item
        const inner = item.submenu ? find(item.submenu.items) : null
        if (inner) return inner
      }
      return null
    }
    const item = find(Menu.getApplicationMenu()?.items ?? [])
    item?.click()
  })

const windowsOpen = (h: Harness): Promise<number> => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length)

test('while a recording runs, closing the window and Exit ask first, and Cancel keeps it running', async () => {
  const h = await launch()
  try {
    await answerPrompts(h, [1, 1])
    await invoke(h.page, 'recorder:start', 'audio', { audio: 'audio/webm' })
    await expect.poll(async () => (await invoke<{ audio: { state: string } }>(h.page, 'recorder:status')).audio.state).not.toBe('idle')

    await closeMainWindow(h)
    await expect.poll(async () => (await asked(h)).length).toBe(1)
    expect((await asked(h))[0]).toMatchObject({ message: 'Quit AutoSermon?', detail: 'The recording will stop.', buttons: ['Quit', 'Cancel'] })
    await h.page.waitForTimeout(500)
    expect(await windowsOpen(h), 'Cancel closed the window anyway').toBeGreaterThan(0)
    expect((await invoke<{ audio: { state: string } }>(h.page, 'recorder:status')).audio.state).not.toBe('idle')

    await exitFromMenu(h)
    await expect.poll(async () => (await asked(h)).length).toBe(2)
    await h.page.waitForTimeout(500)
    expect(await windowsOpen(h), 'Cancel quit anyway').toBeGreaterThan(0)

    await invoke(h.page, 'recorder:stop', 'audio')
    await expect.poll(async () => (await invoke<{ audio: { state: string } }>(h.page, 'recorder:status')).audio.state).toBe('idle')
  } finally {
    await h.close()
  }
})

test('Quit in the prompt leaves, and with nothing running Exit leaves without asking', async () => {
  const h = await launch()
  try {
    await answerPrompts(h, [0], 1500)
    await invoke(h.page, 'recorder:start', 'audio', { audio: 'audio/webm' })
    await expect.poll(async () => (await invoke<{ audio: { state: string } }>(h.page, 'recorder:status')).audio.state).not.toBe('idle')
    const exited = new Promise<void>((resolve) => h.app.process().once('exit', () => resolve()))
    await exitFromMenu(h)
    // Asked before it goes: the prompt is up while the answer is on its way.
    await expect.poll(async () => (await asked(h))[0]?.detail, { timeout: 1200 }).toBe('The recording will stop.')
    await exited
  } finally {
    await h.close().catch(() => undefined)
  }

  const quiet = await launch()
  try {
    await answerPrompts(quiet, [1])
    const exited = new Promise<void>((resolve) => quiet.app.process().once('exit', () => resolve()))
    await exitFromMenu(quiet)
    await exited
  } finally {
    await quiet.close().catch(() => undefined)
  }
})
