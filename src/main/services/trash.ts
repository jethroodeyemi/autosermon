/**
 * The computer's Recycle Bin (the Trash on a Mac and on Linux).
 *
 * Electron's own way in, which never deletes a file the bin cannot take: one
 * larger than it holds, or a bin that is switched off, is refused and the file
 * stays where it was. What to do about it is the operator's to say.
 */
import { tr } from '../../shared/i18n'
import { shell } from 'electron'
import { mkdir, rename, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { log } from '../log'
import { explorerPath } from '../paths'

/** What this computer calls it. */
export const trashName = (): string => process.platform === 'win32' ? tr('Recycle Bin') : tr('Trash')

/** Longest name a file goes in under, short of what a path can hold. */
const NAME_MAX = 80

/** A name a file can have on any of the three systems. */
export const trashableName = (name: string, fallback: string): string => {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Windows drops a trailing dot or space, and then cannot find the file.
    .replace(/[. ]+$/, '')
  return cleaned || fallback
}

const taken = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

/** A path in `dir` for `name` that nothing has yet: "Loop.mp4", then "Loop (2).mp4". */
export const freePath = async (dir: string, name: string): Promise<string> => {
  const ext = extname(name)
  const stem = basename(name, ext).slice(0, NAME_MAX).trimEnd()
  for (let n = 1; ; n += 1) {
    const path = join(dir, n === 1 ? `${stem}${ext}` : `${stem} (${n})${ext}`)
    if (!(await taken(path))) return path
  }
}

/** Moves a file or a folder to the bin. False when the bin would not take it, which leaves it where it is. */
export const moveToTrash = async (path: string): Promise<boolean> => {
  try {
    if (process.env.AUTOSERMON_E2E === '1') {
      // A test's files must not fill the bin of whoever runs it: they go in a folder of the test's own.
      const bin = process.env.AUTOSERMON_E2E_TRASH
      if (!bin) throw new Error('a test without a bin of its own')
      await mkdir(bin, { recursive: true })
      await rename(path, await freePath(bin, basename(path)))
      return true
    }
    await shell.trashItem(explorerPath(path))
    return true
  } catch (err) {
    log.warn(`trash: ${basename(path)} was not taken`, err)
    return false
  }
}
