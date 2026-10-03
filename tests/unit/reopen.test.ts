/**
 * The watchers that reopen AutoSermon after an update.
 *
 * On Windows: a small "Updating AutoSermon" window from the moment the app
 * closes, then waiting for this process, then for the installer by its process
 * name, then opening the app and closing the window once the new version's
 * window is up — with every path quoted for PowerShell, whatever the install
 * folder is called. On a Mac: waiting for the app and for Squirrel's ShipIt,
 * then opening the app, which only brings it forward if ShipIt already did.
 */
import { describe, expect, it } from 'vitest'
import {
  REOPEN_WAIT_MINUTES,
  SHOWN_WAIT_SECONDS,
  macReopenScript,
  reopenCommand,
  reopenScript
} from '../../src/main/services/reopen'

const installer = 'C:\\Users\\media\\AppData\\Local\\autosermon-updater\\pending\\AutoSermon-0.2.0-x64-setup.exe'
const exe = 'C:\\Users\\media\\AppData\\Local\\Programs\\AutoSermon\\AutoSermon.exe'

describe('reopening after a Windows update', () => {
  const steps = (pid = 4242): string[] => reopenScript(installer, exe, pid).split('; ')

  it('shows the updating window before it waits for anything', () => {
    const script = steps()
    const shown = script.indexOf('$f.Show()')
    const waitApp = script.findIndex((s) => s.startsWith('while (Get-Process -Id 4242'))
    expect(shown).toBeGreaterThan(-1)
    expect(waitApp).toBeGreaterThan(shown)
    expect(script).toContain("$t.Text = 'Updating AutoSermon'")
    expect(script).toContain("$s.Text = 'AutoSermon will restart when the update is installed.'")
  })

  it('waits for the app, then the installer, then opens the app, then closes the window', () => {
    const script = steps()
    const waitApp = script.findIndex((s) => s.startsWith('while (Get-Process -Id 4242'))
    const waitInstaller = script.findIndex((s) => s.includes("Get-Process -Name 'AutoSermon-0.2.0-x64-setup'"))
    const open = script.indexOf(`Start-Process -FilePath '${exe}'`)
    const waitWindow = script.findIndex((s) => s.includes("Get-Process -Name 'AutoSermon'") && s.includes('MainWindowHandle'))
    const close = script.indexOf('$f.Close()')
    expect(waitApp).toBeGreaterThan(-1)
    expect([waitApp, waitInstaller, open, waitWindow, close]).toEqual([...[waitApp, waitInstaller, open, waitWindow, close]].sort((a, b) => a - b))
    expect(close).toBe(script.length - 1)
    expect(reopenScript(installer, exe, 4242)).toContain(`AddMinutes(${REOPEN_WAIT_MINUTES})`)
    expect(reopenScript(installer, exe, 4242)).toContain(`AddSeconds(${SHOWN_WAIT_SECONDS})`)
  })

  it('keeps the window answering while it waits', () => {
    // Every wait pumps the window's messages, or it would read "Not responding".
    const script = reopenScript(installer, exe, 4242)
    expect(script).toMatch(/while \(Get-Process -Id 4242 -ErrorAction SilentlyContinue\) \{ Pump \d+ \}/)
    expect(script).toMatch(/-lt \$until\)\) \{ Pump \d+ \}/)
    expect(script).toMatch(/\{ break \}; Pump \d+ \}/)
    expect(script).not.toContain('Wait-Process')
    expect(script).not.toMatch(/Start-Sleep -Seconds/)
  })

  it('quotes a folder with an apostrophe in it', () => {
    const odd = "C:\\Users\\O'Neil\\AppData\\Local\\Programs\\AutoSermon\\AutoSermon.exe"
    expect(reopenScript(installer, odd, 1)).toContain("Start-Process -FilePath 'C:\\Users\\O''Neil\\AppData\\Local\\Programs\\AutoSermon\\AutoSermon.exe'")
  })

  it('takes a whole-number process id', () => {
    expect(reopenScript(installer, exe, 12.7)).toContain('while (Get-Process -Id 12 ')
  })

  it('is started by cmd, with the script encoded for PowerShell', () => {
    const script = reopenScript(installer, exe, 7)
    const args = reopenCommand(script)
    expect(args.slice(0, 6)).toEqual(['/d', '/c', 'start', '""', '/min', 'powershell.exe'])
    expect(args.slice(-2, -1)).toEqual(['-EncodedCommand'])
    expect(Buffer.from(args.at(-1)!, 'base64').toString('utf16le')).toBe(script)
    // Well within what a command line may hold.
    expect(args.join(' ').length).toBeLessThan(30_000)
  })
})

describe('reopening after a Mac update', () => {
  const bundle = '/Applications/AutoSermon.app'

  it('waits for the app, then for ShipIt, then opens the app', () => {
    const lines = macReopenScript(bundle, 321).split('\n')
    expect(lines[0]).toBe('while kill -0 321 2>/dev/null; do sleep 0.5; done')
    expect(lines.findIndex((l) => l.includes('pgrep -f ShipIt'))).toBeGreaterThan(0)
    expect(lines.at(-1)).toBe("open '/Applications/AutoSermon.app'")
  })

  it('quotes a bundle path with an apostrophe in it', () => {
    expect(macReopenScript("/Users/o'neil/Applications/AutoSermon.app", 1)).toContain(
      "open '/Users/o'\\''neil/Applications/AutoSermon.app'"
    )
  })

  it('gives up on ShipIt after the same wait as Windows', () => {
    expect(macReopenScript(bundle, 1)).toContain(`[ $i -lt ${REOPEN_WAIT_MINUTES * 120} ]`)
  })
})
