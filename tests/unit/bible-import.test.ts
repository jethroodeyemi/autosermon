/**
 * Reading Bibles in the formats other software writes: USFM, OSIS, CSV and
 * one verse per line.
 *
 * The translations window promised "USFM or OSIS" and the file picker offered
 * .csv, and the importer read neither format nor comma-separated lines. These
 * fixtures are small but shaped like the real thing: a Paraphrase-style USFM
 * book with notes, cross references, headings and Strong's numbers; OSIS in
 * both verse forms with notes and titles inside; CSV the way spreadsheets and
 * database exports write it.
 */
import { describe, expect, it } from 'vitest'
import {
  parseCsv,
  rowsFromCsv,
  rowsFromLines,
  rowsFromOsis,
  rowsFromText,
  rowsFromUsfm,
  sniffFormat,
  usfmSetName
} from '../../src/main/services/bible/import'
import { buildDocument } from '../../src/main/services/bible/kjv'

const text = (rows: Array<{ b: number; c: number; v: number; t: string }>, b: number, c: number, v: number): string =>
  rows.find((r) => r.b === b && r.c === c && r.v === v)?.t ?? ''

/* ------------------------------------------------------------------ USFM */

const GENESIS_USFM = [
  '\\id GEN World English Bible (WEB)',
  '\\ide UTF-8',
  '\\h Genesis',
  '\\toc1 The First Book of Moses, Commonly Called Genesis',
  '\\mt1 Genesis',
  '\\c 1',
  '\\s1 The Creation',
  '\\r (John 1:1-3)',
  '\\p',
  '\\v 1 \\w In|strong="H7225"\\w* the beginning, \\nd God\\nd* created the heavens and the earth.\\f + \\fr 1:1 \\ft The Hebrew word rendered “God” is “Elohim.”\\f*',
  '\\v 2 The earth was formless and empty. Darkness was on the surface of the deep',
  'and God’s Spirit was hovering over the surface of the waters.\\x - \\xo 1:2 \\xt Ps 104:30\\x*',
  '\\q1',
  '\\v 3 God said, “Let there be light,” and there was light.',
  '\\c 2',
  '\\p \\v 1 The heavens, the earth, and all their vast array were finished.',
  '\\v 2a On the seventh day God finished his work',
  '\\v 2b which he had done;',
  '\\v 3-4 God blessed the seventh day.'
].join('\n')

describe('USFM', () => {
  const { rows, books } = rowsFromUsfm(GENESIS_USFM)

  it('reads the book, chapters and verses', () => {
    expect(books).toEqual(['GEN'])
    expect(rows.map((r) => `${r.b} ${r.c}:${r.v}`)).toEqual(['1 1:1', '1 1:2', '1 1:3', '1 2:1', '1 2:2', '1 2:3'])
  })

  it('keeps the words of character styles and drops their markers and attributes', () => {
    expect(text(rows, 1, 1, 1)).toBe('In the beginning, God created the heavens and the earth.')
  })

  it('drops footnotes and cross references', () => {
    expect(text(rows, 1, 1, 1)).not.toContain('Elohim')
    expect(text(rows, 1, 1, 2)).not.toContain('Ps 104')
  })

  it('never takes a heading, title or parallel reference as verse text', () => {
    for (const row of rows) {
      expect(row.t).not.toMatch(/Creation|John 1:1|Genesis|UTF-8/)
    }
  })

  it('joins a verse that runs across lines', () => {
    expect(text(rows, 1, 1, 2)).toBe(
      'The earth was formless and empty. Darkness was on the surface of the deep and God’s Spirit was hovering over the surface of the waters.'
    )
  })

  it('keeps a verse split into parts as one verse, and files a bridge under its first number', () => {
    expect(text(rows, 1, 2, 2)).toBe('On the seventh day God finished his work which he had done;')
    expect(text(rows, 1, 2, 3)).toBe('God blessed the seventh day.')
  })

  it('reads several books from one file and skips books outside the 66', () => {
    const multi = rowsFromUsfm(
      ['\\id TOB', '\\c 1', '\\v 1 Tobit text', '\\id JHN', '\\c 3', '\\v 16 For God so loved the world.'].join('\n')
    )
    expect(multi.rows).toEqual([{ b: 43, c: 3, v: 16, t: 'For God so loved the world.' }])
  })

  it('places verses of a one-chapter book even without a chapter marker', () => {
    expect(rowsFromUsfm('\\id JUD\n\\v 1 Jude, a servant.').rows).toEqual([{ b: 65, c: 1, v: 1, t: 'Jude, a servant.' }])
  })

  it('names a set of per-book files after what their names share', () => {
    expect(usfmSetName(['02-GENengwebp', '41-MATengwebp'], ['GEN', 'MAT'])).toBe('engwebp')
    expect(usfmSetName(['GEN'], ['GEN'])).toBe('')
    expect(usfmSetName(['a-GEN', 'b-EXO'], ['GEN', 'EXO'])).toBe('')
  })

  it('becomes a translation through the same builder as every import', () => {
    const doc = buildDocument('WEB', rows, { name: 'WEB', source: 'import' })
    expect(doc.verses).toHaveLength(6)
    expect(doc.books.map((b) => b.name)).toEqual(['Genesis'])
  })
})

/* ------------------------------------------------------------------ OSIS */

const OSIS_CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<osis xmlns="http://www.bibletechnologies.net/2003/OSIS/namespace">
  <osisText osisIDWork="KJVT" osisRefWork="Bible" xml:lang="en">
    <header>
      <work osisWork="KJVT"><title>King James Test &amp; Sample</title></work>
    </header>
    <div type="book" osisID="Gen">
      <chapter osisID="Gen.1">
        <title type="chapter">Chapter 1</title>
        <verse osisID="Gen.1.1">In the <w lemma="strong:H0430">beginning</w> God created the heaven and the earth.</verse>
        <verse osisID="Gen.1.2">And the earth was without form<note type="study">Or, waste</note>, and void.</verse>
      </chapter>
    </div>
    <div type="book" osisID="Ps">
      <chapter osisID="Ps.3">
        <title type="psalm" canonical="true">A Psalm of David.</title>
        <verse osisID="KJVT:Ps.3.1">LORD, how are they increased that trouble me!</verse>
      </chapter>
    </div>
  </osisText>
</osis>`

const OSIS_MILESTONE = `<osis><osisText osisIDWork="WEBM" xml:lang="en">
<div type="book" osisID="John"><chapter sID="John.3" osisID="John.3"/>
<p><verse sID="John.3.16" osisID="John.3.16"/>For God so loved the world,<note type="crossReference"><reference osisRef="Rom.5.8">Rom 5:8</reference></note>
that he gave his only born Son.<verse eID="John.3.16"/>
<verse sID="John.3.17" osisID="John.3.17"/>For God didn&#8217;t send his Son<lb/> into the world to judge the world.<verse eID="John.3.17"/></p>
<chapter eID="John.3"/></div></osisText></osis>`

describe('OSIS', () => {
  it('reads container verses, and the work title, id and language', () => {
    const osis = rowsFromOsis(OSIS_CONTAINER)
    expect(osis.id).toBe('KJVT')
    expect(osis.name).toBe('King James Test & Sample')
    expect(osis.language).toBe('en')
    expect(osis.rows).toEqual([
      { b: 1, c: 1, v: 1, t: 'In the beginning God created the heaven and the earth.' },
      { b: 1, c: 1, v: 2, t: 'And the earth was without form, and void.' },
      { b: 19, c: 3, v: 1, t: 'LORD, how are they increased that trouble me!' }
    ])
  })

  it('reads milestone verses, dropping notes and decoding entities', () => {
    const osis = rowsFromOsis(OSIS_MILESTONE)
    expect(osis.rows).toEqual([
      { b: 43, c: 3, v: 16, t: 'For God so loved the world, that he gave his only born Son.' },
      { b: 43, c: 3, v: 17, t: 'For God didn’t send his Son into the world to judge the world.' }
    ])
  })

  it('is recognised by its content or its extension', () => {
    expect(sniffFormat(OSIS_CONTAINER, 'xml')).toBe('osis')
    expect(sniffFormat(OSIS_MILESTONE, 'txt')).toBe('osis')
    expect(sniffFormat(GENESIS_USFM, 'txt')).toBe('usfm')
    expect(sniffFormat('Gen 1:1 In the beginning', 'txt')).toBe('rows')
  })
})

/* ------------------------------------------------------------------- CSV */

describe('CSV', () => {
  it('parses quoted fields, doubled quotes and line breaks inside quotes', () => {
    expect(parseCsv('a,"b, c","say ""hi""","two\nlines"\r\nd,e,f,g')).toEqual([
      ['a', 'b, c', 'say "hi"', 'two\nlines'],
      ['d', 'e', 'f', 'g']
    ])
  })

  it('reads Book,Chapter,Verse,Text with a header', () => {
    const rows = rowsFromCsv(
      'Book,Chapter,Verse,Text\nGenesis,1,1,"In the beginning, God created the heaven and the earth."\nJohn,3,16,For God so loved the world\n'
    )
    expect(rows).toEqual([
      { b: 1, c: 1, v: 1, t: 'In the beginning, God created the heaven and the earth.' },
      { b: 43, c: 3, v: 16, t: 'For God so loved the world' }
    ])
  })

  it('reads the same without a header, and keeps unquoted commas in the text', () => {
    expect(rowsFromCsv('Genesis,1,1,In the beginning, God created\n1 John,4,8,God is love')).toEqual([
      { b: 1, c: 1, v: 1, t: 'In the beginning, God created' },
      { b: 62, c: 4, v: 8, t: 'God is love' }
    ])
  })

  it('reads columns in any order when the header names them', () => {
    expect(rowsFromCsv('text,verse,chapter,book\n"Jesus wept.",35,11,JHN')).toEqual([
      { b: 43, c: 11, v: 35, t: 'Jesus wept.' }
    ])
  })

  it('reads numbered books, a leading id column, and book codes', () => {
    expect(rowsFromCsv('id,b,c,v,t\n1001001,1,1,1,In the beginning')).toEqual([{ b: 1, c: 1, v: 1, t: 'In the beginning' }])
    expect(rowsFromCsv('1,1,1,1,In the beginning')).toEqual([{ b: 1, c: 1, v: 1, t: 'In the beginning' }])
    expect(rowsFromCsv('43,3,16,For God so loved')).toEqual([{ b: 43, c: 3, v: 16, t: 'For God so loved' }])
    expect(rowsFromCsv('1Sam,3,10,Speak; for thy servant heareth')).toEqual([
      { b: 9, c: 3, v: 10, t: 'Speak; for thy servant heareth' }
    ])
  })

  it('reads a reference in one column and the text in the next', () => {
    expect(rowsFromCsv('Reference,Text\n"Psalm 23:1","The LORD is my shepherd; I shall not want."')).toEqual([
      { b: 19, c: 23, v: 1, t: 'The LORD is my shepherd; I shall not want.' }
    ])
  })

  it('reads semicolon-separated files', () => {
    expect(rowsFromCsv('Book;Chapter;Verse;Text\nRuth;1;16;"Whither thou goest, I will go"')).toEqual([
      { b: 8, c: 1, v: 16, t: 'Whither thou goest, I will go' }
    ])
  })

  it('skips rows that are not verses', () => {
    expect(rowsFromCsv('Book,Chapter,Verse,Text\n,,,\nNot a book,1,1,words\nGenesis,x,1,words')).toEqual([])
  })
})

/* ---------------------------------------------------- one verse per line */

describe('one verse per line', () => {
  it('still reads written-out, tab- and |-separated lines', () => {
    expect(rowsFromLines('Genesis 1:1 In the beginning\nGen\t1\t2\tAnd the earth\nGEN|1|3|And God said')).toEqual([
      { b: 1, c: 1, v: 1, t: 'In the beginning' },
      { b: 1, c: 1, v: 2, t: 'And the earth' },
      { b: 1, c: 1, v: 3, t: 'And God said' }
    ])
  })

  it('uses whichever reading finds more verses', () => {
    // Written-out lines with commas in them are not a table.
    expect(rowsFromText('Genesis 1:1 In the beginning, God created\nGenesis 1:2 And the earth, void', 'txt')).toHaveLength(2)
    // A .csv of comma-separated rows is.
    expect(rowsFromText('Genesis,1,1,In the beginning\nGenesis,1,2,And the earth', 'csv')).toEqual([
      { b: 1, c: 1, v: 1, t: 'In the beginning' },
      { b: 1, c: 1, v: 2, t: 'And the earth' }
    ])
  })
})
