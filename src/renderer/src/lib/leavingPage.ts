/**
 * Things to put away before the app shows another page.
 *
 * Presentation is kept while another page shows, frozen as it stands
 * (App.tsx Freeze), and a menu it had open is drawn outside it, in a portal
 * the freeze does not hide. A menu open as the page changed stayed on the
 * screen with nothing left to close it, until the app was restarted (user, on
 * a MacBook, 9 Dec 2026: Transcription settings from the transcript's menu).
 * An open menu registers how to close itself here, and the store runs these
 * before it changes the page.
 */
const putAway = new Set<() => void>()

/** Run `close` before the next change of page, until the returned function is called. */
export const beforeLeavingPage = (close: () => void): (() => void) => {
  putAway.add(close)
  return () => void putAway.delete(close)
}

/** Closes whatever asked to be closed before the page changes. */
export const leavingPage = (): void => {
  for (const close of [...putAway]) close()
}
