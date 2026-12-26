/**
 * Verses a translation prints as one text ("49:8-9" of the Japanese, a USFM
 * bridge): found by any of their numbers, and gone on from after the last.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => '' }, dialog: {}, shell: {}, safeStorage: {} }))
import { bookByIndex } from '../../src/main/services/bible/books'
import { BibleStore } from '../../src/main/services/bible/store'
import type { ServiceContext } from '../../src/main/context'
import type { VerseRef } from '../../src/shared/types'

const dir = mkdtempSync(join(tmpdir(), 'joined-'))
let store: BibleStore

const ref = (verse: number, endVerse?: number): VerseRef => ({ book: 'Psalms', bookIndex: 19, chapter: 49, verse, ...(endVerse ? { endVerse } : {}) }) as VerseRef
const at = (verse: number, endVerse?: number): string[] => store.verses('JOIN', ref(verse, endVerse)).map((v) => `${v.ref} ${v.text}`)

beforeAll(async () => {
  mkdirSync(join(dir, 'bibles'))
  const file = join(dir, 'JOIN.usfm')
  writeFileSync(file, '\\id PSA\n\\c 49\n\\v 7 Seven.\n\\v 8-9 Eight and nine.\n\\v 10 Ten.\n')
  store = new BibleStore({
    paths: { bibles: join(dir, 'bibles'), userData: dir, resources: dir },
    settings: () => ({ bible: { defaultTranslation: 'JOIN' }, transcription: { language: 'en' } }),
    patchSettings: async () => undefined,
    emit: () => undefined,
    toast: (level: string, message: string) => { if (level === 'error') throw new Error(message) },
    services: {}
  } as unknown as ServiceContext)
  await store.importPaths([file])
  await store.load('JOIN')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('verses printed as one text', () => {
  it('are the Psalms', () => expect(bookByIndex(19)?.name).toBe('Psalms'))

  it('are found by any of their numbers, under the one asked for', () => {
    expect(at(8)).toEqual(['Psalms 49:8 Eight and nine.'])
    expect(at(9)).toEqual(['Psalms 49:9 Eight and nine.'])
  })

  it('are in a range once', () => {
    expect(at(7, 10)).toEqual(['Psalms 49:7 Seven.', 'Psalms 49:8 Eight and nine.', 'Psalms 49:10 Ten.'])
    expect(at(9, 10)).toEqual(['Psalms 49:9 Eight and nine.', 'Psalms 49:10 Ten.'])
  })

  it('are followed by the verse after the last', () => {
    const after = (verse: number): string | undefined => store.verseAfter('JOIN', { bookIndex: 19, chapter: 49, verse })?.ref
    expect([after(7), after(8), after(9)]).toEqual(['Psalms 49:8', 'Psalms 49:10', 'Psalms 49:10'])
  })
})
