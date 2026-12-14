/**
 * A download that fails must leave the update on offer.
 *
 * The updater is a scripted stand-in, run through the real service the way
 * electron-updater drives it: a release is found, the operator presses
 * Update and restart, and the download fails. The status the window then gets
 * has to name the release, so the header can keep its button and the What's
 * new dialog can say what Try again will fetch.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '../../src/shared/types'

type Listener = (...args: unknown[]) => void

const updater = vi.hoisted(() => {
  const listeners = new Map<string, Listener>()
  return {
    listeners,
    autoDownload: true,
    autoInstallOnAppQuit: true,
    channel: null as string | null,
    allowDowngrade: false,
    logger: null as unknown,
    failDownload: true,
    on(event: string, listener: Listener) {
      listeners.set(event, listener)
    },
    checkForUpdates: async () => undefined,
    downloadUpdate: async () => {
      if (updater.failDownload) throw new Error('net::ERR_INTERNET_DISCONNECTED')
    },
    quitAndInstall: () => undefined
  }
})

vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: () => '/tmp', getVersion: () => '1.0.0', getName: () => 'AutoSermon', on: () => undefined, quit: () => undefined, relaunch: () => undefined },
  BrowserWindow: { getFocusedWindow: () => null },
  clipboard: {},
  Notification: { isSupported: () => false },
  shell: { openExternal: async () => undefined, openPath: async () => '' }
}))
vi.mock('electron-updater', () => ({ autoUpdater: updater, default: { autoUpdater: updater } }))
vi.mock('../../src/main/log', () => ({ log: { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } }))
vi.mock('../../src/main/paths', () => ({ explorerPath: (p: string) => p }))
vi.mock('../../src/main/menu', () => ({ appMenuModel: () => [], runAppMenuItem: () => undefined }))
vi.mock('../../src/main/version', () => ({ appVersion: () => '1.0.0' }))
vi.mock('../../src/main/services/reopen', () => ({ reopenAfterInstall: () => undefined, reopenAfterMacUpdate: () => undefined }))
/*
 * On a Mac the service asks codesign whether the app is signed with a
 * Developer ID before it offers to install; there is no app bundle here, so it
 * would answer no and the button would open the download page instead (as an
 * unsigned build does). The release build is signed: say so, and every
 * platform runs the self-install path this file is about.
 */
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: (_file: string, _args: string[], _options: unknown, done: (err: Error | null, out: string, details: string) => void) =>
    done(null, '', 'Authority=Developer ID Application: Test')
}))

const { default: service } = await import('../../src/main/services/app')

const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
const emitted: UpdateStatus[] = []
const toasts: string[] = []

const ctx = {
  handle: (key: string, fn: (...args: unknown[]) => Promise<unknown>) => void handlers.set(key, fn),
  settings: () => ({ version_channel: 'main' }),
  onSettingsChanged: () => () => undefined,
  emit: (event: { type: string; status?: UpdateStatus }) => {
    if (event.type === 'update:status' && event.status) emitted.push(event.status)
  },
  toast: (_level: string, message: string) => void toasts.push(message),
  mainWindow: () => null
}

const NOTES = '- Follows a medley sooner'
const found = (): void =>
  updater.listeners.get('update-available')!({ version: '2.1.0', releaseNotes: NOTES, releaseDate: '2026-10-04T12:00:00.000Z' })

describe('a failed update download', () => {
  beforeEach(async () => {
    emitted.length = 0
    toasts.length = 0
    updater.failDownload = true
    if (handlers.size === 0) service.register(ctx as never)
    // The first check loads the updater and wires its events.
    await handlers.get('app:checkUpdates')!()
  })

  it('still names the release, so the header keeps its button and the dialog its notes', async () => {
    found()
    await handlers.get('app:installUpdate')!()

    const last = emitted[emitted.length - 1]
    expect(last.state).toBe('error')
    expect(last.message).toMatch(/Could not download the update/)
    expect(last.version).toBe('2.1.0')
    expect(last.notes).toContain('Follows a medley sooner')
    expect(last.releaseDate).toBe('2026-10-04T12:00:00.000Z')
    expect(toasts.join(' ')).toMatch(/Could not download the update/)
  })

  it('does the same when the updater itself reports the failure mid-download', async () => {
    found()
    updater.listeners.get('download-progress')!({ percent: 12 })
    updater.listeners.get('error')!(new Error('connection reset'))

    const last = emitted[emitted.length - 1]
    expect(last.state).toBe('error')
    expect(last.version).toBe('2.1.0')
    expect(last.message).toMatch(/Could not download the update/)
  })

  it('Try again downloads the same release, and reaches ready when it works', async () => {
    found()
    await handlers.get('app:installUpdate')!()
    expect(emitted[emitted.length - 1].state).toBe('error')

    updater.failDownload = false
    updater.listeners.get('update-downloaded')!({ version: '2.1.0' })
    const last = emitted[emitted.length - 1]
    expect(last.state).toBe('ready')
    expect(last.version).toBe('2.1.0')
  })

  it('a failed check has no release to offer, and says only that', async () => {
    updater.listeners.get('checking-for-update')!()
    updater.listeners.get('error')!(new Error('dns'))
    const last = emitted[emitted.length - 1]
    expect(last.state).toBe('error')
    expect(last.message).toMatch(/Could not check for updates/)
    expect(last.version).toBeUndefined()
  })

  it('Install with nothing on offer says so, and downloads nothing', async () => {
    updater.listeners.get('update-not-available')!()
    const download = vi.spyOn(updater, 'downloadUpdate')
    emitted.length = 0
    await handlers.get('app:installUpdate')!()

    expect(download).not.toHaveBeenCalled()
    expect(emitted).toEqual([])
    expect(toasts).toEqual(['No update to install. Check for updates first.'])
    download.mockRestore()
  })
})

describe('the check at launch', () => {
  it('marks the release it finds as found at launch, so the window opens its notes; a check asked for does not', async () => {
    if (handlers.size === 0) service.register(ctx as never)
    // electron-updater says what it found while the check runs.
    const check = vi.spyOn(updater, 'checkForUpdates').mockImplementation(async () => {
      found()
      return undefined
    })
    vi.useFakeTimers()
    try {
      emitted.length = 0
      await service.ready!()
      await vi.advanceTimersByTimeAsync(8000)
      await vi.waitFor(() => expect(emitted.some((s) => s.state === 'available')).toBe(true))
      expect(emitted.find((s) => s.state === 'available')).toMatchObject({ version: '2.1.0', atLaunch: true })
    } finally {
      vi.useRealTimers()
    }

    emitted.length = 0
    await handlers.get('app:checkUpdates')!()
    const asked = emitted.find((s) => s.state === 'available')
    expect(asked?.version).toBe('2.1.0')
    expect(asked?.atLaunch).toBeUndefined()
    check.mockRestore()
  })
})
