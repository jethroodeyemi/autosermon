/**
 * The watcher that reopens AutoSermon after a Windows update: it waits for
 * this process, then for the installer by its process name, then opens the
 * app — with every path quoted for PowerShell, whatever the install folder is
 * called.
 */
import { describe, expect, it } from 'vitest'
import { REOPEN_WAIT_MINUTES, reopenCommand, reopenScript } from '../../src/main/services/reopen'

const installer = 'C:\\Users\\media\\AppData\\Local\\autosermon-updater\\pending\\AutoSermon-0.2.0-x64-setup.exe'
const exe = 'C:\\Users\\media\\AppData\\Local\\Programs\\AutoSermon\\AutoSermon.exe'

describe('reopening after an update', () => {
  it('waits for the app, then the installer, then opens the app', () => {
    const script = reopenScript(installer, exe, 4242).split('; ')
    expect(script[0]).toBe('Wait-Process -Id 4242 -ErrorAction SilentlyContinue')
    expect(script.find((s) => s.startsWith('while'))).toContain("Get-Process -Name 'AutoSermon-0.2.0-x64-setup'")
    expect(script.at(-1)).toBe(`Start-Process -FilePath '${exe}'`)
    expect(reopenScript(installer, exe, 4242)).toContain(`AddMinutes(${REOPEN_WAIT_MINUTES})`)
  })

  it('quotes a folder with an apostrophe in it', () => {
    const odd = "C:\\Users\\O'Neil\\AppData\\Local\\Programs\\AutoSermon\\AutoSermon.exe"
    expect(reopenScript(installer, odd, 1)).toContain("Start-Process -FilePath 'C:\\Users\\O''Neil\\AppData\\Local\\Programs\\AutoSermon\\AutoSermon.exe'")
  })

  it('takes a whole-number process id', () => {
    expect(reopenScript(installer, exe, 12.7)).toMatch(/^Wait-Process -Id 12 /)
  })

  it('is started by cmd, with the script encoded for PowerShell', () => {
    const script = reopenScript(installer, exe, 7)
    const args = reopenCommand(script)
    expect(args.slice(0, 6)).toEqual(['/d', '/c', 'start', '""', '/min', 'powershell.exe'])
    expect(args.slice(-2, -1)).toEqual(['-EncodedCommand'])
    expect(Buffer.from(args.at(-1)!, 'base64').toString('utf16le')).toBe(script)
  })
})
