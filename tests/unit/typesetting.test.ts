/**
 * How text is set in languages that are not written as English is: Korean with
 * its words whole, Japanese by phrase and in a Japanese font, Chinese between
 * characters, though it has no spaces for a verse to be cut at.
 */
import { describe, expect, it } from 'vitest'
import { lineUnits, setHeavy, textLanguage, wordBreak } from '@shared/typesetting'
import { pieceCount, splitPieces, type TextPiece } from '@shared/motion'

const KO = '하나님이 세상을 이처럼 사랑하사 독생자를 주셨으니'
const ZH = '神爱世人，甚至将他的独生子赐给他们，叫一切信他的，不至灭亡，反得永生。'
const JA = '神はそのひとり子を賜わったほどに、この世を愛して下さった。'

const moving = (pieces: TextPiece[]): string[] => pieces.filter((p) => p.kind === 'piece').map((p) => p.text)

describe('a text in its own language', () => {
  it('is told from its letters', () => {
    expect(textLanguage(KO)).toBe('ko')
    // A character of Chinese beside a word it explains leaves it Korean.
    expect(textLanguage('하나님(神)은 사랑이시라')).toBe('ko')
    expect(textLanguage(JA)).toBe('ja')
    for (const title of ['主の祈り', '聖書の朗読', 'アメイジング・グレイス']) expect(textLanguage(title), title).toBe('ja')
    // Characters alone could be either: the app's own language decides.
    for (const text of [ZH, '詩篇', 'For God so loved the world', 'Ибо так возлюбил Бог мир', '3:16', '']) expect(textLanguage(text), text).toBeUndefined()
    // Two languages on one slide: the one with more of it.
    expect(textLanguage(`${JA}\n사랑`)).toBe('ja')
    expect(textLanguage(`${KO}\nイエス`)).toBe('ko')
  })

  it('breaks Korean at spaces, Japanese by phrase and the rest as usual', () => {
    expect(wordBreak(KO)).toBe('keep-all')
    expect(wordBreak(JA)).toBe('auto-phrase')
    for (const text of [ZH, 'For God so loved the world', '']) expect(wordBreak(text), text).toBe('normal')
  })

  it('stands as heavy as Anton where Anton has no letters for it', () => {
    for (const text of [KO, ZH, JA]) expect(setHeavy(text, 'Anton'), text).toBe(true)
    expect(setHeavy('For God so loved the world', 'Anton')).toBe(false)
    expect(setHeavy('Ибо так возлюбил Бог мир', 'Anton')).toBe(false)
    expect(setHeavy(KO, 'Inter')).toBe(false)
  })

  it('cuts Chinese and Japanese into words, each with the stop after it', () => {
    for (const verse of [ZH, JA]) {
      const units = lineUnits(verse)
      expect(units.join('')).toBe(verse)
      expect(units.length).toBeGreaterThan(8)
      // No line begins with a stop, and none is a stop by itself.
      for (const unit of units) expect(unit, units.join('|')).toMatch(/^[\p{L}\p{N}]/u)
    }
    expect(lineUnits('他说：「我就是道路」')).toContain('「我')
    expect(lineUnits('時々行く', true)).toEqual(['時々', '行', 'く'])
    // A particle goes with the word it is on.
    expect(lineUnits('神は愛です')[0]).toBe('神は')
  })

  it('leaves a word of any other language as it is', () => {
    for (const word of ['kingdom,', 'l’Éternel', '하나님이', 'Господь', 'Đức', '"¡Gloria!"']) {
      expect(lineUnits(word)).toEqual([word])
      expect(lineUnits(word, true)).toEqual([word])
    }
  })

  it('brings a verse without spaces in word by word, as it does one with them', () => {
    const words = splitPieces(ZH, 'word')
    expect(moving(words).join('')).toBe(ZH)
    expect(pieceCount(ZH, 'word')).toBeGreaterThan(12)
    // Each knows where it is in the verse, for highlights.
    for (const p of words) expect(ZH.slice(p.at, p.at + p.text.length)).toBe(p.text)
    // Two lines are two lines.
    expect(splitPieces('神爱世人\n甚至', 'word').some((p) => p.kind === 'gap' && p.text === '\n')).toBe(true)
  })

  it('brings one in letter by letter without holding it to a single line', () => {
    const letters = splitPieces(JA, 'letter')
    expect(moving(letters).join('')).toBe(JA)
    // A stretch that cannot break is one character and its stop, never the verse.
    for (const p of letters) if (p.kind === 'piece') expect(p.text.length).toBeLessThanOrEqual(2)
    for (const p of letters) if (p.kind === 'piece') for (const l of p.letters ?? []) expect(JA.slice(l.at, l.at + l.text.length)).toBe(l.text)
    // A name in Latin letters among them stays whole.
    expect(moving(splitPieces('耶稣Jesus是主', 'letter'))).toContain('Jesus')
  })
})
