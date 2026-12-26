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
 * system's prompt, since quitting stops it. On a Mac, closing the window keeps
 * the app, and both go on: they are made in a window of their own. Only what
 * the operator does is asked about: a quit that has already begun (app.quit():
 * an update's restart, the test harness) goes through, so nothing can hold the
 * app open.
 */
import { tr } from '../shared/i18n'
import { app, dialog, type BrowserWindow } from 'electron'
import type { MainEvent } from '../shared/types'

let unsaved = false
let quitting = false
let emit: ((event: MainEvent) => void) | null = null

/** What quitting would stop, 'the recording' or 'the stream', or null while it is not running. */
const leaveChecks: Array<() => string | null> = []
/** Set once the operator agreed to quit, so the closes that follow go through. */
let quitAgreed = false

/** Registers something quitting would stop: a recording, a stream on air. */
export function addLeaveCheck(what: () => string | null): void {
  leaveChecks.push(what)
}

const running = (): string[] => leaveChecks.map((what) => what()).filter((what): what is string => Boolean(what))

/**
 * Asks with the system's own prompt before quitting stops what is running. Not
 * modal to the main process, so a recording and a stream carry on while it waits.
 */
async function agreeToStop(win: BrowserWindow | null): Promise<boolean> {
  const what = running()
  if (quitAgreed || what.length === 0) return true
  const detail =
    what.length > 1
      ? tr('The recording and the stream will stop.')
      : what[0] === 'the stream'
        ? tr('The stream will stop.')
        : tr('The recording will stop.')
  const options = {
    type: 'warning' as const,
    buttons: [tr('Quit'), tr('Cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    message: tr('Quit AutoSermon?'),
    detail
  }
  const { response } = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
  if (response === 0) quitAgreed = true
  return quitAgreed
}

/** Quits, once the operator has agreed to stop a recording or stream that is running. */
export function quitWhenAgreed(win: BrowserWindow | null): void {
  void agreeToStop(win).then((go) => {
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

/**
 * Holds back the window's close until the editors have saved and, where that
 * quits (Windows and Linux), until stopping what runs has been agreed to.
 */
export function guardClose(win: BrowserWindow): void {
  win.on('close', (event) => {
    if (quitting) return
    if (unsaved) {
      event.preventDefault()
      askToLeave(win, false)
      return
    }
    if (process.platform === 'darwin' || quitAgreed || running().length === 0) return
    event.preventDefault()
    void agreeToStop(win).then((go) => {
      if (go && !win.isDestroyed()) win.close()
    })
  })
}

/** The menu's Exit or Quit: the editors save first, and a recording or stream that runs is asked about. */
export function requestQuit(win: BrowserWindow | null): void {
  if (win && !win.isDestroyed() && unsaved) askToLeave(win, true)
  else quitWhenAgreed(win)
}
