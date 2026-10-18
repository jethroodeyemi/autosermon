/**
 * The Chat tab's search history and the transcript as a service runs long.
 *
 *  - the history keeps the newest hundred searches, from a card or the
 *    palette as from the tab itself;
 *  - with Update history off it keeps only the last, a search typed in too;
 *  - a line refined in place is the one replaced, every other kept as it was.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TranscriptLine, Verse } from '../../src/shared/types'
import { useStore } from '../../src/renderer/src/store'

const verse = (n: number): Verse => ({
  ref: `Book 1:${n}`,
  bookIndex: 1,
  book: 'Book',
  chapter: 1,
  verse: n,
  text: `made-up words ${n}`,
  translation: 'KJV'
})

beforeEach(() => {
  ;(globalThis as unknown as { window: unknown }).window = { autosermon: { 'bible:search': async () => [] } }
  useStore.setState({ chatEntries: [], updateHistory: true, transcript: [], settings: null })
})

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('the search history', () => {
  it('keeps the newest hundred', () => {
    for (let n = 1; n <= 130; n++) useStore.getState().addToHistory(`Book 1:${n}`, [verse(n)])
    const entries = useStore.getState().chatEntries
    expect(entries).toHaveLength(100)
    expect(entries[0]!.query).toBe('Book 1:31')
    expect(entries.at(-1)!.query).toBe('Book 1:130')
    // A mirrored verse is told from a search by having no loading key.
    expect(entries.every((e) => !('loading' in e))).toBe(true)
  })

  it('keeps only the last with Update history off, a search typed in included', async () => {
    useStore.getState().addToHistory('Book 1:1', [verse(1)])
    useStore.setState({ updateHistory: false })
    useStore.getState().addToHistory('Book 1:2', [verse(2)])
    expect(useStore.getState().chatEntries.map((e) => e.query)).toEqual(['Book 1:2'])
    await useStore.getState().runSearch('made-up words')
    const entries = useStore.getState().chatEntries
    expect(entries.map((e) => e.query)).toEqual(['made-up words'])
    expect(entries[0]).toMatchObject({ loading: false })
  })
})

describe('a transcript line refined', () => {
  it('replaces that line and keeps every other as it was', () => {
    const lines = Array.from({ length: 5 }, (_, i) => ({ id: `l${i}`, t: i, text: `line ${i}`, final: true }) as TranscriptLine)
    useStore.setState({ transcript: lines })
    useStore.getState().handleEvent({ type: 'transcription:line', line: { ...lines[4]!, text: 'line 4, refined' } })
    useStore.getState().handleEvent({ type: 'transcription:line', line: { ...lines[1]!, text: 'line 1, refined' } })
    const now = useStore.getState().transcript
    expect(now.map((l) => l.text)).toEqual(['line 0', 'line 1, refined', 'line 2', 'line 3', 'line 4, refined'])
    expect(now[0]).toBe(lines[0])
    expect(now[3]).toBe(lines[3])
  })

  it('adds a line not heard before at the end', () => {
    const first = { id: 'l0', t: 0, text: 'line 0', final: true } as TranscriptLine
    useStore.setState({ transcript: [first] })
    useStore.getState().handleEvent({ type: 'transcription:line', line: { id: 'l1', t: 1, text: 'line 1', final: false } as TranscriptLine })
    expect(useStore.getState().transcript.map((l) => l.id)).toEqual(['l0', 'l1'])
  })
})
