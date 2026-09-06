/**
 * Reading words out of what whisper-server returns.
 *
 * The server's "words" are whisper's tokens, and a token is a piece of a word
 * as often as a word: a real transcript read "B ibles" and "Revelation ." The
 * space at the front of a token is whisper saying a new word starts here.
 */
import { describe, expect, it } from 'vitest'
import { parseHypothesis } from '../../src/main/services/transcription/local-server'

const seg = (words: Array<[string, number, number]>, text?: string) => ({
  text: text ?? words.map(([w]) => w).join(''),
  start: words[0][1],
  end: words[words.length - 1][2],
  words: words.map(([word, start, end]) => ({ word, start, end, probability: 0.9 }))
})

describe('parseHypothesis', () => {
  it('joins the tokens of one word', () => {
    const h = parseHypothesis({
      text: ' Please open your Bibles',
      segments: [seg([[' Please', 0, 0.4], [' open', 0.5, 0.8], [' your', 0.9, 1.1], [' B', 1.2, 1.3], ['ibles', 1.3, 1.7]])]
    })
    expect(h.words.map((w) => w.text)).toEqual(['Please', 'open', 'your', 'Bibles'])
    // Placed evenly across the segment (0 to 1.7 s), not at whisper's word times,
    // which are squeezed when the encoder context is sized to the buffer.
    expect(h.words[0].start).toBe(0)
    expect(h.words[3].end).toBeCloseTo(1.7, 5)
    expect(h.words[1].start).toBeGreaterThan(h.words[0].start)
  })

  it('keeps punctuation with the word it follows', () => {
    const h = parseHypothesis({
      text: ' Revelation 1 verse 8.',
      segments: [seg([[' Revelation', 0, 0.6], [' 1', 0.7, 0.8], [' verse', 0.9, 1.2], [' 8', 1.3, 1.4], ['.', 1.4, 1.4]])]
    })
    expect(h.words.map((w) => w.text)).toEqual(['Revelation', '1', 'verse', '8.'])
  })

  it('spreads a segment without word timing across its span', () => {
    const h = parseHypothesis({
      text: ' give thanks unto the Lord',
      segments: [{ text: ' give thanks unto the Lord', start: 2, end: 4.5 }]
    })
    expect(h.words).toHaveLength(5)
    expect(h.words[0].start).toBe(2)
    expect(h.words[4].end).toBeCloseTo(4.5, 5)
  })

  it('is empty for an empty answer', () => {
    expect(parseHypothesis(null)).toEqual({ text: '', words: [], segments: [] })
  })
})
