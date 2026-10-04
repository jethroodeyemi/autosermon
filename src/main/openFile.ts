/**
 * Opening AutoSermon's own files from outside the app: a double-click in the
 * file manager, a file dragged onto the Dock icon, one named on the command
 * line. Windows and Linux pass the path as an ordinary argument — at launch
 * in `process.argv`, or to the already-running copy's `second-instance`
 * event; a Mac sends it through `open-file` instead, before or after the app
 * is ready. All three end up here, naming the one file that matters among
 * whatever else is on the command line.
 */
import { extname } from 'node:path'
import { ALL_DOC_EXTENSIONS } from './services/formats'

const KNOWN = new Set(ALL_DOC_EXTENSIONS.map((e) => e.toLowerCase()))

/** The first argument that names one of AutoSermon's own document files, if any. */
export const fileToOpen = (argv: string[]): string | null => {
  for (const arg of argv) {
    if (!arg || arg.startsWith('-')) continue
    const ext = extname(arg).slice(1).toLowerCase()
    if (KNOWN.has(ext)) return arg
  }
  return null
}
