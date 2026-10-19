/**
 * The editor's documents, each with its own undo history.
 *
 * A prop, a message theme or a slide theme is edited beside the others of its
 * kind: the rail lists them all and a click moves to another without closing.
 * So the editor holds a draft per document it has opened, by key, and one of
 * them is in view. An edit, an undo and a redo reach only that one; Save
 * writes every draft with unsaved changes, and Discard drops them all.
 *
 * An item has one document, so it is the same thing with one key.
 *
 * Dirtiness is reference equality against what was last saved: undoing all
 * the way back to the saved state clears it, because the objects on the stack
 * are the very same objects.
 *
 * Pure, so the rules are tested without React (tests/unit/editor-drafts.test.ts).
 */
import type { Id, Slide } from '@shared/types'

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
  /** The reflow editor: the song's order, kept up as its slides are split and joined (overlays/reflow/reflow.ts). */
  arrangement?: Id[] | null
}

export const HISTORY_LIMIT = 50

/** One document's undo stack. */
export interface History {
  past: EditorDoc[]
  present: EditorDoc
  future: EditorDoc[]
  /** The document as it was last saved, or as it was opened. */
  saved: EditorDoc
}

/** Every document opened since the editor opened, and which one is in view. */
export interface Drafts {
  key: string
  entries: Record<string, History>
}

export const freshHistory = (doc: EditorDoc): History => ({ past: [], present: doc, future: [], saved: doc })

export const isDirty = (h: History): boolean => h.present !== h.saved

/** A change. `merge` folds it into the step before, so one undo rewinds the burst. */
export const committed = (h: History, value: EditorDoc, merge: boolean): History =>
  value === h.present
    ? h
    : {
        past: merge ? h.past : [...h.past, h.present].slice(-HISTORY_LIMIT),
        present: value,
        future: [],
        saved: h.saved
      }

export const undone = (h: History): History => {
  const prev = h.past[h.past.length - 1]
  if (!prev) return h
  return {
    past: h.past.slice(0, -1),
    present: prev,
    future: [h.present, ...h.future].slice(0, HISTORY_LIMIT),
    saved: h.saved
  }
}

export const redone = (h: History): History => {
  const next = h.future[0]
  if (!next) return h
  return {
    past: [...h.past, h.present].slice(-HISTORY_LIMIT),
    present: next,
    future: h.future.slice(1),
    saved: h.saved
  }
}

export const openDrafts = (key: string, doc: EditorDoc): Drafts => ({ key, entries: { [key]: freshHistory(doc) } })

export const currentHistory = (d: Drafts): History => d.entries[d.key]

/**
 * Brings a document into view. One opened before comes back as it was left,
 * edits and history and all; one not yet opened starts from `seed`, which is
 * only called then, so it reads the library as it is now.
 */
export const switchedTo = (d: Drafts, key: string, seed: () => EditorDoc): Drafts => {
  if (key === d.key) return d
  return { key, entries: d.entries[key] ? d.entries : { ...d.entries, [key]: freshHistory(seed()) } }
}

/** Changes the history of the document in view, and only that one. */
export const withCurrent = (d: Drafts, fn: (h: History) => History): Drafts => {
  const h = d.entries[d.key]
  const next = fn(h)
  return next === h ? d : { key: d.key, entries: { ...d.entries, [d.key]: next } }
}

/** Keys of the documents with unsaved changes, in the order they were opened. */
export const dirtyKeys = (d: Drafts): string[] => Object.keys(d.entries).filter((k) => isDirty(d.entries[k]))

/** A document's latest draft, or null when it has not been opened. */
export const draftOf = (d: Drafts, key: string): EditorDoc | null => d.entries[key]?.present ?? null

/**
 * Records what was written, by key. Each saved document is the very object
 * that went to the library, so an edit made while the save was under way
 * still counts as unsaved.
 */
export const markedSaved = (d: Drafts, docs: Record<string, EditorDoc>): Drafts => {
  let entries = d.entries
  for (const [key, doc] of Object.entries(docs)) {
    const h = entries[key]
    if (!h || h.saved === doc) continue
    entries = { ...entries, [key]: { ...h, saved: doc } }
  }
  return entries === d.entries ? d : { key: d.key, entries }
}

/** Drops every draft, and starts the document in view again from `doc`. */
export const discarded = (d: Drafts, doc: EditorDoc): Drafts => openDrafts(d.key, doc)

/**
 * Forgets one document's draft, as when it is deleted. The one in view is
 * never dropped: the editor moves to another first.
 */
export const dropped = (d: Drafts, key: string): Drafts => {
  if (key === d.key || !d.entries[key]) return d
  const entries = { ...d.entries }
  delete entries[key]
  return { key: d.key, entries }
}

/**
 * A document renamed in the library, outside its draft: every step of the
 * draft takes the name, so neither an undo nor a later Save brings the old
 * one back. Its other changes stay as they were, saved or not.
 */
export const renamed = (d: Drafts, key: string, name: string): Drafts => {
  const h = d.entries[key]
  if (!h) return d
  const seen = new Map<EditorDoc, EditorDoc>()
  const map = (doc: EditorDoc): EditorDoc => {
    let out = seen.get(doc)
    if (!out) {
      out = doc.name === name ? doc : { ...doc, name }
      seen.set(doc, out)
    }
    return out
  }
  const present = map(h.present)
  const saved = map(h.saved)
  // A draft whose only change was its name has none left: the library has that name now.
  const same =
    present.slides === saved.slides &&
    present.artist === saved.artist &&
    present.copyright === saved.copyright &&
    present.ccli === saved.ccli &&
    present.messageTextLayerId === saved.messageTextLayerId
  return {
    key: d.key,
    entries: {
      ...d.entries,
      [key]: { past: h.past.map(map), present, future: h.future.map(map), saved: same ? present : saved }
    }
  }
}
