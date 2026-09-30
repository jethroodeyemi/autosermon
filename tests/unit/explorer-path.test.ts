/**
 * Where a file the Microsoft Store copy keeps under AppData really is.
 *
 * Windows keeps what a packaged app writes to %APPDATA% in the package's own
 * folder, so the app's AppData\Roaming\autosermon is really
 * AppData\Local\Packages\<family>\LocalCache\Roaming\autosermon — and Explorer,
 * outside the package, finds nothing at the first. Show in folder, the
 * recordings folder and the log folder are handed the second.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const HOME = 'C:\\Users\\church'
vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'appData' ? `${HOME}\\AppData\\Roaming` : HOME) }
}))
const { explorerPath } = await import('../../src/main/paths')

const FAMILY = 'AutoSermon.AutoSermon_vmp2gacrj9gfg'
const INSTALLED = `C:\\Program Files\\WindowsApps\\AutoSermon.AutoSermon_1.0.0.0_x64__vmp2gacrj9gfg\\app\\AutoSermon.exe`

describe.skipIf(process.platform !== 'win32')('explorerPath', () => {
  const was = { store: process.windowsStore, exec: process.execPath, local: process.env.LOCALAPPDATA }
  let local: string

  beforeAll(() => {
    local = mkdtempSync(join(tmpdir(), 'as-explorer-'))
    mkdirSync(join(local, 'Packages', FAMILY, 'LocalCache', 'Roaming', 'autosermon', 'logs'), { recursive: true })
    process.env.LOCALAPPDATA = local
  })

  afterAll(() => {
    Object.defineProperty(process, 'windowsStore', { value: was.store, configurable: true })
    Object.defineProperty(process, 'execPath', { value: was.exec, configurable: true })
    process.env.LOCALAPPDATA = was.local
    rmSync(local, { recursive: true, force: true })
  })

  const asStore = (on: boolean): void => {
    Object.defineProperty(process, 'windowsStore', { value: on, configurable: true })
    Object.defineProperty(process, 'execPath', { value: on ? INSTALLED : was.exec, configurable: true })
  }

  it('gives Explorer the package’s own folder for the Store copy', () => {
    asStore(true)
    expect(explorerPath(`${HOME}\\AppData\\Roaming\\autosermon\\logs`)).toBe(
      join(local, 'Packages', FAMILY, 'LocalCache', 'Roaming', 'autosermon', 'logs')
    )
  })

  it('leaves a path outside AppData, or one the package has not written, as it is', () => {
    asStore(true)
    expect(explorerPath('D:\\Recordings\\Sunday')).toBe('D:\\Recordings\\Sunday')
    expect(explorerPath(`${HOME}\\AppData\\Roaming\\autosermon\\nothing-here`)).toBe(`${HOME}\\AppData\\Roaming\\autosermon\\nothing-here`)
  })

  it('changes nothing for a copy installed any other way', () => {
    asStore(false)
    expect(explorerPath(`${HOME}\\AppData\\Roaming\\autosermon\\logs`)).toBe(`${HOME}\\AppData\\Roaming\\autosermon\\logs`)
  })
})
