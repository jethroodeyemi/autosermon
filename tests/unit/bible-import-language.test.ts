/**
 * A Bible file that does not name its language is listed in the one its words
 * are in; and one imported before 1.0.19, which listed it as English, is read
 * once more. Its language is what names its books, and what the sermon's
 * language goes by to find a default.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => '' }, dialog: {}, shell: {}, safeStorage: {} }))
import { BibleStore } from '../../src/main/services/bible/store'
import { baseLanguage } from '../../src/shared/languages'
import { EVERY_LANGUAGE } from '../e2e/fixtures/every-language'
import type { ServiceContext } from '../../src/main/context'

const dir = mkdtempSync(join(tmpdir(), 'import-language-'))
const bibles = join(dir, 'bibles')
mkdirSync(bibles)
const open = (): BibleStore =>
  new BibleStore({
    paths: { bibles, userData: dir, resources: dir },
    settings: () => ({ bible: { defaultTranslation: '' }, transcription: { language: 'en' } }),
    patchSettings: async () => undefined,
    emit: () => undefined,
    toast: (level: string, message: string) => { if (level === 'error') throw new Error(message) },
    services: {}
  } as unknown as ServiceContext)
const languages = (store: BibleStore): Record<string, string> => Object.fromEntries(store.installed().map((t) => [t.id, baseLanguage(t.language)]))

const ENGLISH = [
  { b: 43, c: 3, v: 16, t: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.' },
  { b: 45, c: 8, v: 28, t: 'And we know that all things work together for good to them that love God, to them who are the called according to his purpose.' }
]
const churches = [{ code: 'en', verses: ENGLISH }, ...EVERY_LANGUAGE]
const id = (code: string): string => `MY${code.toUpperCase()}`
const right = Object.fromEntries(churches.map((c) => [id(c.code), c.code]))

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('a Bible file with no language in it', () => {
  it('is in the language of its words', async () => {
    const store = open()
    const files = churches.map((c) => {
      const file = join(dir, `${id(c.code)}.json`)
      writeFileSync(file, JSON.stringify({ translation: { id: id(c.code), name: id(c.code) }, verses: c.verses }))
      return file
    })
    await store.importPaths(files)
    expect(languages(store)).toEqual(right)
  })

  it('and is again, imported before 1.0.19 listed it as English', async () => {
    const manifest = join(bibles, 'translations.json')
    const was = JSON.parse(readFileSync(manifest, 'utf8')) as { languagesTold?: boolean; translations: Array<{ language: string }> }
    expect(was.languagesTold).toBe(true)
    delete was.languagesTold
    for (const t of was.translations) t.language = 'en'
    writeFileSync(manifest, JSON.stringify(was))

    const store = open()
    await store.init()
    const { KJV: _bundled, ...mine } = languages(store)
    expect(mine).toEqual(right)
    // Told once: the files are not read through at every launch after.
    expect((JSON.parse(readFileSync(manifest, 'utf8')) as { languagesTold?: boolean }).languagesTold).toBe(true)
  })
})
