/**
 * The document readers, against the files a church actually sends.
 *
 * Fixtures are the real order of service and the real choir sheets, because the
 * failures worth catching are the ones only real files have: Word's Identity-H
 * fonts, a table that writes its cells out of order, a song sheet whose blank
 * lines are the only thing separating one song from the next.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { docxText, looksLikeDocx } from '../../src/main/services/docs/docx-text'
import { looksLikePdf, pdfText } from '../../src/main/services/docs/pdf-text'

const FIXTURES = join(__dirname, 'fixtures')
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, name)))

describe('pdfText', () => {
  it('reads a Word-exported run sheet through its Identity-H fonts', () => {
    const { text } = pdfText(read('order-of-service.pdf'))

    // Mojibake is the failure mode: glyph ids printed as characters. Real
    // words in the output mean the ToUnicode maps were applied.
    expect(text).toContain('Praise & Worship')
    expect(text).toContain('Prayer Session')
    expect(text).toContain('Thanksgiving Celebration')
    expect(text).toContain('The WORD')
    expect(text).toMatch(/08:00AM\s*-\s*08:20AM/)
  })

  it('keeps a table row on one line rather than reading down the columns', () => {
    const { text } = pdfText(read('order-of-service.pdf'))
    const row = text.split('\n').find((line) => line.includes('Praise & Worship'))
    // The time, the item and the team belong to one row and have to arrive
    // together, or every field lands against the wrong item.
    expect(row).toContain('08:00AM')
    expect(row).toContain('20')
    expect(row).toContain("God's True Worshippers Choir")
  })

  it('finds both services in one file', () => {
    const { text } = pdfText(read('order-of-service.pdf'))
    // The 2nd service runs to a different clock; both sets of rows have to
    // survive, because the app builds a plan per service.
    expect(text).toMatch(/10:15AM\s*-\s*10:35AM\s+20\s+Praise & Worship/)
    expect(text.match(/Prayer Session/g)).toHaveLength(2)
  })

  it('reads a two-column song sheet one column at a time', () => {
    const { text } = pdfText(read('songs-first-service.pdf'))
    const lines = text.split('\n')

    expect(lines[0]).toContain('List for 1st Service')
    // Reading straight across a two-column page splices unrelated songs into
    // one line. Consecutive lines of the same verse must stay consecutive.
    const at = lines.findIndex((l) => l.startsWith('You reign forever'))
    expect(at).toBeGreaterThan(0)
    expect(lines[at + 1]).toContain('You reign forever')
    // Real glyph widths, not an estimate: a bad advance splits words.
    expect(text).not.toMatch(/hallelu[jt] ah/i)
    expect(text).toContain('Hallelujah oh my soul will sing')
  })

  it('reads a song sheet whose songs are numbered', () => {
    const { text } = pdfText(read('thanksgiving-first-service.pdf'))
    expect(text).toContain('1ST SERVICE THANKSGIVING PRAISE')
    expect(text).toMatch(/^2\. Come and see o, Come and see$/m)
    expect(text).toMatch(/^\d+\. /gm)
  })

  it('recognises its own header', () => {
    expect(looksLikePdf(read('order-of-service.pdf'))).toBe(true)
    expect(looksLikePdf(read('praise-worship.docx'))).toBe(false)
  })
})

describe('docxText', () => {
  it('keeps the blank lines that separate one song from the next', () => {
    const { paragraphs, text } = docxText(read('praise-worship.docx'))

    expect(text).toContain('Shine Jesus Shine')
    expect(paragraphs.filter((p) => !p.trim()).length).toBeGreaterThan(3)
  })

  it('recognises a zip container', () => {
    expect(looksLikeDocx(read('praise-worship.docx'))).toBe(true)
    expect(looksLikeDocx(read('order-of-service.pdf'))).toBe(false)
  })
})
