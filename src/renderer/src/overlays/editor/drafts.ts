/**
 * The editor's documents, each with its own undo history.
 *
 * A prop, a message theme or a slide theme is edited beside the others of its
 * kind: the rail lists them all and a click moves to another without closing.
 * So the editor holds a draft per document it has opened, by key, and one of
 * them is in view. An edit, an undo and a redo reach only that one; Save
 * writes every draft with unsaved changes, and Discard drops them all.
 *
 * An item has one document, so it is the same thing with one key. It is saved
 * by itself as it is edited (useAutosave.ts), so what Discard goes back to is
 * kept apart from what was last saved.
 *
 * Dirtiness is reference equality against what was last saved: undoing all
 * the way back to the saved state clears it, because the objects on the stack
 * are the very same objects.
 *
 * Pure, so the rules are tested without React (tests/unit/editor-drafts.test.ts).
 */
import type { Id, ServiceItem, Slide, SlideCanvas } from '@shared/types'
import { resizeSlide, sameSize, sizeOf, withSize } from '@shared/sizes'

/** Everything the editor may change before Save. */
export interface EditorDoc {
  slides: Slide[]
  /** A presentation's size, every slide's; absent is the usual, and a theme's or a prop's is its one slide's. */
  size?: SlideCanvas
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

/** What the document's slides measure. */
export const docSize = (doc: EditorDoc): SlideCanvas => doc.size ?? sizeOf(doc.slides[0])

/** The document in another size, its design with it. An item keeps its size; a theme or a prop has it on its slide. */
export const docInSize = (doc: EditorDoc, size: SlideCanvas, ofItem: boolean): EditorDoc => {
  if (sameSize(docSize(doc), size)) return doc
  const resized = { ...doc, slides: doc.slides.map((sl) => resizeSlide(sl, size)) }
  return ofItem ? withSize(resized, size) : resized
}

/** One document's undo stack. */
export interface History {
  past: EditorDoc[]
  present: EditorDoc
  future: EditorDoc[]
  /** The document as it was last saved, or as it was opened. */
  saved: EditorDoc
  /** What Discard changes goes back to: the document as it was opened, or as the operator last pressed Save on it. */
  base: EditorDoc
}

/** Every document opened since the editor opened, and which one is in view. */
export interface Drafts {
  key: string
  entries: Record<string, History>
}

export const freshHistory = (doc: EditorDoc): History => ({ past: [], present: doc, future: [], saved: doc, base: doc })

export const isDirty = (h: History): boolean => h.present !== h.saved

/** Whether there is anything for Discard changes to take back, saved by itself since or not. */
export const isChanged = (h: History): boolean => h.present !== h.base

/**
 * Whether two documents hold the same. Field by field: the library writes a
 * slide's fields in an order of its own, so a document read back from disk
 * differs as text from the very one that was saved. A field left undefined is
 * one the file does not have.
 */
export const sameDoc = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const has = (o: Record<string, unknown>): string[] => Object.keys(o).filter((k) => o[k] !== undefined)
  const keys = has(x)
  return keys.length === has(y).length && keys.every((k) => sameDoc(x[k], y[k]))
}

/** A change. `merge` folds it into the step before, so one undo rewinds the burst. */
export const committed = (h: History, value: EditorDoc, merge: boolean): History =>
  value === h.present
    ? h
    : {
        past: merge ? h.past : [...h.past, h.present].slice(-HISTORY_LIMIT),
        present: value,
        future: [],
        saved: h.saved,
        base: h.base
      }

export const undone = (h: History): History => {
  const prev = h.past[h.past.length - 1]
  if (!prev) return h
  return {
    past: h.past.slice(0, -1),
    present: prev,
    future: [h.present, ...h.future].slice(0, HISTORY_LIMIT),
    saved: h.saved,
    base: h.base
  }
}

export const redone = (h: History): History => {
  const next = h.future[0]
  if (!next) return h
  return {
    past: [...h.past, h.present].slice(-HISTORY_LIMIT),
    present: next,
    future: h.future.slice(1),
    saved: h.saved,
    base: h.base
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

/** The documents with unsaved changes as they stand, by key: what a save writes. */
export const unsavedDocs = (d: Drafts): Record<string, EditorDoc> =>
  Object.fromEntries(dirtyKeys(d).map((key) => [key, d.entries[key]!.present]))

/**
 * Records what was written, by key. Each saved document is the very object
 * that went to the library, so an edit made while the save was under way
 * still counts as unsaved. Written `byItself`, it leaves what Discard changes
 * goes back to where the operator put it.
 */
export const markedSaved = (d: Drafts, docs: Record<string, EditorDoc>, byItself = false): Drafts => {
  let entries = d.entries
  for (const [key, doc] of Object.entries(docs)) {
    const h = entries[key]
    if (!h) continue
    const base = byItself ? h.base : doc
    if (h.saved === doc && h.base === base) continue
    entries = { ...entries, [key]: { ...h, saved: doc, base } }
  }
  return entries === d.entries ? d : { key: d.key, entries }
}

/**
 * The document in view back as it was opened or last saved by the operator,
 * as one more step: Undo brings the changes back.
 */
export const reverted = (d: Drafts): Drafts => withCurrent(d, (h) => committed(h, h.base, false))

/**
 * What to write of an item's document: only what changed here since it was
 * last saved. A song renamed or given an order elsewhere meanwhile keeps that.
 */
export const itemChanges = (
  was: EditorDoc,
  now: EditorDoc
): Partial<Pick<ServiceItem, 'slides' | 'size' | 'name' | 'artist' | 'copyright' | 'ccli'>> => ({
  ...(now.slides !== was.slides ? { slides: now.slides } : {}),
  ...(sameSize(docSize(now), docSize(was)) ? {} : { size: now.size }),
  // A name cleared out is no name to save.
  ...(now.name !== was.name && now.name.trim() ? { name: now.name.trim() } : {}),
  ...(now.artist !== was.artist ? { artist: now.artist } : {}),
  ...(now.copyright !== was.copyright ? { copyright: now.copyright } : {}),
  ...(now.ccli !== was.ccli ? { ccli: now.ccli } : {})
})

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
  const base = map(h.base)
  // A draft whose only change was its name has none left: the library has that name now.
  const same =
    present.slides === saved.slides &&
    present.size === saved.size &&
    present.artist === saved.artist &&
    present.copyright === saved.copyright &&
    present.ccli === saved.ccli &&
    present.messageTextLayerId === saved.messageTextLayerId
  return {
    key: d.key,
    entries: {
      ...d.entries,
      [key]: { past: h.past.map(map), present, future: h.future.map(map), saved: same ? present : saved, base: same ? present : base }
    }
  }
}
