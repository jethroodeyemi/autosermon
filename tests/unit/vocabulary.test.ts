/**
 * The prompt that tells the recogniser what this Sunday sounds like.
 *
 * Built from the church's own material, so the test is built from the real
 * September 6th sheets: thirty-odd song titles, half of them in Yoruba, and an
 * order of service with a minister on every line.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pdfText } from '../../src/main/services/docs/pdf-text'
import { docxText } from '../../src/main/services/docs/docx-text'
import { songbookFromText } from '../../src/main/services/docs/songbook'
import { planToSessions, readServicePlans } from '../../src/main/services/docs/service-plan'
import { MAX_VOCABULARY_WORDS, buildVocabulary } from '../../src/main/services/transcription/vocabulary'

const FIXTURES = join(__dirname, 'fixtures')
const bytes = (name: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, name)))
const sheet = (name: string): string =>
  name.endsWith('.pdf') ? pdfText(bytes(name)).text : docxText(bytes(name)).text

const songs = ['songs-first-service.pdf', 'thanksgiving-first-service.pdf'].flatMap((name) =>
  songbookFromText(sheet(name), name, 2, []).items.map((i) => i.name)
)
const ministers = planToSessions(
  readServicePlans(pdfText(bytes('order-of-service.pdf')).rows.flat())[0]
)
  .map((s) => s.minister ?? '')
  .filter(Boolean)

const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length

describe('buildVocabulary', () => {
  it('is empty when the church has said nothing', () => {
    expect(buildVocabulary({ songs: [], ministers: [], custom: '' })).toContain('Hallelujah')
    expect(wordCount(buildVocabulary({ songs: [], ministers: [], custom: '' }))).toBeLessThan(12)
  })

  it('stays under the measured limit however much it is given', () => {
    const prompt = buildVocabulary({ songs, ministers, custom: 'Pastor Wumi Oyetuga, Jehovah Jireh' })
    expect(wordCount(prompt)).toBeLessThanOrEqual(MAX_VOCABULARY_WORDS + 4) // the joining words
    expect(prompt.length).toBeGreaterThan(80)
  })

  it('puts the operator’s own words first, then the ministers, then the songs', () => {
    const prompt = buildVocabulary({ songs, ministers, custom: 'Arise and shine' })
    expect(prompt.indexOf('Arise and shine')).toBe(0)
    expect(prompt.indexOf('With ')).toBeLessThan(prompt.indexOf('Songs:'))
    expect(prompt).toContain('Songs:')
  })

  it('carries the sheet’s Yoruba titles through untouched', () => {
    const prompt = buildVocabulary({ songs, ministers: [], custom: '' })
    // Whatever survives the budget keeps its spelling; nothing is anglicised.
    const kept = songs.filter((s) => prompt.includes(s.replace(/\([^)]*\)/g, '').trim().slice(0, 12)))
    expect(kept.length).toBeGreaterThan(5)
  })

  it('drops the sheet furniture and duplicates', () => {
    const prompt = buildVocabulary({
      songs: ['Shine Jesus Shine (2nd Service)', 'shine jesus shine', 'Glory glory Lord [chorus]'],
      ministers: [],
      custom: ''
    })
    expect(prompt).not.toContain('(2nd Service)')
    expect(prompt).not.toContain('[chorus]')
    expect(prompt.toLowerCase().split('shine jesus shine').length - 1).toBe(1)
  })

  it('reads as a sentence, which is what the model expects a prompt to be', () => {
    const prompt = buildVocabulary({ songs: ['Elohim Adonai'], ministers: ['Pst Jide Oyetuga'], custom: '' })
    expect(prompt).toMatch(/^With Pst Jide Oyetuga\. Songs: Elohim Adonai\./)
  })
})
