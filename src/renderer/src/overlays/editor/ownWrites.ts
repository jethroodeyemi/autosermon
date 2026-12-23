/**
 * What an editor has just written, so the library sending it back is not
 * taken for a change someone else made.
 *
 * The versions of the last few seconds, not only the newest: with saves a
 * moment apart, the library's word of one can arrive after the next has gone,
 * and it would undo that one in the editor and drop its history.
 */

/** How long after a save its echo still counts as this editor's own. */
const ECHO_MS = 10_000

export interface OwnWrites {
  add: (version: string) => void
  has: (version: string) => boolean
}

export const ownWrites = (now: () => number = Date.now): OwnWrites => {
  let list: Array<{ version: string; at: number }> = []
  const recent = (): typeof list => (list = list.filter((w, i) => i === list.length - 1 || now() - w.at < ECHO_MS))
  return {
    add: (version) => {
      list = [...recent().filter((w) => w.version !== version), { version, at: now() }]
    },
    has: (version) => recent().some((w) => w.version === version)
  }
}
