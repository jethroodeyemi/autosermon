/**
 * Closing the operator's window with edits not yet saved.
 *
 * An editor tells main when it holds unsaved edits (app:setUnsaved). Closing
 * the window — its Close button, Alt+F4, Exit in the menu — is then put to the
 * renderer as a question instead of dropping them: the editor asks "Discard
 * unsaved changes?" and, answered, closes the window again with nothing held.
 *
 * A recording or a stream on air is asked about the same way, with the
 * system's prompt, since leaving stops it. Only what the operator does is
 * asked about: a quit that has already begun (app.quit(): an update's restart,
 * the test harness) goes through, so nothing can hold the app open.
 */
import { app, dialog, type BrowserWindow } from 'electron'
import type { MainEvent } from '../shared/types'

let unsaved = false
let quitting = false
let emit: ((event: MainEvent) => void) | null = null

/** What leaving would stop, each as a phrase ("the recording"), or null while it is not running. */
const leaveChecks: Array<() => string | null> = []
/** Set once the operator agreed to stop what runs, so the close that follows goes through. */
let stopAgreed = false

/** Registers something leaving would stop: a recording, a stream on air. */
export function addLeaveCheck(check: () => string | null): void {
  leaveChecks.push(check)
}

const running = (): string[] => leaveChecks.map((check) => check()).filter((what): what is string => Boolean(what))

/**
 * Asks with the system's own prompt before leaving stops what is running. Not
 * modal to the main process, so a recording and a stream carry on while it waits.
 */
async function agreeToStop(win: BrowserWindow | null, quit: boolean): Promise<boolean> {
  const what = running()
  if (stopAgreed || what.length === 0) return true
  const list = what.length === 1 ? what[0]! : `${what.slice(0, -1).join(', ')} and ${what[what.length - 1]}`
  const options = {
    type: 'warning' as const,
    buttons: [quit ? 'Quit' : 'Close', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    message: quit ? 'Quit AutoSermon?' : 'Close the window?',
    detail: `${list.charAt(0).toUpperCase()}${list.slice(1)} will stop.`
  }
  const { response } = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
  if (response !== 0) return false
  stopAgreed = true
  return true
}

/** Quits, once the operator has agreed to stop a recording or stream that is running. */
export function quitWhenAgreed(win: BrowserWindow | null): void {
  void agreeToStop(win, true).then((go) => {
    if (go) app.quit()
  })
}

/** Takes the event channel and starts noting that a quit is under way. */
export function initCloseGuard(send: (event: MainEvent) => void): void {
  emit = send
  app.on('before-quit', () => {
    quitting = true
  })
}

export function setUnsavedWork(on: boolean): void {
  unsaved = on
}

/**
 * Puts the question to the renderer. On Windows and Linux closing the window is
 * quitting; a Mac keeps the app when its window closes, and only Quit leaves it.
 */
function askToLeave(win: BrowserWindow, quit: boolean): void {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  emit?.({ type: 'menu:action', action: quit || process.platform !== 'darwin' ? 'app:quitRequested' : 'window:closeRequested' })
}

/** Holds back the window's close while an editor has unsaved edits, or a recording or stream runs. */
export function guardClose(win: BrowserWindow): void {
  win.on('close', (event) => {
    if (quitting) return
    if (unsaved) {
      event.preventDefault()
      askToLeave(win, false)
      return
    }
    if (stopAgreed || running().length === 0) return
    event.preventDefault()
    // On Windows and Linux closing the window is quitting.
    void agreeToStop(win, process.platform !== 'darwin').then((go) => {
      if (go && !win.isDestroyed()) win.close()
    })
  })
}

/** The menu's Exit or Quit: asks first when an editor holds unsaved edits, or a recording or stream runs. */
export function requestQuit(win: BrowserWindow | null): void {
  if (win && !win.isDestroyed() && unsaved) askToLeave(win, true)
  else quitWhenAgreed(win)
}
