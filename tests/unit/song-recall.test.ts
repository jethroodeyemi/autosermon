/**
 * Why each song that was sung did or did not reach the screens.
 *
 * Twelve recorded services were replayed through the whole app, and a third of
 * the songs went up. A percentage does not say what to change, so this runs the
 * shipped follower — `SongIndex` for the words, `shouldFollow` for the line,
 * `SongEntry` for the agreement — over the lines each of those runs actually
 * heard, and asks of every song that never reached the screens how close it
 * came:
 *
 *   how many lines picked it as the best fit and passed the per-line bar,
 *   the longest unbroken run of those, which is what the shipped rule counts,
 *   and the most it ever gathered inside one agreement window, which is what
 *   the rule would count if a single interloping line did not wipe the slate.
 *
 * The gap between those last two is the cost of demanding that agreeing lines
 * be consecutive. Diagnostic: it prints, and fails only if the follower has
 * stopped working altogether.
 *
 * Skipped without the runs, which live outside the repository.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { makeId } from '../../src/shared/defaults'
import { songSlides } from '../../src/main/services/docs/songbook'
import {
  AGREE_LINES,
  AGREE_WINDOW_MS,
  SongEntry,
  SongIndex,
  shouldFollow
} from '../../src/main/services/director/songs'
import type { ServiceItem } from '../../src/shared/types'

const RUNS = '.cache/runs'
const services = existsSync(RUNS)
  ? readdirSync(RUNS)
      .filter((f) => /^suite-s\d+\.json$/.test(f))
      .map((f) => f.slice(6, -5))
      .filter((s) => existsSync(`${RUNS}/truth-${s}.json`))
      .sort()
  : []

interface Truth {
  songs: Array<{ at: number; endsAt?: number; title: string; lines?: string[] }>
}

/** The library the suite loaded for this service: its own songs, as sung. */
const libraryOf = (truth: Truth): ServiceItem[] => {
  const byTitle = new Map<string, { name: string; lines: string[] }>()
  for (const song of truth.songs) {
    const lines = (song.lines ?? []).map((l) => l.trim()).filter(Boolean)
    if (lines.length < 4) continue
    const key = song.title.toLowerCase().trim()
    const have = byTitle.get(key)
    if (!have || have.lines.length < lines.length) byTitle.set(key, { name: song.title, lines })
  }
  return [...byTitle.values()].map((s) => ({
    id: makeId(),
    kind: 'song',
    name: s.name,
    color: '#e0407a',
    slides: songSlides(s.lines, 2),
    arrangement: null,
    folderId: null,
    themeId: null,
    tags: [],
    createdAt: 0,
    updatedAt: 0
  }))
}

/** The most entries any window of `ms` holds. */
const busiest = (times: number[], ms: number): number => {
  let most = 0
  for (let i = 0; i < times.length; i += 1) {
    let n = 0
    for (let j = i; j < times.length && times[j] - times[i] <= ms; j += 1) n += 1
    if (n > most) most = n
  }
  return most
}

const describeIf = services.length ? describe : describe.skip

describeIf('where songs are lost', () => {
  it('measures how close each missed song came', () => {
    const totals = { sung: 0, entered: 0, run2: 0, window: 0, once: 0, never: 0 }
    const out: string[] = []

    for (const svc of services) {
      const truth: Truth = JSON.parse(readFileSync(`${RUNS}/truth-${svc}.json`, 'utf8'))
      const run = JSON.parse(readFileSync(`${RUNS}/suite-${svc}.json`, 'utf8')) as {
        heard?: Array<{ t: number; text: string }>
      }
      const heard = run.heard ?? []
      const items = libraryOf(truth)
      if (!items.length) continue

      const index = new SongIndex(items)
      const entry = new SongEntry()
      const entered = new Set<string>()
      /** Every line that picked this song and passed the per-line bar. */
      const good = new Map<string, number[]>()
      /** The longest unbroken run of those, the way the shipped rule counts. */
      const bestRun = new Map<string, number>()
      let runId = ''
      let runFrom = 0
      let runLen = 0
      let position: { itemId: string; slideIndex: number } | null = null

      for (const line of heard) {
        const match = index.match(line.text, position)
        if (!match) continue
        const at = line.t * 1000
        const same = match.itemId === position?.itemId
        const ok = shouldFollow(match, same, true)

        if (ok) good.set(match.itemId, [...(good.get(match.itemId) ?? []), at])
        // The shipped run: same song, inside the window, unbroken.
        if (match.itemId === runId && at - runFrom <= AGREE_WINDOW_MS && ok) runLen += 1
        else {
          runId = ok ? match.itemId : ''
          runFrom = at
          runLen = ok ? 1 : 0
        }
        if (runId) bestRun.set(runId, Math.max(bestRun.get(runId) ?? 0, runLen))

        if (same) {
          if (ok) position = { itemId: match.itemId, slideIndex: match.slideIndex }
          continue
        }
        // The arguments the director passes, not the ones that happen to be to
        // hand: it gives `fresh` and `hits`, and passing `pairs` with no `hits`
        // measured a rule the app does not run — the whole-line branch of
        // `observe` needs `hits` and so could never fire here at all.
        if (!entry.observe(match.itemId, at, ok, match.fresh, match.cover, match.hits)) continue
        entered.add(match.itemId)
        position = { itemId: match.itemId, slideIndex: match.slideIndex }
      }

      const missed: string[] = []
      for (const item of items) {
        totals.sung += 1
        if (entered.has(item.id)) {
          totals.entered += 1
          continue
        }
        const hits = good.get(item.id) ?? []
        const inWindow = busiest(hits, AGREE_WINDOW_MS)
        const run = bestRun.get(item.id) ?? 0
        if (inWindow >= AGREE_LINES) {
          totals.window += 1
          missed.push(`window ${inWindow}, run ${run}: ${item.name}`)
        } else if (inWindow === 2) {
          totals.run2 += 1
          missed.push(`window 2, run ${run}: ${item.name}`)
        } else if (inWindow === 1) {
          totals.once += 1
        } else {
          totals.never += 1
        }
      }
      out.push(
        `${svc}: ${entered.size}/${items.length} entered` + (missed.length ? `\n    ${missed.join('\n    ')}` : '')
      )
    }

    console.log(out.join('\n'))
    console.log(
      `\nover ${services.length} services: ${totals.sung} songs in the library\n` +
        `  reached the screens                        : ${totals.entered}\n` +
        `  ${AGREE_LINES}+ good lines in a window, but not in a row : ${totals.window}\n` +
        `  only 2 good lines in any window            : ${totals.run2}\n` +
        `  one good line ever                         : ${totals.once}\n` +
        `  never passed the per-line bar at all       : ${totals.never}`
    )
    expect(totals.entered, 'the follower entered no song at all across every service').toBeGreaterThan(0)
  })
})
