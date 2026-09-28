/**
 * The song follower, over a whole recorded service.
 *
 * Everything else about matching is tested against the sheets' own words,
 * mangled on purpose. This is the other half: the words the app actually
 * heard, from a real morning, against the playlist the church actually
 * loaded. It answers the two questions that matter at the desk — does it find
 * the songs the choir sang, and does it keep quiet when they are singing
 * something that is not on the list.
 *
 * Needs a transcript from `tests/asr/sweep.mjs`; skipped without one, because
 * it is a measurement of a particular recording rather than a rule.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pdfText } from '../../src/main/services/docs/pdf-text'
import { songbookFromText } from '../../src/main/services/docs/songbook'
import { SongEntry, SongIndex, shouldFollow } from '../../src/main/services/director/songs'

const SWEEP = '.cache/runs/sweep-svc1.json'
const FIXTURES = join(__dirname, 'fixtures')

interface Chunk {
  at: number
  len: number
  text: string
}

const sheet = (name: string): string => pdfText(new Uint8Array(readFileSync(join(FIXTURES, name)))).text

const run = existsSync(SWEEP)
const describeIf = run ? describe : describe.skip

describeIf('following the choir through a recorded service', () => {
  const items = ['songs-first-service.pdf', 'thanksgiving-first-service.pdf'].flatMap(
    (n) => songbookFromText(sheet(n), n, 2, []).items
  )
  const index = new SongIndex(items)
  // describe.skip still runs this body to collect the tests, so read only what is there.
  const chunks: Chunk[] = run ? JSON.parse(readFileSync(SWEEP, 'utf8')).chunks : []

  /** Every slide the app would have put on the screens, in order. */
  const decisions = (): Array<{ at: number; song: string; slide: number }> => {
    let position: { itemId: string; slideIndex: number } | null = null
    const entry = new SongEntry()
    const out: Array<{ at: number; song: string; slide: number }> = []
    for (const chunk of chunks) {
      const text = chunk.text
      if (!text || text.split(/\s+/).length < 4) continue
      const match = index.match(text, position ?? undefined)
      if (!match) continue
      const same = match.itemId === position?.itemId
      // The gate confirms singing during a song; assumed here, which is the
      // permissive case and so the honest one for counting false positives.
      if (same && !shouldFollow(match, same, true)) continue
      // And a song only goes up once several lines have agreed on it, which is
      // the rule the director applies and the one that keeps this honest.
      if (!same && !entry.observe(match.itemId, chunk.at * 1000, shouldFollow(match, false, true), match.pairs, match.cover))
        continue
      if (!position || position.itemId !== match.itemId || position.slideIndex !== match.slideIndex) {
        out.push({
          at: chunk.at,
          song: items.find((i) => i.id === match.itemId)?.name ?? '?',
          slide: match.slideIndex
        })
      }
      position = { itemId: match.itemId, slideIndex: match.slideIndex }
    }
    return out
  }

  it('reads the sheets and the recording', () => {
    expect(items.length).toBeGreaterThan(15)
    expect(chunks.length).toBeGreaterThan(100)
  })

  it('finds the thanksgiving song the choir actually sang', () => {
    /*
     * "Come and see what the Lord has done" is on the thanksgiving sheet and
     * is sung, in English, from about seventy-two minutes in. If the follower
     * cannot find that one it cannot find any of them.
     */
    const around = decisions().filter((d) => d.at >= 4200 && d.at <= 4700)
    expect(around.length, 'nothing was put up during the thanksgiving').toBeGreaterThan(0)
    expect(
      around.map((d) => d.song).join(' | '),
      'the song the choir was singing was not among them'
    ).toMatch(/Come and see/i)
  })

  it('does not put a song up during the sermon', () => {
    /*
     * Twenty-five minutes of preaching, with no singing in it at all. Every
     * slide the follower would show here is a wrong slide in front of a
     * congregation, which is worse than showing nothing.
     */
    const duringSermon = decisions().filter((d) => d.at >= 2000 && d.at <= 4100)
    expect(
      duringSermon.map((d) => `${d.at}s ${d.song}`).join(', '),
      'the follower put songs up while the preacher was preaching'
    ).toBe('')
  })

  it('does not claim a song for worship that is not on the list', () => {
    /*
     * The first six minutes are congregational worship — "Oh be lifted",
     * "Elohim Adonai" — and neither is on either sheet. The right answer is
     * an empty screen.
     */
    const opening = decisions().filter((d) => d.at < 400)
    expect(
      opening.map((d) => `${d.at}s ${d.song}`).join(', '),
      'the follower matched songs nobody was singing'
    ).toBe('')
  })
})
