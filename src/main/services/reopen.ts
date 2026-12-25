/**
 * Reopening AutoSermon once a Windows update has installed.
 *
 * electron-updater hands the downloaded installer `--updated /S --force-run`
 * and quits, and the installer is meant to open the new version when it is
 * done. It installs, and on this machine it opened nothing: run from the app,
 * from a shell and from Task Scheduler alike, the new version sat installed
 * with nothing running, and a church that clicked "Update and restart" would
 * be left looking at an empty desktop. (The installer opens the app through a
 * Start menu shortcut and the shell, which opening that same shortcut by hand
 * does fine; its own call does not.)
 *
 * So the app does not leave it to the installer. Before quitting it starts a
 * hidden PowerShell that waits for this process to end, then for the
 * installer to finish, and opens the app again. If the installer's own reopen
 * works on some machine as well, the second copy finds the single-instance
 * lock held and hands over to the first.
 *
 * Started through `cmd /c start`, and it has to be. Node ties a child it did
 * not detach to its own lifetime (a job object), so the watcher died with the
 * app it was waiting for; detached, the child gets no console at all, and
 * PowerShell given none exits without running a line. `start` gives it a
 * console of its own, minimised and hidden, outside the app's job. The script
 * travels as -EncodedCommand, so no path can break its quoting.
 */
import { tr } from '../../shared/i18n'
import { spawn } from 'node:child_process'
// Windows paths, split by Windows' rules wherever this is built or tested.
import { win32 } from 'node:path'

/** Longest the watcher waits for an installer before opening the app regardless. */
export const REOPEN_WAIT_MINUTES = 10

/** A single-quoted PowerShell string. PowerShell ends one at a curly quote too. */
const quoted = (value: string): string => `'${value.replace(/['‘’‚‛]/g, '$&$&')}'`

/** How long the "Updating" window waits for the new version's window before closing anyway. */
export const SHOWN_WAIT_SECONDS = 60

/**
 * A small "Updating AutoSermon" window, kept up from the moment the app closes
 * until the new version's window is on the screen.
 *
 * The installer runs silently, and on a real machine — antivirus reading an
 * 80 MB installer, an older disk — that is twenty seconds to a minute of
 * nothing on the screen after the app has gone. An operator took that for a
 * failed update and opened the old copy by hand. Measured on this machine:
 * twenty seconds from the app closing to the new one starting.
 */
const progressWindow = (): string[] => [
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -AssemblyName System.Drawing',
  '[System.Windows.Forms.Application]::EnableVisualStyles()',
  '$f = New-Object System.Windows.Forms.Form',
  "$f.Text = 'AutoSermon'",
  "$f.FormBorderStyle = 'FixedDialog'",
  '$f.ControlBox = $false',
  "$f.StartPosition = 'CenterScreen'",
  '$f.TopMost = $true',
  '$f.ClientSize = New-Object System.Drawing.Size(380, 108)',
  '$f.BackColor = [System.Drawing.Color]::FromArgb(24, 24, 27)',
  '$f.ForeColor = [System.Drawing.Color]::White',
  '$t = New-Object System.Windows.Forms.Label',
  `$t.Text = ${quoted(tr('Updating AutoSermon'))}`,
  "$t.Font = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold)",
  '$t.AutoSize = $true',
  '$t.Location = New-Object System.Drawing.Point(20, 16)',
  '$s = New-Object System.Windows.Forms.Label',
  `$s.Text = ${quoted(tr('AutoSermon will restart when the update is installed.'))}`,
  "$s.Font = New-Object System.Drawing.Font('Segoe UI', 9)",
  '$s.ForeColor = [System.Drawing.Color]::FromArgb(161, 161, 170)',
  '$s.AutoSize = $true',
  '$s.Location = New-Object System.Drawing.Point(20, 44)',
  '$b = New-Object System.Windows.Forms.ProgressBar',
  "$b.Style = 'Marquee'",
  '$b.MarqueeAnimationSpeed = 30',
  '$b.Location = New-Object System.Drawing.Point(20, 74)',
  '$b.Size = New-Object System.Drawing.Size(340, 12)',
  '$f.Controls.AddRange(@($t, $s, $b))',
  '$f.Show()',
  // Started through `start /min`, and Windows gives a process's first window the start's show state: it came up minimised.
  "$f.WindowState = 'Normal'",
  '$f.Activate()',
  // A window that is waited for without its messages being handled reads as "Not responding": every wait pumps them.
  'function Pump($ms) { $end = (Get-Date).AddMilliseconds($ms); while ((Get-Date) -lt $end) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 50 } }'
]

/**
 * The watcher's script: show the "Updating" window, wait for the app, then the
 * installer, then open the app, and close the window once the new version's
 * own window is up.
 */
export const reopenScript = (installer: string, exe: string, pid: number): string => {
  const process = win32.basename(installer).replace(/\.exe$/i, '')
  const app = win32.basename(exe).replace(/\.exe$/i, '')
  return [
    ...progressWindow(),
    `while (Get-Process -Id ${Math.trunc(pid)} -ErrorAction SilentlyContinue) { Pump 200 }`,
    `$until = (Get-Date).AddMinutes(${REOPEN_WAIT_MINUTES})`,
    // The installer is started before the app quits and waits for it to close; give it a moment to be seen.
    'Pump 2000',
    `while ((Get-Process -Name ${quoted(process)} -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $until)) { Pump 300 }`,
    `Start-Process -FilePath ${quoted(exe)}`,
    `$shown = (Get-Date).AddSeconds(${SHOWN_WAIT_SECONDS})`,
    `while ((Get-Date) -lt $shown) { if (Get-Process -Name ${quoted(app)} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }) { break }; Pump 300 }`,
    '$f.Close()'
  ].join('; ')
}

/**
 * The same for a Mac, where Squirrel's helper (ShipIt) swaps the app once it
 * has quit and is meant to open it again.
 *
 * In case it does not, this waits for the app to go and for ShipIt to finish,
 * then opens the app itself. Opening an app that is already running only
 * brings it forward, so if ShipIt did reopen it nothing changes.
 */
export const macReopenScript = (bundle: string, pid: number): string =>
  [
    `while kill -0 ${Math.trunc(pid)} 2>/dev/null; do sleep 0.5; done`,
    'sleep 2',
    `i=0; while pgrep -f ShipIt >/dev/null 2>&1 && [ $i -lt ${REOPEN_WAIT_MINUTES * 120} ]; do sleep 0.5; i=$((i+1)); done`,
    'sleep 1',
    `open ${shQuoted(bundle)}`
  ].join('\n')

/** A single-quoted POSIX shell string. */
const shQuoted = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`

/** Starts the Mac watcher so it outlives this process. */
export const reopenAfterMacUpdate = (bundle: string, pid: number = process.pid): void => {
  if (process.platform !== 'darwin') return
  spawn('/bin/sh', ['-c', macReopenScript(bundle, pid)], { detached: true, stdio: 'ignore' }).unref()
}

/** The command line that starts the watcher: cmd's `start`, then PowerShell with the script encoded. */
export const reopenCommand = (script: string): string[] => [
  '/d',
  '/c',
  'start',
  '""',
  '/min',
  'powershell.exe',
  '-NoProfile',
  '-NonInteractive',
  '-WindowStyle',
  'Hidden',
  '-EncodedCommand',
  Buffer.from(script, 'utf16le').toString('base64')
]

/** Starts the watcher so it outlives this process. Windows only. */
export const reopenAfterInstall = (installer: string, exe: string = process.execPath, pid: number = process.pid): void => {
  if (process.platform !== 'win32') return
  const env = { ...process.env }
  // Set, it would make the reopened AutoSermon.exe run as plain Node and exit.
  delete env.ELECTRON_RUN_AS_NODE
  spawn('cmd.exe', reopenCommand(reopenScript(installer, exe, pid)), {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    windowsVerbatimArguments: true,
    env
  }).unref()
}
