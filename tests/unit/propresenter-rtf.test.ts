/**
 * The RTF a ProPresenter 7 slide is made of, against real blobs.
 *
 * Every fixture in `propresenter-rtf.json` was lifted byte for byte out of the
 * church's own library, because the things that broke the old reader are things
 * only Cocoa's writer does: the font table sits in a plain group, the line break
 * is a backslash and a newline, and the punctuation arrives as cp1252 bytes.
 * Invented RTF has none of that and passed the broken reader happily.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { extractRtfBlocks, stripRtf } from '../../src/main/services/importers'

const blobs = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'propresenter-rtf.json'), 'utf8')
) as Record<string, { file: string; rtf: string }>

const strip = (key: string): string => stripRtf(blobs[key].rtf)

/** cp1252 bytes read as latin-1 land here, where nothing is printable. */
const C1_CONTROLS = new RegExp('[\\u0080-\\u009f]')
const INVISIBLE_CHARS = new RegExp('[\\u200b-\\u200d\\u2028\\u2029\\ufeff]')

describe('stripRtf over real ProPresenter blobs', () => {
  it('discards the font and colour tables instead of printing them', () => {
    const text = strip('fontTable')

    // The old reader skipped only {\*...} groups, so this slide arrived as
    // "Montserrat-Regular;" then ";;;" and only then the words.
    expect(text).not.toContain('Montserrat')
    expect(text.startsWith('God renew your strength.')).toBe(true)
  })

  it('breaks a line where the file breaks it: a backslash and a newline', () => {
    // \par and \line never appear anywhere in this library. A reader that only
    // knows those runs the whole verse into one line.
    expect(strip('lineBreaks').split('\n')).toEqual([
      'See the baby Jesus lying in a manger',
      'Glory! Halleluyah – Glory!',
      'He’s the King Redeemer; wonderful Counsellor',
      'Glory! Glory Halleluyah! Glory!'
    ])
  })

  it('does not break a line where the writer merely wrapped its own source', () => {
    // The header of every blob holds bare newlines the writer put there to keep
    // its own lines short. Treating those as breaks is what left a blank line
    // between the leaked table and the words.
    expect(strip('lineBreaks').startsWith('See the baby')).toBe(true)
    expect(strip('fontTable')).not.toContain('\n\n')
  })

  it("reads \\'hh as cp1252, so an apostrophe is an apostrophe", () => {
    // \'92 read as latin-1 is U+0092, an invisible control character: the slide
    // showed "Youre" and "Gods". 1,585 escapes across the library did that.
    expect(strip('hexEscape')).toContain('God’s family')
    expect(strip('fontTable')).toContain('You’re spiritually tired')
    expect(strip('fontTable')).toContain('condemnation—this is invitation')
    expect(strip('lineBreaks')).toContain('Halleluyah – Glory!')
  })

  it('turns \\uN into its character and swallows the \\uc fallback', () => {
    // U+2028 is how Cocoa writes a break inside a paragraph; \uc0 says there is
    // no plain-text stand-in following it to swallow.
    expect(strip('unicodeEscape').split('\n')).toEqual([
      'Lead:',
      'Oh come; oh come Emmanuel',
      'And ransome captive Israel',
      'Who mourns in lonely exile here',
      'Until the Son of God appears'
    ])
  })

  it('leaves nothing behind for a slide holding only a zero-width character', () => {
    // 9 slides in the library hold nothing but U+200B and another 1,153 hold
    // nothing but an empty font and colour table. All 1,162 used to import as
    // a slide reading ";;", and 32 files are made of nothing else.
    expect(strip('zeroWidthOnly')).toBe('')
  })

  it('keeps a brace the operator actually typed', () => {
    // Four slides in the library carry a repeat marker written \{2x\}. The
    // escape is the only thing separating it from a group delimiter.
    expect(strip('escapedBraces').split('\n')[0]).toBe('Therefore the children of men {2x}')
  })

  it('leaves no markup in any of them', () => {
    for (const [key, blob] of Object.entries(blobs)) {
      const text = stripRtf(blob.rtf)
      if (key !== 'escapedBraces') expect(text, key).not.toMatch(/[{}]/)
      expect(text, key).not.toMatch(/\\/)
      expect(text, key).not.toMatch(/Montserrat|Helvetica|CourierNew|fonttbl|colortbl|cocoa/i)
      expect(text, key).not.toMatch(C1_CONTROLS)
      expect(text, key).not.toMatch(INVISIBLE_CHARS)
    }
  })
})

describe('extractRtfBlocks', () => {
  it('finds each slide inside the surrounding protobuf and strips it', () => {
    // A .pro file is a bare protobuf; the RTF sits in it as latin-1 bytes with
    // field tags either side.
    const payload = Buffer.concat([
      Buffer.from([0x0a, 0x12, 0x00, 0xff]),
      Buffer.from(blobs.lineBreaks.rtf, 'latin1'),
      Buffer.from([0x12, 0x04, 0x7d, 0x00]),
      Buffer.from(blobs.escapedBraces.rtf, 'latin1')
    ])

    const found = extractRtfBlocks(new Uint8Array(payload))

    expect(found).toHaveLength(2)
    expect(found[0].startsWith('See the baby Jesus')).toBe(true)
    expect(found[1].startsWith('Therefore the children of men {2x}')).toBe(true)
  })
})

describe('stripRtf on the older ProPresenter formats', () => {
  it('still breaks on \\par and \\line', () => {
    // ProPresenter 5 and 6 keep base64 RTF in their XML and do use \par. Those
    // files come through the same routine.
    const rtf = '{\\rtf1\\ansi{\\fonttbl\\f0\\fswiss Arial;}\\f0\\fs24 Holy\\par Holy\\line Holy}'

    expect(stripRtf(rtf)).toBe('Holy\nHoly\nHoly')
  })
})
