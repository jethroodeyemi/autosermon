/**
 * Closing the operator's window with edits not yet saved.
 *
 * An editor tells main when it holds edits not saved yet (app:setUnsaved).
 * Closing the window — its Close button, Alt+F4, Exit in the menu — is then put
 * to the renderer instead of dropping them: the editors save, and the window
 * is closed again with nothing held. Only one whose save failed asks "Discard
 * unsaved changes?".
 *
 * A recording or a stream on air is asked about the same way, with the
 * system's prompt, since leaving stops it. On a Mac, closing the window keeps
 * the app, so it names only what goes with the window: the recording, whose
 * encoder is the window's, and not the stream, which has a window of its own.
 * Only what the operator does is asked about: a quit that has already begun
 * (app.quit(): an update's restart, the test harness) goes through, so nothing
 * can hold the app open.
 */
import { app, dialog, type BrowserWindow } from 'electron'
import type { MainEvent } from '../shared/types'

let unsaved = false
let quitting = false
let emit: ((event: MainEvent) => void) | null = null

interface LeaveCheck {
  /** What leaving would stop, as a phrase ("the recording"), or null while it is not running. */
  what: () => string | null
  /** Whether closing the operator's window stops it too, where that does not quit (a Mac). */
  withWindow: boolean
}
const leaveChecks: LeaveCheck[] = []
/** Set once the operator agreed to quit, so the closes that follow go through. */
let quitAgreed = false
/** Windows the operator agreed to close (a Mac's, which does not quit), so that close goes through. */
const closeAgreed = new WeakSet<BrowserWindow>()

/** Registers something leaving would stop: a recording, a stream on air. */
export function addLeaveCheck(what: () => string | null, options: { stopsWithWindow: boolean }): void {
  leaveChecks.push({ what, withWindow: options.stopsWithWindow })
}

/** What would stop: everything for a quit, only what goes with the window for a close that keeps the app. */
const running = (quit: boolean): string[] =>
  leaveChecks
    .filter((check) => quit || check.withWindow)
    .map((check) => check.what())
    .filter((what): what is string => Boolean(what))

/**
 * Asks with the system's own prompt before leaving stops what is running. Not
 * modal to the main process, so a recording and a stream carry on while it waits.
 */
async function agreeToStop(win: BrowserWindow | null, quit: boolean): Promise<boolean> {
  const what = running(quit)
  if ((quit && quitAgreed) || what.length === 0) return true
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
  if (quit) quitAgreed = true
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
 * Puts leaving to the renderer. On Windows and Linux closing the window is
 * quitting; a Mac keeps the app when its window closes, and only Quit leaves it.
 */
function askToLeave(win: BrowserWindow, quit: boolean): void {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  emit?.({ type: 'menu:action', action: quit || process.platform !== 'darwin' ? 'app:quitRequested' : 'window:closeRequested' })
}

/** Holds back the window's close until the editors have saved, or while a recording or stream runs. */
export function guardClose(win: BrowserWindow): void {
  win.on('close', (event) => {
    if (quitting) return
    if (unsaved) {
      event.preventDefault()
      askToLeave(win, false)
      return
    }
    // On Windows and Linux closing the window is quitting.
    const quit = process.platform !== 'darwin'
    if ((quit && quitAgreed) || closeAgreed.has(win) || running(quit).length === 0) return
    event.preventDefault()
    void agreeToStop(win, quit).then((go) => {
      if (!go || win.isDestroyed()) return
      closeAgreed.add(win)
      win.close()
    })
  })
}

/** The menu's Exit or Quit: the editors save first, and a recording or stream that runs is asked about. */
export function requestQuit(win: BrowserWindow | null): void {
  if (win && !win.isDestroyed() && unsaved) askToLeave(win, true)
  else quitWhenAgreed(win)
}
