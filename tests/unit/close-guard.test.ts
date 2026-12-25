/**
 * Leaving while a recording or a stream runs asks first, with the system's
 * prompt, and quits only on Quit; with nothing running it quits at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { on: vi.fn(), quit: vi.fn() },
  dialog: { showMessageBox: vi.fn() }
}))
vi.mock('electron', () => electron)

const load = async () => {
  vi.resetModules()
  return import('../../src/main/closeGuard')
}

beforeEach(() => {
  electron.app.quit.mockReset()
  electron.dialog.showMessageBox.mockReset()
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('leaving while something runs', () => {
  it('quits at once when nothing is running', async () => {
    const guard = await load()
    guard.addLeaveCheck(() => null)
    guard.quitWhenAgreed(null)
    await settle()
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(electron.app.quit).toHaveBeenCalledTimes(1)
  })

  it('names everything that would stop, and Cancel keeps the app open', async () => {
    const guard = await load()
    guard.addLeaveCheck(() => 'the recording')
    guard.addLeaveCheck(() => 'the stream')
    electron.dialog.showMessageBox.mockResolvedValue({ response: 1 })
    guard.quitWhenAgreed(null)
    await settle()
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
    expect(electron.dialog.showMessageBox.mock.calls[0]![0]).toMatchObject({
      message: 'Quit AutoSermon?',
      detail: 'The recording and the stream will stop.',
      buttons: ['Quit', 'Cancel'],
      cancelId: 1
    })
    expect(electron.app.quit).not.toHaveBeenCalled()
  })

  it('Quit leaves, and is not asked again', async () => {
    const guard = await load()
    guard.addLeaveCheck(() => 'the stream')
    electron.dialog.showMessageBox.mockResolvedValue({ response: 0 })
    guard.quitWhenAgreed(null)
    await settle()
    expect(electron.dialog.showMessageBox.mock.calls[0]![0]).toMatchObject({ detail: 'The stream will stop.' })
    expect(electron.app.quit).toHaveBeenCalledTimes(1)
    guard.quitWhenAgreed(null)
    await settle()
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
    expect(electron.app.quit).toHaveBeenCalledTimes(2)
  })
})

/** A window the guard can hold: its 'close' handler, and whether it was closed again. */
const fakeWindow = () => {
  const handlers: Record<string, (event: { preventDefault: () => void }) => void> = {}
  const win = {
    on: (name: string, fn: (event: { preventDefault: () => void }) => void) => void (handlers[name] = fn),
    isDestroyed: () => false,
    close: vi.fn(() => handlers.close?.({ preventDefault: () => undefined }))
  }
  /** Fires 'close' as the window's own button does; true when it was held back. */
  const tryClose = (): boolean => {
    let held = false
    handlers.close?.({ preventDefault: () => void (held = true) })
    return held
  }
  return { win, tryClose }
}

describe('closing the window', () => {
  const platform = process.platform
  const on = (value: string) => Object.defineProperty(process, 'platform', { value })
  afterEach(() => on(platform))

  it('on Windows and Linux it is quitting: Cancel holds it, and Quit closes it without asking again', async () => {
    on('win32')
    const guard = await load()
    guard.addLeaveCheck(() => 'the recording')
    const { win, tryClose } = fakeWindow()
    guard.guardClose(win as never)

    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 1 })
    expect(tryClose()).toBe(true)
    await settle()
    expect(electron.dialog.showMessageBox.mock.calls[0]![1]).toMatchObject({ message: 'Quit AutoSermon?', detail: 'The recording will stop.' })
    expect(win.close).not.toHaveBeenCalled()

    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 })
    expect(tryClose()).toBe(true)
    await settle()
    expect(win.close).toHaveBeenCalledTimes(1)
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(2)
    expect(tryClose()).toBe(false)
  })

  it('on a Mac it keeps the app, and the recording and the stream go on: nothing is asked until Quit', async () => {
    on('darwin')
    const guard = await load()
    guard.addLeaveCheck(() => 'the recording')
    guard.addLeaveCheck(() => 'the stream')
    const { win, tryClose } = fakeWindow()
    guard.guardClose(win as never)
    expect(tryClose()).toBe(false)
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()

    electron.dialog.showMessageBox.mockResolvedValue({ response: 1 })
    guard.quitWhenAgreed(null)
    await settle()
    expect(electron.dialog.showMessageBox.mock.calls[0]![0]).toMatchObject({ message: 'Quit AutoSermon?', detail: 'The recording and the stream will stop.' })
    expect(electron.app.quit).not.toHaveBeenCalled()
  })
})
