/**
 * Leaving while a recording or a stream runs asks first, with the system's
 * prompt, and quits only on Quit; with nothing running it quits at once.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
    guard.addLeaveCheck(() => null, { stopsWithWindow: true })
    guard.quitWhenAgreed(null)
    await settle()
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(electron.app.quit).toHaveBeenCalledTimes(1)
  })

  it('names everything that would stop, and Cancel keeps the app open', async () => {
    const guard = await load()
    guard.addLeaveCheck(() => 'the recording', { stopsWithWindow: true })
    guard.addLeaveCheck(() => 'the stream', { stopsWithWindow: false })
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
    guard.addLeaveCheck(() => 'the stream', { stopsWithWindow: false })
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

describe('closing the window on a Mac, which keeps the app', () => {
  const platform = process.platform
  const onMac = () => Object.defineProperty(process, 'platform', { value: 'darwin' })
  const restore = () => Object.defineProperty(process, 'platform', { value: platform })

  it('names only what goes with the window, and the stream on its own window does not', async () => {
    onMac()
    try {
      const guard = await load()
      guard.addLeaveCheck(() => 'the recording', { stopsWithWindow: true })
      guard.addLeaveCheck(() => 'the stream', { stopsWithWindow: false })
      const { win, tryClose } = fakeWindow()
      guard.guardClose(win as never)
      electron.dialog.showMessageBox.mockResolvedValue({ response: 0 })
      expect(tryClose()).toBe(true)
      await settle()
      expect(electron.dialog.showMessageBox.mock.calls[0]![1]).toMatchObject({
        message: 'Close the window?',
        detail: 'The recording will stop.',
        buttons: ['Close', 'Cancel']
      })
      expect(win.close).toHaveBeenCalledTimes(1)
      expect(electron.app.quit).not.toHaveBeenCalled()

      // Closing the window agreed to nothing about quitting: Quit still asks about the stream.
      guard.quitWhenAgreed(null)
      await settle()
      expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(2)
      expect(electron.dialog.showMessageBox.mock.calls[1]![0]).toMatchObject({ message: 'Quit AutoSermon?', detail: 'The recording and the stream will stop.' })
    } finally {
      restore()
    }
  })

  it('closes without asking when only the stream runs', async () => {
    onMac()
    try {
      const guard = await load()
      guard.addLeaveCheck(() => null, { stopsWithWindow: true })
      guard.addLeaveCheck(() => 'the stream', { stopsWithWindow: false })
      const { win, tryClose } = fakeWindow()
      guard.guardClose(win as never)
      expect(tryClose()).toBe(false)
      expect(electron.dialog.showMessageBox).not.toHaveBeenCalled()
    } finally {
      restore()
    }
  })
})
