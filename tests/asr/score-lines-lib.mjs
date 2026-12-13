/**
 * score-lines.mjs as a function, for replays that score many runs in one
 * process (song-lab.mjs): the same rules, line for line.
 */
const { slideSignature } = await import('../../src/main/services/director/song-tracker.ts')
const { loadSongs } = await import('./sung-lines-lib.mjs')

const loaded = new Map()
const songsOf = (file) => {
  if (!loaded.has(file)) loaded.set(file, loadSongs(file))
  return loaded.get(file)
}
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1] : null)

export const scoreLines = (truth, showRows) => {
  const library = new Map(songsOf(truth.library).map((s) => [s.id, s]))
  const lineSig = (keys) => slideSignature([keys])
  /** Per song: per file slide, the lines it prints, as signatures. */
  const printed = new Map()
  const printedBy = (itemId, slide) => {
    if (!printed.has(itemId)) {
      const song = library.get(itemId)
      const per = []
      for (const l of song?.lines ?? []) {
        per[l.slide] ??= new Set()
        const s = lineSig(l.keys)
        if (s) per[l.slide].add(s)
      }
      printed.set(itemId, per)
    }
    return printed.get(itemId)[slide] ?? new Set()
  }
  const sigOf = (itemId, slide, line) => {
    const l = library.get(itemId)?.lines.find((x) => x.slide === slide && x.line === line)
    return l ? lineSig(l.keys) : ''
  }

  const shows = showRows.filter((r) => r.k === 'show' || r.k === 'clear')
  /** The screens at second t: { itemId, slide, since } or null. */
  const screenAt = (t) => {
    let up = null
    for (const s of shows) {
      if (s.at > t) break
      if (s.k !== 'show') up = null
      else if (!up || up.itemId !== s.itemId || !samePrint(up, s)) up = { itemId: s.itemId, slide: s.slide, since: s.at }
    }
    return up
  }
  const samePrint = (a, b) => {
    if (a.slide === b.slide) return true
    const x = printedBy(a.itemId, a.slide)
    const y = printedBy(b.itemId, b.slide)
    return x.size === y.size && [...x].every((s) => y.has(s))
  }
  const shows1 = (up, itemId, sig) => up !== null && up.itemId === itemId && printedBy(itemId, up.slide).has(sig)

  const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
  const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1] : null)
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-')

  const lines = []
  const time = { right: 0, next: 0, otherWords: 0, otherSong: 0, nothing: 0 }
  for (const song of truth.songs) {
    const sung = song.lines
      .map((l) => ({ ...l, sig: sigOf(song.itemId, l.slide, l.line) }))
      .filter((l) => l.sig)
      .sort((a, b) => a.from - b.from)
    sung.forEach((l, i) => {
      const before = sung[i - 1]
      const end = Math.max(l.to, l.from + 1.5) + 1
      const atStart = screenAt(l.from)
      let up = shows1(atStart, song.itemId, l.sig) ? atStart.since : null
      if (up === null)
        for (const s of shows) {
          if (s.at <= l.from) continue
          if (s.at > end) break
          if (s.k === 'show' && s.itemId === song.itemId && printedBy(song.itemId, s.slide).has(l.sig)) {
            up = s.at
            break
          }
        }
      const verdict = up === null ? 'missed' : up <= l.from ? 'ready' : up <= l.from + 2 ? 'late' : 'late 2'
      // A change: the line was not on the screens while the line before it was sung.
      const change = !before || before.sig !== l.sig ? !shows1(screenAt(Math.max(before?.from ?? l.from - 1, l.from - 3)), song.itemId, l.sig) : false
      lines.push({ song: song.name, slide: l.slide, line: l.line, from: l.from, to: l.to, up, verdict, change, lag: up === null ? null : Math.round((up - l.from) * 10) / 10 })
    })
    // Second by second while a known line is being sung.
    for (let i = 0; i < sung.length; i += 1) {
      const l = sung[i]
      const next = sung[i + 1]
      const until = Math.min(next ? next.from : Infinity, l.to + 2)
      for (let t = l.from; t < until; t += 0.5) {
        const up = screenAt(t)
        if (!up) time.nothing += 0.5
        else if (up.itemId !== song.itemId) time.otherSong += 0.5
        else if (shows1(up, song.itemId, l.sig)) time.right += 0.5
        else if (next && next.from - t <= 4 && shows1(up, song.itemId, next.sig)) time.next += 0.5
        else time.otherWords += 0.5
      }
    }
  }

  /* A > B > A inside ten seconds. */
  const slideShows = shows.filter((s) => s.k === 'show')
  const changes = slideShows.filter((s, i) => i === 0 || s.itemId !== slideShows[i - 1].itemId || !samePrint(s, slideShows[i - 1]))
  const sungIn = (itemId, from, to) =>
    truth.songs.filter((s) => s.itemId === itemId).flatMap((s) => s.lines.filter((l) => l.from <= to && l.to + 2 >= from).map((l) => sigOf(itemId, l.slide, l.line)))
  let flicker = 0
  let unjudged = 0
  let backAndForth = 0
  const flickers = []
  for (let i = 2; i < changes.length; i += 1) {
    const [a, b, c] = [changes[i - 2], changes[i - 1], changes[i]]
    if (a.itemId !== c.itemId || !samePrint(a, c) || c.at - a.at > 10) continue
    backAndForth += 1
    const heard = sungIn(b.itemId, b.at - 3, c.at + 1)
    if (!heard.length) unjudged += 1
    else if (!heard.some((s) => printedBy(b.itemId, b.slide).has(s))) {
      flicker += 1
      flickers.push({ at: b.at, song: b.itemId, from: a.slide, to: b.slide, back: c.at })
    }
  }

  /*
   * Each slide put up, judged by what the room sang while it was up (lines of that song):
   * wrongUp, only other slides' lines; silentUp, no known line at all. A slide put up on the
   * last line of the one before counts as sung once the room reaches it.
   */
  let wrongUp = 0
  let silentUp = 0
  const wrongs = []
  const ups = []
  const showsAndClears = shows
  for (let i = 0; i < changes.length; i += 1) {
    const c = changes[i]
    const after = showsAndClears.find((s) => s.at > c.at && (s.k !== 'show' || s.itemId !== c.itemId || !samePrint(s, c)))
    const until = after ? after.at : c.at + 10
    const heard = truth.songs
      .filter((s) => s.itemId === c.itemId)
      .flatMap((s) => s.lines.filter((l) => l.from < until && l.to > c.at).map((l) => sigOf(c.itemId, l.slide, l.line)))
      .filter(Boolean)
    if (!heard.length) {
      silentUp += 1
      ups.push({ at: c.at, until, itemId: c.itemId, slide: c.slide, status: 'silent' })
    } else if (!heard.some((sig) => printedBy(c.itemId, c.slide).has(sig))) {
      wrongUp += 1
      wrongs.push({ at: c.at, until, itemId: c.itemId, slide: c.slide })
      ups.push({ at: c.at, until, itemId: c.itemId, slide: c.slide, status: 'wrong' })
    } else ups.push({ at: c.at, until, itemId: c.itemId, slide: c.slide, status: 'sung' })
  }

  // Entering each song: from its first line sung to its first slide up.
  const entries = []
  for (const song of truth.songs) {
    const first = song.lines[0]?.from
    if (first === undefined) continue
    const last = song.lines[song.lines.length - 1].to
    const shown = shows.find((s) => s.k === 'show' && s.itemId === song.itemId && s.at >= first - 30 && s.at <= last)
    entries.push({ song: song.name, first, up: shown ? shown.at : null, lag: shown ? Math.round((shown.at - first) * 10) / 10 : null })
  }
  const entryLags = entries.filter((e) => e.lag !== null).map((e) => e.lag)

  const count = (list, v) => list.filter((m) => m.verdict === v).length
  const moved = lines.filter((l) => l.change)
  const total = Object.values(time).reduce((a, b) => a + b, 0)
  const summary = {
    lines: lines.length,
    ready: count(lines, 'ready'),
    late: count(lines, 'late'),
    late2: count(lines, 'late 2'),
    missed: count(lines, 'missed'),
    changes: moved.length,
    changesReady: count(moved, 'ready'),
    changesLate: count(moved, 'late'),
    changesLate2: count(moved, 'late 2'),
    changesMissed: count(moved, 'missed'),
    changeLag: median(moved.filter((l) => l.lag !== null).map((l) => l.lag)),
    seconds: total,
    ...time,
    flicker,
    wrongUp,
    silentUp,
    unjudged,
    backAndForth,
    screenChanges: changes.length,
    songs: entries.length,
    entered: entryLags.length,
    medianEntry: median(entryLags)
  }
  return { summary, lines, entries, flickers, wrongs, ups }
}
