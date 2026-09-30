/**
 * convert.ts: the one reader behind Import files and the site's upload script.
 *
 * The owner uploads a publisher's file through web/scripts/bible-product.mjs,
 * which bundles this module, so what is uploaded is exactly what the app
 * would have made of the same file. These check the shapes that route takes.
 */
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { coerceTranslation, convertFiles, parseTranslationText } from '../../src/main/services/bible/convert'

const dir = mkdtempSync(join(tmpdir(), 'autosermon-convert-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('one file', () => {
  it('reads a JSON translation with its header', () => {
    const json = JSON.stringify({
      translation: { id: 'tst', name: 'Test Translation', language: 'en', copyright: 'Test notice' },
      verses: [
        { b: 43, c: 3, v: 16, t: 'For God so loved the world' },
        { b: 1, c: 1, v: 1, t: 'In the beginning' }
      ]
    })
    const { id, doc } = parseTranslationText(json, 'json', 'FALLBACK')
    expect(id).toBe('TST')
    expect(doc.translation).toMatchObject({ id: 'TST', name: 'Test Translation', copyright: 'Test notice' })
    // Canonical order, whatever order the file had.
    expect(doc.verses.map((v) => v.b)).toEqual([1, 43])
  })

  it('reads a CSV and names it from the file when the format has no id', () => {
    const { id, doc } = parseTranslationText('Book,Chapter,Verse,Text\nJohn,3,16,"For God so loved"\n', 'csv', 'MYFILE')
    expect(id).toBe('MYFILE')
    expect(doc.verses).toEqual([{ b: 43, c: 3, v: 16, t: 'For God so loved' }])
  })

  it('refuses a file with no verses in it', () => {
    expect(() => parseTranslationText('hello', 'txt', 'X')).toThrow(/no readable verses/)
  })
})

describe('a set of files', () => {
  it('reads the USFM books from one folder as one translation', async () => {
    const usfm = join(dir, 'engtst')
    mkdirSync(usfm)
    writeFileSync(join(usfm, '01-GENengtst.usfm'), '\\id GEN\n\\c 1\n\\p\n\\v 1 In the beginning.\n')
    writeFileSync(join(usfm, '44-JHNengtst.usfm'), '\\id JHN\n\\c 3\n\\p\n\\v 16 For God so loved the world.\n')
    const [one, ...rest] = await convertFiles([join(usfm, '01-GENengtst.usfm'), join(usfm, '44-JHNengtst.usfm')])
    expect(rest).toEqual([])
    expect(one.doc.verses.map((v) => v.b)).toEqual([1, 43])
  })

  it('reads each other file as its own translation', async () => {
    const a = join(dir, 'a.csv')
    writeFileSync(a, 'Genesis,1,1,In the beginning\n')
    const b = join(dir, 'b.txt')
    writeFileSync(b, 'John 3:16 For God so loved the world\n')
    const out = await convertFiles([a, b])
    expect(out.map((t) => t.id)).toEqual(['A', 'B'])
  })
})

describe('a stored header', () => {
  it('keeps licensed, publisher and the licensed source, and nothing it does not know', () => {
    const t = coerceTranslation({ name: 'N', source: 'licensed', licensed: true, publisher: ' Biblica ' }, 'NIV')
    expect(t).toMatchObject({ id: 'NIV', source: 'licensed', licensed: true, publisher: 'Biblica' })
    expect(coerceTranslation({ source: 'pirated' }, 'X').source).toBe('import')
  })
})
