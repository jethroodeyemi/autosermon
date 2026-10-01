/**
 * The editor's drafts and layer stacking: the pure parts.
 *
 * The props, message theme and slide theme editors list every entry of their
 * kind and move between them without closing. Each entry opened keeps its own
 * draft and undo history: an edit, an undo or a redo reaches only the one in
 * view, switching never loses an edit, Save marks exactly what it wrote, and
 * Discard drops them all. These pin those rules, and the order Ctrl+] and
 * Ctrl+[ leave the selected layers in.
 */
import { describe, expect, it } from 'vitest'
import {
  HISTORY_LIMIT,
  committed,
  currentHistory,
  dirtyKeys,
  discarded,
  draftOf,
  dropped,
  isDirty,
  markedSaved,
  openDrafts,
  redone,
  renamed,
  switchedTo,
  undone,
  withCurrent,
  type Drafts,
  type EditorDoc
} from '../../src/renderer/src/overlays/editor/drafts'
import { restacked } from '../../src/renderer/src/overlays/editor/layer-order'

const docNamed = (name: string): EditorDoc => ({ slides: [], name, artist: '', copyright: '', ccli: '' })

/** An edit to the entry in view: its name changed. */
const rename = (d: Drafts, name: string, merge = false): Drafts =>
  withCurrent(d, (h) => committed(h, { ...h.present, name }, merge))

const nameOf = (d: Drafts, key: string): string | undefined => draftOf(d, key)?.name

describe('one document', () => {
  it('undoes and redoes, and is clean again back at the saved state', () => {
    let d = openDrafts('a', docNamed('A'))
    d = rename(d, 'A1')
    d = rename(d, 'A2')
    expect(dirtyKeys(d)).toEqual(['a'])
    d = withCurrent(d, undone)
    expect(nameOf(d, 'a')).toBe('A1')
    d = withCurrent(d, undone)
    expect(nameOf(d, 'a')).toBe('A')
    expect(isDirty(currentHistory(d)), 'back at the saved document is not an unsaved change').toBe(false)
    d = withCurrent(d, redone)
    expect(nameOf(d, 'a')).toBe('A1')
    // A new edit clears what could be redone.
    d = rename(d, 'B')
    expect(currentHistory(d).future).toEqual([])
  })

  it('merges a burst into one undo step', () => {
    let d = openDrafts('a', docNamed('A'))
    d = rename(d, 'A1')
    d = rename(d, 'A12', true)
    d = rename(d, 'A123', true)
    d = withCurrent(d, undone)
    expect(nameOf(d, 'a')).toBe('A')
  })

  it('keeps the last steps only', () => {
    let d = openDrafts('a', docNamed('0'))
    for (let i = 1; i <= HISTORY_LIMIT + 10; i++) d = rename(d, String(i))
    expect(currentHistory(d).past).toHaveLength(HISTORY_LIMIT)
  })

  it('an edit that changes nothing is not a step', () => {
    const d = openDrafts('a', docNamed('A'))
    expect(withCurrent(d, (h) => committed(h, h.present, false))).toBe(d)
  })
})

describe('several documents', () => {
  it('switching keeps each draft, and a document opened before comes back as it was left', () => {
    let d = openDrafts('a', docNamed('A'))
    d = rename(d, 'A edited')
    let seeded = 0
    d = switchedTo(d, 'b', () => {
      seeded++
      return docNamed('B')
    })
    expect(d.key).toBe('b')
    expect(nameOf(d, 'b')).toBe('B')
    d = rename(d, 'B edited')
    d = switchedTo(d, 'a', () => docNamed('A from the library'))
    expect(nameOf(d, 'a'), 'switching back lost the edit').toBe('A edited')
    d = switchedTo(d, 'b', () => {
      seeded++
      return docNamed('B again')
    })
    expect(nameOf(d, 'b')).toBe('B edited')
    expect(seeded, 'a draft is made from the library once').toBe(1)
    expect(dirtyKeys(d)).toEqual(['a', 'b'])
  })

  it('switching to the one in view changes nothing', () => {
    const d = openDrafts('a', docNamed('A'))
    expect(switchedTo(d, 'a', () => docNamed('other'))).toBe(d)
  })

  it('undo after a switch reaches only the document in view', () => {
    let d = openDrafts('a', docNamed('A'))
    d = rename(d, 'A edited')
    d = switchedTo(d, 'b', () => docNamed('B'))
    // B has no history of its own: undo there does nothing at all.
    expect(withCurrent(d, undone)).toBe(d)
    d = rename(d, 'B edited')
    d = withCurrent(d, undone)
    expect(nameOf(d, 'b')).toBe('B')
    expect(nameOf(d, 'a'), "B's undo touched A").toBe('A edited')
    d = withCurrent(d, redone)
    expect(nameOf(d, 'b')).toBe('B edited')
    expect(nameOf(d, 'a')).toBe('A edited')
  })

  it('an opened document with no edits is not unsaved', () => {
    let d = openDrafts('a', docNamed('A'))
    d = switchedTo(d, 'b', () => docNamed('B'))
    expect(dirtyKeys(d)).toEqual([])
    expect(draftOf(d, 'c'), 'never opened').toBeNull()
  })

  it('Save marks what it wrote, and an edit made while it wrote stays unsaved', () => {
    let d = openDrafts('a', docNamed('A'))
    d = rename(d, 'A1')
    d = switchedTo(d, 'b', () => docNamed('B'))
    d = rename(d, 'B1')
    const writtenA = draftOf(d, 'a')!
    const writtenB = draftOf(d, 'b')!
    // Typed into B after its draft went to the library.
    d = rename(d, 'B2')
    d = markedSaved(d, { a: writtenA, b: writtenB })
    expect(dirtyKeys(d)).toEqual(['b'])
    d = withCurrent(d, undone)
    expect(nameOf(d, 'b')).toBe('B1')
    expect(dirtyKeys(d), 'undone to what was saved').toEqual([])
    // The history survives a save: B can go on back to before it.
    d = withCurrent(d, undone)
    expect(nameOf(d, 'b')).toBe('B')
    expect(dirtyKeys(d)).toEqual(['b'])
  })

  it('marking saved what is already saved changes nothing', () => {
    const d = openDrafts('a', docNamed('A'))
    expect(markedSaved(d, { a: draftOf(d, 'a')! })).toBe(d)
    expect(markedSaved(d, { gone: docNamed('X') })).toBe(d)
  })

  it('a deleted document’s draft goes, and never the one in view', () => {
    let d = openDrafts('a', docNamed('A'))
    d = rename(d, 'A1')
    d = switchedTo(d, 'b', () => docNamed('B'))
    expect(dropped(d, 'b'), 'the one in view').toBe(d)
    d = dropped(d, 'a')
    expect(draftOf(d, 'a')).toBeNull()
    expect(dirtyKeys(d)).toEqual([])
    expect(dropped(d, 'never opened')).toBe(d)
  })

  it('a rename from the menu reaches every step of the draft, and leaves other changes as they were', () => {
    let d = openDrafts('a', docNamed('A'))
    d = withCurrent(d, (h) => committed(h, { ...h.present, artist: 'changed' }, false))
    d = renamed(d, 'a', 'Renamed')
    expect(nameOf(d, 'a')).toBe('Renamed')
    expect(dirtyKeys(d), 'the other change is still unsaved').toEqual(['a'])
    d = withCurrent(d, undone)
    expect(nameOf(d, 'a'), 'undo brought the old name back').toBe('Renamed')
    expect(dirtyKeys(d), 'undone to the saved state, under its new name').toEqual([])
  })

  it('a draft whose only change was its name is clean once the library has that name', () => {
    let d = openDrafts('a', docNamed('A'))
    d = rename(d, 'Typed')
    expect(dirtyKeys(d)).toEqual(['a'])
    d = renamed(d, 'a', 'Renamed')
    expect(nameOf(d, 'a')).toBe('Renamed')
    expect(dirtyKeys(d)).toEqual([])
    expect(renamed(d, 'not opened', 'X')).toBe(d)
  })

  it('Discard drops every draft and starts the one in view again', () => {
    let d = openDrafts('a', docNamed('A'))
    d = rename(d, 'A1')
    d = switchedTo(d, 'b', () => docNamed('B'))
    d = rename(d, 'B1')
    d = discarded(d, docNamed('B from the library'))
    expect(d.key).toBe('b')
    expect(nameOf(d, 'b')).toBe('B from the library')
    expect(draftOf(d, 'a'), 'A kept its draft').toBeNull()
    expect(dirtyKeys(d)).toEqual([])
    expect(currentHistory(d).past).toEqual([])
  })
})

describe('restacked', () => {
  const ids = (list: Array<{ id: string }>): string => list.map((l) => l.id).join('')
  const L = (s: string): Array<{ id: string }> => s.split('').map((id) => ({ id }))

  it('steps one layer forward and backward, back to front', () => {
    expect(ids(restacked(L('abcd'), ['b'], 'forward'))).toBe('acbd')
    expect(ids(restacked(L('abcd'), ['c'], 'backward'))).toBe('acbd')
  })

  it('sends to the front and to the back', () => {
    expect(ids(restacked(L('abcd'), ['b'], 'front'))).toBe('acdb')
    expect(ids(restacked(L('abcd'), ['c'], 'back'))).toBe('cabd')
  })

  it('moves a selection together and keeps its order', () => {
    expect(ids(restacked(L('abcde'), ['a', 'b'], 'forward'))).toBe('cabde')
    expect(ids(restacked(L('abcde'), ['a', 'c'], 'forward'))).toBe('badce')
    expect(ids(restacked(L('abcde'), ['d', 'e'], 'backward'))).toBe('abdec')
    expect(ids(restacked(L('abcde'), ['b', 'd'], 'front'))).toBe('acebd')
    expect(ids(restacked(L('abcde'), ['b', 'd'], 'back'))).toBe('bdace')
  })

  it('a layer that meets another selected one stops behind it', () => {
    expect(ids(restacked(L('abc'), ['b', 'c'], 'forward'))).toBe('abc')
    expect(ids(restacked(L('abcd'), ['b', 'd'], 'forward'))).toBe('acbd')
  })

  it('hands back the same list when nothing moves', () => {
    const list = L('abc')
    expect(restacked(list, ['c'], 'forward')).toBe(list)
    expect(restacked(list, ['c'], 'front')).toBe(list)
    expect(restacked(list, ['a'], 'backward')).toBe(list)
    expect(restacked(list, ['a'], 'back')).toBe(list)
    expect(restacked(list, [], 'front')).toBe(list)
  })
})
