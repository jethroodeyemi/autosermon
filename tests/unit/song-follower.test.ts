import { describe, expect, it } from 'vitest'
import type { Slide } from '../../src/shared/types'
import { SongFollower } from '../../src/main/services/director/song-follower'
import type { HeardKey } from '../../src/main/services/director/song-tracker'
import { lyricKeys } from '../../src/main/services/director/songs'

const slide = (text: string): Slide => ({ id: text, layers: [{ kind: 'text', text }] }) as unknown as Slide

/** A line's words as sung: from `at`, a word that counts every `pace` seconds. */
const sung = (text: string, at: number, pace = 0.53): HeardKey[] => lyricKeys(text).map((key, i) => ({ key, at: at + i * pace }))

/** Seconds a sung line takes on the services' truth: 3.2 s and 0.53 s a word that counts. */
const lineLength = (text: string): number => 3.2 + 0.53 * lyricKeys(text).length

/**
 * The room sings `lines` from `at`, one after another at the truth's pace,
 * each line's words reaching the follower `late` seconds after they were sung,
 * and the follower is asked every quarter second, as the director asks it.
 * Returns every slide it put up, and when.
 */
const singThrough = (
  f: SongFollower,
  lines: string[],
  at: number,
  shown: number,
  options: { late?: number; singing?: boolean } = {}
): { moves: Array<{ at: number; to: number }>; shown: number; end: number } => {
  const late = options.late ?? 1.5
  const words: HeardKey[] = []
  let t = at
  for (const line of lines) {
    words.push(...sung(line, t))
    t += lineLength(line)
  }
  const moves: Array<{ at: number; to: number }> = []
  let next = 0
  for (let now = at; now <= t + 0.01; now += 0.25) {
    const arrived: HeardKey[] = []
    while (next < words.length && words[next].at + late <= now) arrived.push(words[next++])
    if (arrived.length) f.settle(arrived)
    const to = f.target(now, options.singing ?? true, shown)
    if (to !== null && to !== shown) {
      shown = to
      moves.push({ at: now, to })
    }
  }
  return { moves, shown, end: t }
}

const hymn = [
  slide('Amazing grace how sweet the sound\nThat saved a wretch like me'),
  slide('I once was lost but now am found\nWas blind but now I see'),
  slide('Twas grace that taught my heart to fear\nAnd grace my fears relieved'),
  slide('How precious did that grace appear\nThe hour I first believed')
]
const lines = (s: number): string[] => (hymn[s].layers[0] as unknown as { text: string }).text.split('\n')

describe('SongFollower', () => {
  it('puts the next slide up while the room is still on the slide’s last line', () => {
    const f = new SongFollower('h', hymn, 0)
    const first = lines(0)
    const { moves } = singThrough(f, [...first, ...lines(1)], 0, 0)
    const lastLineStarts = lineLength(first[0])
    const nextSlideStarts = lastLineStarts + lineLength(first[1])
    const up = moves.find((m) => m.to === 1)
    expect(up).toBeDefined()
    // Not before the last line has begun, and before the next slide's first line does.
    expect(up!.at).toBeGreaterThan(lastLineStarts)
    expect(up!.at).toBeLessThan(nextSlideStarts)
    expect(moves[0].to).toBe(1)
  })

  /*
   * On the services' truth the file's next slide is the room's way 71-74% of the
   * time, so on the file alone a slide goes up as its first line begins (the
   * words reach the follower 1.5 s late here), not on a guess a line ahead.
   */
  it('goes through a hymn sung in its order one slide at a time, each as its first line begins', () => {
    const f = new SongFollower('h', hymn, 0)
    const all = [0, 1, 2, 3].flatMap(lines)
    const { moves } = singThrough(f, all, 0, 0)
    expect(moves.map((m) => m.to)).toEqual([1, 2, 3])
    let starts = 0
    all.forEach((line, i) => {
      if (i > 0 && i % 2 === 0) {
        const move = moves[i / 2 - 1]
        // Not before the slide before's last line began, and within a second of its own first line.
        expect(move.at).toBeGreaterThan(starts - lineLength(all[i - 1]))
        expect(move.at).toBeLessThan(starts + 1)
      }
      starts += lineLength(line)
    })
  })

  it('does not move on a stray word of another slide', () => {
    const f = new SongFollower('h', hymn, 0)
    f.settle(sung('Amazing grace how sweet', 0))
    f.settle([{ key: lyricKeys('believed')[0], at: 2.4 }])
    for (let now = 0; now <= 4; now += 0.25) expect(f.target(now, true, 0)).toBeNull()
  })

  it('follows the room back to a slide it sang before', () => {
    const f = new SongFollower('h', hymn, 0)
    const { shown, end } = singThrough(f, [...lines(0), ...lines(1)], 0, 0)
    expect(shown).toBe(1)
    // The room goes back to the first slide instead of on: it follows, within that slide's first line.
    const back = singThrough(f, lines(0), end, shown)
    const first = back.moves.find((m) => m.to === 0)
    expect(first).toBeDefined()
    expect(first!.at).toBeLessThan(end + lineLength(lines(0)[0]))
  })

  /* A way taken once was the room's way again 60% of the time on the services' truth, twice the same 79%. */
  it('learns where the room goes from a slide, and puts that slide up ahead once the room has gone that way twice', () => {
    const chorus = slide('Mighty God Your name is great\nMighty God forever reign')
    const verse = slide('You have conquered every foe\nJesus Jesus overcome')
    const bridge = slide('Sing hallelujah to the King\nShout hosanna everything')
    const f = new SongFollower('m', [chorus, verse, bridge], 0)
    const text = (s: Slide): string[] => (s.layers[0] as unknown as { text: string }).text.split('\n')
    // Chorus and verse three times, then the chorus: the third time the verse ends, the room's own way back to the
    // chorus goes up on the verse's last line, ahead of the file's bridge and before the chorus is sung.
    const sing = [chorus, verse, chorus, verse, chorus, verse, chorus].flatMap(text)
    const { moves } = singThrough(f, sing, 0, 0)
    const at = (line: number): number => sing.slice(0, line).reduce((t, l) => t + lineLength(l), 0)
    const next = moves.find((m) => m.at > at(10) && m.to !== 1)
    expect(next?.to).toBe(0)
    expect(next!.at).toBeGreaterThan(at(11))
    expect(next!.at).toBeLessThan(at(12))
    // The first time, the file's bridge may go up as the verse ends; once the room has shown its way, never again.
    expect(moves.some((m) => m.to === 2 && m.at > at(6))).toBe(false)
  })

  it('takes the way on the room took at two earlier services, back to the chorus ahead of the file’s next slide', () => {
    const verse1 = slide('Morning breaks across the valley\nLanterns fade along the shore')
    const chorus = slide('Carry me over the water\nCarry me home to the door')
    const verse2 = slide('Rivers bend around the mountain\nEchoes travel ever more')
    const bridge = slide('Open the gates of the city\nBanners are raised on the tower')
    const text = (s: Slide): string[] => (s.layers[0] as unknown as { text: string }).text.split('\n')
    const sing = [...text(verse1), ...text(chorus), ...text(verse2), ...text(chorus)]
    const chorusAgain = sing.slice(0, 6).reduce((t, line) => t + lineLength(line), 0)
    // Without memory the file's bridge is next after verse 2; with it, the chorus.
    const fresh = new SongFollower('r', [verse1, chorus, verse2, bridge], 0)
    const before = singThrough(fresh, sing, 0, 0).moves.filter((m) => m.at > chorusAgain - 6)
    const f = new SongFollower('r', [verse1, chorus, verse2, bridge], 0)
    // Two services that sang it verse, chorus, verse, chorus, bridge, chorus (one alone is not yet sure).
    f.remember([
      [0, 1, 2, 1, 3, 1],
      [0, 1, 2, 1, 3, 1]
    ])
    const { moves } = singThrough(f, sing, 0, 0)
    // The first move after verse 2 began is back to the chorus, before the chorus is sung again.
    const verse2At = sing.slice(0, 4).reduce((t, line) => t + lineLength(line), 0)
    const next = moves.find((m) => m.at > verse2At && m.to !== 2)
    expect(next?.to).toBe(1)
    expect(next!.at).toBeLessThan(chorusAgain)
    // Without the memory it went on to the file's bridge.
    expect(before.find((m) => m.at > verse2At && m.to !== 2)?.to).toBe(3)
  })

  /*
   * A way off the file's order taken once was taken again 29% of the time on 21
   * services' truth, the file's next 48%: once is no habit yet.
   */
  it('goes on to the file’s next slide where the room left the file’s order only once before, on its first words', () => {
    const verse = slide('Morning breaks across the valley\nLanterns fade along the shore')
    const chorus = slide('Carry me over the water\nCarry me home to the door')
    const bridge = slide('Open the gates of the city\nBanners are raised on the tower')
    const text = (s: Slide): string[] => (s.layers[0] as unknown as { text: string }).text.split('\n')
    // The room sings the verse, the bridge (off the file's order), the verse again, then the file's chorus.
    const sing = [verse, bridge, verse, chorus].flatMap(text)
    const at = (line: number): number => sing.slice(0, line).reduce((t, l) => t + lineLength(l), 0)
    // Words as common as "you" and "Lord" (a share of all lyrics each), heard 2 s after they were sung.
    const shares = new Map(sing.flatMap(lyricKeys).map((key) => [key, 0.01]))
    const { moves } = singThrough(new SongFollower('o', [verse, chorus, bridge], 0, shares), sing, 0, 0, { late: 2 })
    // The chorus goes up at the first quarter second after its first word arrives; the bridge taken once does not hold it back.
    const up = moves.find((m) => m.at > at(5) && m.to === 1)
    expect(up).toBeDefined()
    expect(up!.at).toBeLessThanOrEqual(at(6) + 2 + 0.25)
    expect(moves.some((m) => m.to === 2 && m.at > at(4) && m.at < up!.at)).toBe(false)
  })

  it('hands back the order the room sang the slides in', () => {
    const f = new SongFollower('h', hymn, 0)
    singThrough(f, [0, 1, 2].flatMap(lines), 0, 0)
    // Words settle as final once they are older than FINAL_LEAST seconds: ask once more well after.
    f.target(200, false, 2)
    expect(f.order().slice(0, 3)).toEqual([0, 1, 2])
  })

  it('holds the slide while nobody sings', () => {
    const f = new SongFollower('h', hymn, 0)
    f.settle(sung('Amazing grace how sweet the sound', 0))
    for (let now = 0; now <= 30; now += 0.25) expect(f.target(now, now < 4, 0)).toBeNull()
  })

  it('takes slides with the same words as one, and never moves between copies', () => {
    const same = 'Forever and ever\nOur God You are good'
    const f = new SongFollower('f', [slide(same), slide(same), slide('Who is on the Lord’s side\nWho will serve the King')], 0)
    expect(f.sigOf[0]).toBe(f.sigOf[1])
    const { moves } = singThrough(f, same.split('\n'), 0, 0)
    expect(moves.every((m) => m.to !== 1)).toBe(true)
  })

  it('counts a common word for less than a rare one', () => {
    const song = [slide('You are holy\nYou are worthy'), slide('Lion of Judah\nLord of glory')]
    const shares = new Map<string, number>([
      [lyricKeys('lord')[0], 0.05],
      [lyricKeys('judah')[0], 0.0004]
    ])
    // After a word of the first slide, one rare word of the second moves the place there; one common word does not.
    const heard = (word: string): number => {
      const f = new SongFollower('l', song, 0, shares)
      f.settle([...sung('You are holy', 0), { key: lyricKeys(word)[0], at: 1.6 }])
      f.target(2.5, true, 0)
      return f.estimate()!.slide
    }
    expect(heard('judah')).toBe(1)
    expect(heard('lord')).toBe(0)
  })

  /*
   * After a song the room sings on (another song, a chorus not in the file) and
   * single words of it come through; on 8 services, 41 slides of 186 put up
   * while nobody sang came 20 s or more after three of the song's words were
   * last heard in order. A misheard or an extra word must not break a line.
   */
  it('knows how long the room has gone without three of the song’s words in order', () => {
    const f = new SongFollower('h', hymn, 0)
    const { end } = singThrough(f, lines(0), 0, 0)
    expect(f.unsungFor(end)).toBeLessThan(5)
    // Thirty seconds of the hymn's words one at a time, never three in its order.
    const scattered = ['found', 'grace', 'hour', 'sweet', 'blind', 'fear', 'wretch', 'appear', 'lost', 'relieved', 'saved', 'believed']
    for (let k = 0; k < 20; k += 1) f.settle([{ key: lyricKeys(scattered[k % scattered.length])[0], at: end + 1.5 * k }])
    expect(f.unsungFor(end + 30)).toBeGreaterThan(28)
    // A line with one word misheard counts, and so does one with a word too many.
    f.settle(sung('Twas grace that bought my heart to fear', end + 31))
    expect(f.unsungFor(end + 36)).toBeLessThan(5)
    for (let k = 0; k < 20; k += 1) f.settle([{ key: lyricKeys(scattered[k % scattered.length])[0], at: end + 37 + 1.5 * k }])
    expect(f.unsungFor(end + 67)).toBeGreaterThan(28)
    f.settle(sung('And grace my deepest fears relieved', end + 68))
    expect(f.unsungFor(end + 72)).toBeLessThan(5)
  })

  it('hears three words in order across a line’s held end, and across the turn to the next slide', () => {
    // "... am found", the held end, then "Was blind": three words that count, in order, only across the hold.
    const f = new SongFollower('h', hymn, 0)
    f.target(0, true, 0)
    f.settle(sung('am found', 10))
    f.settle(sung('Was blind', 15))
    // Asked long after, when the place has committed past the first words and let them go.
    f.target(40, true, 1)
    expect(f.unsungFor(40)).toBeCloseTo(25, 1)
    // "... wretch like" and the next slide's "I once was lost": three in order only across the turn.
    const g = new SongFollower('h', hymn, 0)
    g.target(0, true, 0)
    g.settle(sung('wretch like', 10))
    g.settle(sung('I once was lost', 14))
    g.target(40, true, 1)
    expect(g.unsungFor(40)).toBeLessThan(26.5)
  })
  /*
   * On 19 services, look-ahead moves made 20 s or more after the room last sang
   * three of the song's words in order were sung 8 times, wrong 3 and unsung 28:
   * once the song has stopped, single words of it in the talk move nothing.
   */
  it('holds the slide up once the room has sung none of the song for a while, whatever single words of it the talk shares', () => {
    const song = [
      slide('Morning breaks across the valley\nLanterns fade along the shore'),
      slide('Carry me over the water\nCarry me home to the door'),
      slide('Rivers bend around the mountain\nEchoes travel ever more'),
      slide('Open the gates of the city\nBanners are raised on the tower'),
      slide('Silver rain on fields of barley\nHarvest songs from every door')
    ]
    const text = (s: Slide): string[] => (s.layers[0] as unknown as { text: string }).text.split('\n')
    const f = new SongFollower('s', song, 0)
    const { shown, end } = singThrough(f, [...text(song[0]), ...text(song[1])], 0, 0)
    // Then talk, a word of the song's later slides every few seconds, never three in its order.
    const talk = ['tower', 'barley', 'gates', 'harvest', 'raised', 'silver', 'city', 'songs', 'banners', 'rain']
    const words = talk.flatMap((w, i) => lyricKeys(w).map((key) => ({ key, at: end + 20 + i * 3 })))
    let up = shown
    let next = 0
    for (let now = end; now <= end + 60; now += 0.25) {
      const arrived: HeardKey[] = []
      while (next < words.length && words[next].at + 1.5 <= now) arrived.push(words[next++])
      if (arrived.length) f.settle(arrived)
      const to = f.target(now, true, up)
      if (to !== null && to !== up) {
        expect(now).toBeLessThan(end + 5)
        up = to
      }
    }
  })
})
