/**
 * Undo/redo for the slide editor.
 *
 * The editor works on a detached copy of the document (the slides plus the
 * service-item fields the Slide inspector edits) and only writes back through
 * the store on Save. Every mutation funnels through `commit`, which pushes the
 * previous state onto the undo stack — except when the caller passes a
 * `coalesce` key and the previous commit shared that key less than 500ms ago,
 * which is what keeps typing a sentence from producing forty undo steps.
 *
 * Dirtiness is reference equality against the last saved document: undoing all
 * the way back to the saved state clears the "Unsaved changes" pill, because
 * the objects on the stack are the very same objects.
 */
import { useCallback, useRef, useState } from 'react'
import type { Slide } from '@shared/types'

/** Everything the editor may change before Save. */
export interface EditorDoc {
  slides: Slide[]
  /** Item name, or the theme name when a theme is being edited. */
  name: string
  artist: string
  copyright: string
  ccli: string
  /** A message theme: the text box its messages' words go in. */
  messageTextLayerId?: string | null
}

export const HISTORY_LIMIT = 50
export const COALESCE_MS = 500

interface HistoryState {
  past: EditorDoc[]
  present: EditorDoc
  future: EditorDoc[]
  saved: EditorDoc
}

export interface EditorHistory {
  doc: EditorDoc
  dirty: boolean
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
  /** Replace the document wholesale and drop the stack (used when opening). */
  reset: (doc: EditorDoc) => void
  /** Mark the current document as persisted. */
  markSaved: () => void
}

export function useEditorHistory(initial: EditorDoc): EditorHistory {
  const [state, setState] = useState<HistoryState>(() => ({
    past: [],
    present: initial,
    future: [],
    saved: initial
  }))
  const coalesceRef = useRef<{ key: string; at: number } | null>(null)

  const commit = useCallback((next: EditorDoc | ((cur: EditorDoc) => EditorDoc), coalesce?: string) => {
    const now = Date.now()
    const prev = coalesceRef.current
    const merge =
      !!coalesce && !!prev && prev.key === coalesce && now - prev.at < COALESCE_MS
    coalesceRef.current = coalesce ? { key: coalesce, at: now } : null

    setState((s) => {
      const value = typeof next === 'function' ? (next as (cur: EditorDoc) => EditorDoc)(s.present) : next
      if (value === s.present) return s
      // Merging keeps the undo stack untouched, so one Ctrl+Z rewinds the burst.
      const past = merge ? s.past : [...s.past, s.present].slice(-HISTORY_LIMIT)
      return { past, present: value, future: [], saved: s.saved }
    })
  }, [])

  const undo = useCallback(() => {
    coalesceRef.current = null
    setState((s) => {
      const prev = s.past[s.past.length - 1]
      if (!prev) return s
      return {
        past: s.past.slice(0, -1),
        present: prev,
        future: [s.present, ...s.future].slice(0, HISTORY_LIMIT),
        saved: s.saved
      }
    })
  }, [])

  const redo = useCallback(() => {
    coalesceRef.current = null
    setState((s) => {
      const next = s.future[0]
      if (!next) return s
      return {
        past: [...s.past, s.present].slice(-HISTORY_LIMIT),
        present: next,
        future: s.future.slice(1),
        saved: s.saved
      }
    })
  }, [])

  const reset = useCallback((doc: EditorDoc) => {
    coalesceRef.current = null
    setState({ past: [], present: doc, future: [], saved: doc })
  }, [])

  const markSaved = useCallback(() => {
    coalesceRef.current = null
    setState((s) => ({ ...s, saved: s.present }))
  }, [])

  return {
    doc: state.present,
    dirty: state.present !== state.saved,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    depth: { past: state.past.length, future: state.future.length },
    commit,
    undo,
    redo,
    reset,
    markSaved
  }
}
