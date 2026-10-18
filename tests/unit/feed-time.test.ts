import { describe, expect, it } from 'vitest'
import { feedTime } from '../../src/renderer/src/screens/bible/feedTime'

describe('feedTime', () => {
  it('reads as the per-card toLocaleTimeString it replaced', () => {
    const base = new Date(2026, 9, 18, 0, 0, 0).getTime()
    for (const minutes of [0, 1, 9, 59, 60, 61, 9 * 60 + 41, 12 * 60, 12 * 60 + 5, 13 * 60, 23 * 60 + 59]) {
      const at = base + minutes * 60_000 + 37_000
      expect(feedTime(at)).toBe(new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
    }
  })
})
