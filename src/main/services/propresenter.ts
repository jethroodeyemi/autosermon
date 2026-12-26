/**
 * ProPresenter output.
 *
 * ProPresenter reads text from files on disk — that is the integration point
 * it actually offers, and it is what Settings › Integrations has always
 * described: "text file output ... for Live Slides". Nothing was writing them.
 * The switch was on, the folder was chosen, and no file ever appeared, because
 * the folder was kept in the renderer's local storage where the main process —
 * the only part of the app that can write to disk — could not see it.
 *
 * Four files, so an operator can bind each to its own text element:
 *
 *   autosermon-text.txt         what is on the audience screen right now
 *   autosermon-reference.txt    "John 3:16", or the slide's title
 *   autosermon-translation.txt  "KJV", empty for anything but scripture
 *   autosermon-status.txt       "live" or "clear", for a trigger
 *
 * They are emptied rather than deleted when the output is cleared, because a
 * watcher pointed at a file that has vanished usually keeps showing the last
 * thing it read — which on a Sunday means a verse staying up after the
 * operator has taken it down.
 */
import { shownRef } from '../../shared/book-name'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProgramState, Settings } from '../../shared/types'
import { log } from '../log'

interface Frame {
  text: string
  reference: string
  translation: string
  status: 'live' | 'clear'
}

const EMPTY: Frame = { text: '', reference: '', translation: '', status: 'clear' }

/** The plain text of whatever the congregation is looking at. */
export const frameOf = (state: ProgramState): Frame => {
  const content = state.content
  if (!content || state.blackout || !state.live) return EMPTY

  switch (content.type) {
    case 'scripture': {
      const text = content.verses.map((v) => v.text).join(' ').replace(/\s+/g, ' ').trim()
      return { text, reference: shownRef(content.ref, content.verses), translation: content.translation, status: 'live' }
    }
    case 'note':
      return {
        text: content.note.text ?? '',
        reference: content.note.type,
        translation: '',
        status: 'live'
      }
    case 'message':
      return { text: content.text, reference: '', translation: '', status: 'live' }
    case 'slide': {
      // Every text layer, top to bottom, which is what a slide reads as.
      const text = content.slide.layers
        .filter((l) => l.kind === 'text' && l.visible !== false)
        .map((l) => (l.kind === 'text' ? l.text : ''))
        .filter(Boolean)
        .join('\n')
        .trim()
      return {
        text,
        reference: content.slide.title ?? '',
        translation: '',
        status: 'live'
      }
    }
    default:
      return EMPTY
  }
}

const FILES: Array<[keyof Frame, string]> = [
  ['text', 'autosermon-text.txt'],
  ['reference', 'autosermon-reference.txt'],
  ['translation', 'autosermon-translation.txt'],
  ['status', 'autosermon-status.txt']
]

/** What was written last, so an unchanged frame does not touch the disk. */
let lastWritten = ''
let lastFolder = ''

/** The newest frame still waiting for the disk, and whether a write is under way. */
let waiting: { folder: string; frame: Frame; stamp: string } | null = null
let writing = false
/** The last failure that was logged, so a wrong path is said once and not at every frame. */
let lastFailure = ''

/**
 * Writes the waiting frame, then the one that came after it, and so on.
 *
 * One write at a time: two overlapping writes of four files each finished in
 * any order, and the folder was left holding the text of one frame beside the
 * reference of another. A frame that is overtaken while a write is under way
 * is never written at all — only the newest is.
 */
function flush(): void {
  if (writing || !waiting) return
  const job = waiting
  waiting = null
  writing = true
  void (async () => {
    try {
      await mkdir(job.folder, { recursive: true })
      await Promise.all(FILES.map(([field, name]) => writeFile(join(job.folder, name), job.frame[field], 'utf8')))
      lastFailure = ''
    } catch (err) {
      // The folder was not written, so the next change must try again rather than
      // be taken for "already written".
      if (lastWritten === job.stamp) lastWritten = ''
      const failure = `${job.folder}: ${String(err)}`
      if (failure !== lastFailure) log.warn(`propresenter: could not write to ${failure}`)
      lastFailure = failure
    } finally {
      writing = false
      flush()
    }
  })()
}

/**
 * Writes the current frame, if the integration is on and anything changed.
 *
 * Fire-and-forget: a watched folder on a disconnected network drive must slow
 * nothing down and stop nothing, so a failure is logged once and the service
 * carries on. `allowed` is the plan: the switch can be turned on by a settings
 * import or the assistant as well as by the page that hides it below Standard.
 */
export function syncProPresenter(state: ProgramState, settings: Settings, allowed = true): void {
  const { proPresenter, proPresenterFolder } = settings.integrations
  const folder = proPresenterFolder.trim()

  if (!allowed || !proPresenter || !folder) {
    lastWritten = ''
    lastFolder = ''
    waiting = null
    return
  }

  const frame = frameOf(state)
  const stamp = JSON.stringify(frame)
  if (stamp === lastWritten && folder === lastFolder) return
  lastWritten = stamp
  lastFolder = folder

  waiting = { folder, frame, stamp }
  flush()
}
