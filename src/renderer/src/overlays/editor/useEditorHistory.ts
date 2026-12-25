/**
 * Undo/redo for the slide editor.
 *
 * The editor works on a detached copy of the document (the slides plus the
 * service-item fields the Slide inspector edits) and writes it back through
 * the store as it saves. Every mutation funnels through `commit`, which pushes the
 * previous state onto the undo stack — except when the caller passes a
 * `coalesce` key and the previous commit shared that key less than 500ms ago,
 * which is what keeps typing a sentence from producing forty undo steps.
 *
 * A prop, a message theme or a slide theme is edited beside the others of its
 * kind, so the hook holds a draft per document by key (see ./drafts.ts): `doc`,
 * `commit`, `undo` and `redo` act on the one in view, `open` brings another
 * into view, and `anyDirty` and `dirtyKeys` cover them all. An item is one key.
 *
 * Dirtiness is reference equality against the last saved document: undoing all
 * the way back to the saved state clears the "Unsaved changes" pill, because
 * the objects on the stack are the very same objects.
 *
 * A save reads the drafts as of the last change made (`unsaved`), not as last
 * drawn: one that starts as another finishes would otherwise write the copy
 * the window had on screen a moment before.
 */
import { useCallback, useRef, useState } from 'react'
import {
  committed,
  currentHistory,
  dirtyKeys as dirtyKeysOf,
  discarded,
  draftOf,
  dropped,
  freshHistory,
  isChanged,
  isDirty,
  markedSaved,
  openDrafts,
  redone,
  renamed,
  reverted,
  switchedTo,
  undone,
  unsavedDocs,
  withCurrent,
  type Drafts,
  type EditorDoc
} from './drafts'

export type { EditorDoc } from './drafts'
export { HISTORY_LIMIT } from './drafts'

export const COALESCE_MS = 500

export interface EditorHistory {
  /** The document in view. */
  doc: EditorDoc
  /** Its key: the item, prop or theme it is a draft of. */
  key: string
  /** The document in view has unsaved changes, as last drawn. */
  dirty: boolean
  /**
   * The same at this moment. What the library sends is drawn ahead of an edit
   * made as it arrives, with `dirty` still false: starting again from the
   * library's copy on the strength of that dropped the edit.
   */
  dirtyNow: () => boolean
  /** It has changes since it was opened or the operator last pressed Save, saved by themselves or not. */
  changed: boolean
  /** Any document opened has unsaved changes. */
  anyDirty: boolean
  /** The documents with unsaved changes, in the order they were opened. */
  dirtyKeys: string[]
  canUndo: boolean
  canRedo: boolean
  depth: { past: number; future: number }
  /**
   * Apply a change. `coalesce` groups rapid edits that share the key (e.g.
   * `text:<layerId>`) into a single undo entry.
   */
  commit: (next: EditorDoc | ((cur: EditorDoc) => EditorDoc), coalesce?: string) => void
  undo: () => void
  redo: () => void
  /** Replace the document in view wholesale and drop its stack. */
  reset: (doc: EditorDoc) => void
  /** The documents with unsaved changes as they are at this moment, by key, and what each was last saved as. */
  unsaved: () => Record<string, EditorDoc>
  savedAs: (key: string) => EditorDoc | null
  /**
   * Mark documents as persisted, each key as the document that was written
   * for it. `byItself`, for a save nobody pressed: Discard changes still goes
   * back to where it did.
   */
  markSaved: (docs: Record<string, EditorDoc>, byItself?: boolean) => void
  /** The document in view back as it was opened or last saved by the operator, as a step Undo takes back. */
  revert: () => void
  /** Bring another document into view; `seed` makes its draft if it has none yet. */
  open: (key: string, seed: () => EditorDoc) => void
  /** A document's latest draft, or null when it has not been opened. */
  draft: (key: string) => EditorDoc | null
  /** Drop every draft, and start the document in view again from `doc`. */
  discardAll: (doc: EditorDoc) => void
  /** Forget one document's draft, as when it is deleted; never the one in view. */
  drop: (key: string) => void
  /** A document renamed in the library: its draft takes the name in every step. */
  rename: (key: string, name: string) => void
}

export function useEditorHistory(initial: EditorDoc, initialKey = 'doc'): EditorHistory {
  const [state, setState] = useState<Drafts>(() => openDrafts(initialKey, initial))
  const latest = useRef(state)
  const change = useCallback((fn: (d: Drafts) => Drafts): void => {
    const next = fn(latest.current)
    if (next === latest.current) return
    latest.current = next
    setState(next)
  }, [])
  const coalesceRef = useRef<{ key: string; at: number } | null>(null)

  const commit = useCallback((next: EditorDoc | ((cur: EditorDoc) => EditorDoc), coalesce?: string) => {
    const now = Date.now()
    const prev = coalesceRef.current
    const merge = !!coalesce && !!prev && prev.key === coalesce && now - prev.at < COALESCE_MS
    coalesceRef.current = coalesce ? { key: coalesce, at: now } : null

    change((d) =>
      withCurrent(d, (h) => {
        const value = typeof next === 'function' ? (next as (cur: EditorDoc) => EditorDoc)(h.present) : next
        // Merging keeps the undo stack untouched, so one Ctrl+Z rewinds the burst.
        return committed(h, value, merge)
      })
    )
  }, [change])

  const undo = useCallback(() => {
    coalesceRef.current = null
    change((d) => withCurrent(d, undone))
  }, [change])

  const redo = useCallback(() => {
    coalesceRef.current = null
    change((d) => withCurrent(d, redone))
  }, [change])

  const reset = useCallback((doc: EditorDoc) => {
    coalesceRef.current = null
    change((d) => withCurrent(d, () => freshHistory(doc)))
  }, [change])

  const unsaved = useCallback(() => unsavedDocs(latest.current), [])

  const dirtyNow = useCallback(() => isDirty(currentHistory(latest.current)), [])

  const savedAs = useCallback((key: string) => latest.current.entries[key]?.saved ?? null, [])

  const markSaved = useCallback((docs: Record<string, EditorDoc>, byItself = false) => {
    // A save nobody pressed never breaks the typing it came in the middle of into two steps.
    if (!byItself) coalesceRef.current = null
    change((d) => markedSaved(d, docs, byItself))
  }, [change])

  const revert = useCallback(() => {
    coalesceRef.current = null
    change(reverted)
  }, [change])

  const open = useCallback((key: string, seed: () => EditorDoc) => {
    // A burst of typing never runs on into the next document.
    coalesceRef.current = null
    change((d) => switchedTo(d, key, seed))
  }, [change])

  const discardAll = useCallback((doc: EditorDoc) => {
    coalesceRef.current = null
    change((d) => discarded(d, doc))
  }, [change])

  const drop = useCallback((key: string) => change((d) => dropped(d, key)), [change])

  const rename = useCallback((key: string, name: string) => change((d) => renamed(d, key, name)), [change])

  const draft = useCallback((key: string) => draftOf(state, key), [state])

  const current = currentHistory(state)
  const dirtyKeys = dirtyKeysOf(state)
  return {
    doc: current.present,
    key: state.key,
    dirty: isDirty(current),
    dirtyNow,
    changed: isChanged(current),
    anyDirty: dirtyKeys.length > 0,
    dirtyKeys,
    canUndo: current.past.length > 0,
    canRedo: current.future.length > 0,
    depth: { past: current.past.length, future: current.future.length },
    commit,
    undo,
    redo,
    reset,
    unsaved,
    savedAs,
    markSaved,
    revert,
    open,
    draft,
    discardAll,
    drop,
    rename
  }
}
