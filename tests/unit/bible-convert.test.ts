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

/*
 * Bibles as other church programs hand them out (7 Oct): Zefania XML, often
 * one file in a .zip; OpenSong XML, also given out as .xmm, in ISO-8859-1.
 * The texts below are made up for the test.
 */
describe('Zefania and OpenSong XML, zipped or not', () => {
  const zefania = (name: string): string =>
    '﻿<?xml version="1.0" encoding="UTF-8"?>\n<XMLBIBLE biblename="' + name + '">\n' +
    '  <BIBLEBOOK bnumber="1" bname="Genesis"><CHAPTER cnumber="1">\n' +
    '    <VERS vnumber="1"> First words [here]. </VERS>\n' +
    '    <VERS vnumber="2">Second <NOTE>a footnote</NOTE>words &amp; more.</VERS>\n' +
    '  </CHAPTER></BIBLEBOOK>\n' +
    '  <BIBLEBOOK bnumber="43" bname="John"><CHAPTER cnumber="3"><VERS vnumber="16">Loved words.</VERS></CHAPTER></BIBLEBOOK>\n' +
    '  <BIBLEBOOK bnumber="67" bname="Tobit"><CHAPTER cnumber="1"><VERS vnumber="1">Not of the 66.</VERS></CHAPTER></BIBLEBOOK>\n' +
    '</XMLBIBLE>\n'

  it('reads Zefania by book number, leaves notes and books past the 66 out', () => {
    const { doc } = parseTranslationText(zefania('ENGLISHTST'), 'xml', 'TST')
    expect(doc.verses).toEqual([
      { b: 1, c: 1, v: 1, t: 'First words [here].' },
      { b: 1, c: 1, v: 2, t: 'Second words & more.' },
      { b: 43, c: 3, v: 16, t: 'Loved words.' }
    ])
  })

  it('reads OpenSong by book name, in ISO-8859-1, from any extension', async () => {
    // 0x93 and 0x94 are curly quotes in the Windows code page these files are written in.
    const head = '<?xml version="1.0" encoding="ISO-8859-1"?>\r\n<bible>\r\n<b n="Genesis">\r\n<c n="1">\r\n<v n="1">And he said, '
    const tail = 'Let there be words.\x94</v>\r\n</c>\r\n</b>\r\n<b n="Psalms"><c n="23"><v n="1">A song.</v></c></b>\r\n</bible>\r\n'
    const bytes = Buffer.concat([Buffer.from(head, 'latin1'), Buffer.from([0x93]), Buffer.from(tail, 'latin1')])
    const file = join(dir, 'AmplifiedBible.xmm')
    writeFileSync(file, bytes)
    const [one] = await convertFiles([file])
    expect(one.doc.verses[0]).toEqual({ b: 1, c: 1, v: 1, t: 'And he said, “Let there be words.”' })
    expect(one.doc.verses[1]).toMatchObject({ b: 19, c: 23, v: 1 })
    // A name too long for an id: what is left of it, and the words as its name.
    expect(one.id).toBe('AMPLIFIED')
    expect(one.doc.translation.name).toBe('Amplified Bible')
  })

  it('opens a .zip and reads what it holds, and two zips of one series keep their own ids', async () => {
    const { zipSync, strToU8 } = await import('fflate')
    const a = join(dir, 'Bible_English_TSTA.zip')
    const b = join(dir, 'Bible_English_TSTB.zip')
    writeFileSync(a, zipSync({ 'Bible_English_TSTA.xml': strToU8(zefania('ENGLISHA')), '__MACOSX/._x.xml': strToU8('junk'), 'readme.pdf': strToU8('x') }))
    writeFileSync(b, zipSync({ 'Bible_English_TSTB.xml': strToU8(zefania('ENGLISHB')) }))
    const read = await convertFiles([a, b])
    // Both were BIBLEENGLISH, and the second replaced the first.
    expect(read.map((r) => r.id)).toEqual(['TSTA', 'TSTB'])
    expect(read[0].doc.verses).toHaveLength(3)
    expect(read[0].doc.translation.name).toBe('Bible English TSTA')
  })

  it('names a long file by its initials when it is three words or more', async () => {
    const file = join(dir, 'NewInternationalTestament.xml')
    writeFileSync(file, '<?xml version="1.0"?><bible><b n="John"><c n="3"><v n="16">Loved.</v></c></b></bible>')
    const [one] = await convertFiles([file])
    expect(one.id).toBe('NIT')
    expect(one.doc.translation.name).toBe('New International Testament')
  })
})
