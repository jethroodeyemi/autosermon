/**
 * Giving a file or a folder the app has just written its final name.
 *
 * On Windows an antivirus scanner or the search indexer can hold a new file
 * for a moment, and so can a program that has only just closed; until they let
 * go, a rename fails with EPERM, EBUSY or EACCES. Failing there told people
 * their settings could not be saved, or that the speech engine they had just
 * downloaded could not be installed.
 */
import { rename } from 'node:fs/promises'

/** How long a file being saved is tried again. */
const SAVE_MS = 1000
/**
 * How long something downloaded is: a scanner reads all of it first, and the
 * whole of a folder must be free, the program just run from it included.
 */
export const INSTALL_MS = 10_000

const FIRST_WAIT_MS = 60
const LONGEST_WAIT_MS = 1000

/** Renames `from` to `to`, trying again for up to `forMs` while Windows refuses. */
export const renameWhenFree = async (from: string, to: string, forMs = SAVE_MS): Promise<void> => {
  const until = Date.now() + forMs
  for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
    try {
      await rename(from, to)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if ((code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') || Date.now() + wait > until) throw err
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
}
