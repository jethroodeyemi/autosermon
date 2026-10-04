/**
 * Closing the operator's window with edits not yet saved.
 *
 * An editor tells main when it holds unsaved edits (app:setUnsaved). Closing
 * the window — its Close button, Alt+F4, Exit in the menu — is then put to the
 * renderer as a question instead of dropping them: the editor asks "Discard
 * unsaved changes?" and, answered, closes the window again with nothing held.
 *
 * Only what the operator does is asked about. A quit that has already begun
 * (app.quit(): the assistant's quit_app, which asked first; an update's restart;
 * the test harness) goes through, so nothing can hold the app open.
 */
import { app, type BrowserWindow } from 'electron'
import type { MainEvent } from '../shared/types'

let unsaved = false
let quitting = false
let emit: ((event: MainEvent) => void) | null = null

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

/** Holds back the window's close while an editor has unsaved edits. */
export function guardClose(win: BrowserWindow): void {
  win.on('close', (event) => {
    if (quitting || !unsaved) return
    event.preventDefault()
    askToLeave(win, false)
  })
}

/** The menu's Exit or Quit: leaves now, or asks first when an editor holds unsaved edits. */
export function requestQuit(win: BrowserWindow | null): void {
  if (win && !win.isDestroyed() && unsaved) askToLeave(win, true)
  else app.quit()
}
