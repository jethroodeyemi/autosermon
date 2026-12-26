/**
 * An editor that saves by itself.
 *
 * An item's slides are saved as they are edited, a moment after the last
 * change, as ProPresenter saves them: what is on the screens is a slide's own
 * copy from when it went up, so nothing there changes. A theme, a prop or a
 * message theme does reach the screens as it is saved, so those wait for Save
 * or for the editor to be left. Leaving saves either way, and asks only when
 * the save fails.
 *
 * One save at a time: each takes what is unsaved when its turn comes, so an
 * older copy never lands on a newer one.
 */
import { tr } from '@shared/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '@/components/ui'

/** How long after the last change an item is saved. */
export const AUTOSAVE_MS = 1000

export interface AutosaveSource {
  /** Save as the operator works; without it only `flush` and `save` do. */
  asYouWork: boolean
  /** The document in view: each change of it starts the wait again. */
  doc: unknown
  /** Whether anything is unsaved at this moment. */
  unsaved: () => boolean
  /** Saves everything unsaved at this moment; throws when the library cannot take it. */
  write: () => Promise<unknown>
}

export interface Autosave {
  /** Saves what is unsaved, after any save under way. False when it could not be, once the operator has been told why. */
  flush: () => Promise<boolean>
  /** Runs a save in its turn, as the Save button's is; throws as it does. */
  save: <T>(run: () => Promise<T>) => Promise<T>
  /** The last save failed: what it could not write is still here. */
  failed: boolean
  /** Something has been saved since the editor opened. */
  saved: boolean
  /** The operator chose to let the unsaved edits go: closing does not save them. */
  letGo: () => void
}

export const saveError = (err: unknown): string => tr('Could not save. {reason}', { reason: err instanceof Error ? err.message : String(err) })

export function useAutosave(source: AutosaveSource): Autosave {
  const { push } = useToast()
  const latest = useRef(source)
  latest.current = source
  const turn = useRef<Promise<unknown>>(Promise.resolve())
  const [failed, setFailed] = useState(false)
  const failing = useRef(false)
  const [saved, setSaved] = useState(false)

  const save = useCallback(<T,>(run: () => Promise<T>): Promise<T> => {
    const mine = turn.current.then(run).then(
      (value) => {
        failing.current = false
        setFailed(false)
        setSaved(true)
        return value
      },
      (err: unknown) => {
        failing.current = true
        setFailed(true)
        throw err
      }
    )
    turn.current = mine.catch(() => undefined)
    return mine
  }, [])

  const settle = useCallback(
    async (quiet: boolean): Promise<boolean> => {
      try {
        await turn.current
        // Again for an edit made while it wrote.
        while (latest.current.unsaved()) await save(() => latest.current.write())
        return true
      } catch (err) {
        if (!quiet) push('error', saveError(err))
        return false
      }
    },
    [push, save]
  )
  const flush = useCallback(() => settle(false), [settle])

  const { asYouWork, doc } = source
  useEffect(() => {
    if (!asYouWork || !latest.current.unsaved()) return
    // Said once: a disk that is full says so at the first change, not at every one after it.
    const timer = window.setTimeout(() => void settle(failing.current), AUTOSAVE_MS)
    return () => window.clearTimeout(timer)
  }, [asYouWork, doc, settle])

  // Taken off the page by anything but its own Close, an item still saves the last second's edits.
  const dropped = useRef(false)
  const letGo = useCallback(() => {
    dropped.current = true
  }, [])
  useEffect(
    () => () => {
      const at = latest.current
      if (at.asYouWork && !dropped.current && at.unsaved()) void save(() => at.write()).catch(() => undefined)
    },
    [save]
  )

  return { flush, save, failed, saved, letGo }
}
