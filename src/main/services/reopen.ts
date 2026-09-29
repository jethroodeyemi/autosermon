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
import { spawn } from 'node:child_process'
// Windows paths, split by Windows' rules wherever this is built or tested.
import { win32 } from 'node:path'

/** Longest the watcher waits for an installer before opening the app regardless. */
export const REOPEN_WAIT_MINUTES = 10

/** A single-quoted PowerShell string. */
const quoted = (value: string): string => `'${value.replace(/'/g, "''")}'`

/** The watcher's script: wait for the app, then the installer, then open the app. */
export const reopenScript = (installer: string, exe: string, pid: number): string => {
  const process = win32.basename(installer).replace(/\.exe$/i, '')
  return [
    `Wait-Process -Id ${Math.trunc(pid)} -ErrorAction SilentlyContinue`,
    `$until = (Get-Date).AddMinutes(${REOPEN_WAIT_MINUTES})`,
    // The installer is started before the app quits and waits for it to close; give it a moment to be seen.
    'Start-Sleep -Seconds 2',
    `while ((Get-Process -Name ${quoted(process)} -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $until)) { Start-Sleep -Milliseconds 500 }`,
    `Start-Process -FilePath ${quoted(exe)}`
  ].join('; ')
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
