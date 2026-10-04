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
