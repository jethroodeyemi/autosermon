/**
 * What it takes to put a song on the screens, measured on two real services
 * that pull in opposite directions.
 *
 * In one, the congregation sang songs that were on no sheet the church had
 * loaded, so every match the follower could make was wrong by construction —
 * and single word-pairs at full confidence would have put three different
 * wrong songs up. That service is why the bar was once raised to three
 * consecutive pairs in a single line.
 *
 * In the other, the songs *were* loaded, and that bar threw almost all of them
 * away: "Your Glory Is Tangible" matched at a hundred confidence on one pair
 * and again on two, and one slide went up in an hour and a half.
 *
 * A rule tuned on either alone is tuned on an accident of that morning. This
 * runs the shipped rule — `shouldFollow` for the line, `SongEntry` for the
 * agreement — over both at once, from the words the app actually heard.
 *
 * Skipped without the recordings, which live outside the repository.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeId } from '../../src/shared/defaults'
import { pdfText } from '../../src/main/services/docs/pdf-text'
import { songSlides, songbookFromText } from '../../src/main/services/docs/songbook'
import { SongEntry, SongIndex, shouldFollow } from '../../src/main/services/director/songs'
import type { ServiceItem } from '../../src/shared/types'

/** A service's own songs, as the library the church would have loaded. */
const libraryFromTruth = (truthFile: string): ServiceItem[] => {
  const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
  const byTitle = new Map<string, string[]>()
  for (const song of truth.songs as Array<{ title: string; lines?: string[] }>) {
    const lines = (song.lines ?? []).map((l) => l.trim()).filter(Boolean)
    if (lines.length < 4) continue
    const key = song.title.toLowerCase().trim()
    if (!byTitle.has(key) || byTitle.get(key)!.length < lines.length) byTitle.set(key, lines)
  }
  return [...byTitle.entries()].map(([name, lines]) => ({
    id: makeId(),
    kind: 'song',
    name,
    color: '#e0407a',
    slides: songSlides(lines, 2),
    arrangement: null,
    folderId: null,
    themeId: null,
    tags: [],
    createdAt: 0,
    updatedAt: 0
  }))
}

/** The church's own sheets, which is what it had actually loaded that morning. */
const libraryFromSheets = (): ServiceItem[] => {
  const fixtures = join(__dirname, 'fixtures')
  return ['songs-first-service.pdf', 'thanksgiving-first-service.pdf'].flatMap(
    (name) => songbookFromText(pdfText(new Uint8Array(readFileSync(join(fixtures, name)))).text, name, 2, []).items
  )
}

/** Lines the app heard, from a suite run or a sweep. */
const heardFrom = (file: string): Array<{ t: number; text: string }> => {
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  if (Array.isArray(raw.heard)) return raw.heard
  if (Array.isArray(raw.chunks)) return raw.chunks.map((c: { at: number; text: string }) => ({ t: c.at, text: c.text }))
  return []
}

/**
 * The songs the director would have put up, running its own rule.
 *
 * Mirrors the `praise`/`thanksgiving` branch: the per-line bar decides whether
 * a line is worth counting, and every match is reported to the agreement rule
 * so a line pointing elsewhere interrupts a run rather than being invisible
 * to it.
 */
const wouldEnter = (items: ServiceItem[], heard: Array<{ t: number; text: string }>): string[] => {
  const index = new SongIndex(items)
  const entry = new SongEntry()
  const entered: string[] = []
  let position: { itemId: string; slideIndex: number } | null = null
  for (const line of heard) {
    const match = index.match(line.text, position ?? undefined)
    if (!match) continue
    const same = match.itemId === position?.itemId
    const good = shouldFollow(match, same, true)
    if (same) {
      if (good) position = { itemId: match.itemId, slideIndex: match.slideIndex }
      continue
    }
    // As the director calls it: `fresh` and `hits`, not `pairs` and nothing.
    if (!entry.observe(match.itemId, line.t * 1000, good, match.fresh, match.cover, match.hits)) continue
    entered.push(items.find((i) => i.id === match.itemId)?.name ?? '?')
    position = { itemId: match.itemId, slideIndex: match.slideIndex }
  }
  return [...new Set(entered)]
}

const LOADED = { truth: '.cache/runs/truth-s02.json', heard: '.cache/runs/suite-s02.json' }
const UNLOADED = { heard: '.cache/runs/sweep-svc1.json' }
const ready = existsSync(LOADED.truth) && existsSync(LOADED.heard) && existsSync(UNLOADED.heard)
const describeIf = ready ? describe : describe.skip

describeIf('what it takes to enter a song', () => {
  it('finds the songs a church had loaded', () => {
    const items = libraryFromTruth(LOADED.truth)
    const got = wouldEnter(items, heardFrom(LOADED.heard))
    console.log(`loaded service entered: [${got.join(', ')}]`)

    /*
     * Sung in the first seven minutes of this service, and all four loaded.
     *
     * Two of them reach the screens, and the two that do not are the reason
     * this number is two rather than four. "Your Glory Is Tangible" was heard
     * at full confidence on one word pair and again on two — which is exactly
     * what a collision looks like, and what the congregation singing off the
     * sheet below produces. Measured over ten services, the rule that shows
     * this service a third song also shows that congregation a song nobody
     * sang. The bar here is what the shipped rule actually achieves; raising
     * it means finding evidence that separates those two cases, not lowering
     * `AGREE_PAIRS`.
     */
    const sung = ['iba o', 'your glory is tangible', 'yahweh', 'reckless love']
    const found = sung.filter((title) => got.some((name) => name.includes(title)))
    expect(
      found.length,
      `only ${found.length} of ${sung.length} loaded songs reached the screens: [${got.join(', ')}]`
    ).toBeGreaterThanOrEqual(2)
  })

  it('shows nothing to a congregation singing off the sheet', () => {
    /*
     * The first six minutes of a service whose opening worship — "Oh be
     * lifted", "Elohim Adonai" — is on neither of the church's two sheets.
     * Every match here is a collision, and the right number of slides is none.
     */
    const items = libraryFromSheets()
    const early = heardFrom(UNLOADED.heard).filter((l) => l.t < 400)
    expect(
      wouldEnter(items, early),
      'a song was invented for a congregation singing off the sheet'
    ).toHaveLength(0)
  })
})
