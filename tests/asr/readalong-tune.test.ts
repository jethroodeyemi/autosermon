/**
 * The reading follower (src/main/services/bible/read-along.ts) replayed alone
 * on what it heard in director-pass runs, so a change to it is tried on every
 * recorded reading in seconds rather than a replay of every service.
 *
 *   READALONG=1 .cache/campaign/verses-pass.sh <tag> <ids...>   (records "read" and "heard" rows)
 *   TAG=<tag> npx vitest run --config tests/asr/vitest.asr.config.ts tests/asr/readalong-tune.test.ts
 *
 * WORDS=1 prints the settled words heard after each passage went up, with the
 * moves among them; MISSES=1 flags verses read that were not followed (see
 * below); ONLY=<id> keeps one service.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'vitest'
import { ReadAlong, readingWord, readingWords } from '../../src/main/services/bible/read-along'

const TAG = process.env.TAG ?? 'ra2'
const WORDS = process.env.WORDS === '1'
const ONLY = process.env.ONLY ?? ''
/** As director-pass: a verse nobody moves comes down after the clear time. */
const HOLD_S = 120

interface Row {
  at: number
  k: string
  why?: string
  ref?: string | null
  range?: string
  bookIndex?: number
  chapter?: number
  first?: number
  last?: number
  id?: string
  final?: boolean
  text?: string
}

const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/**
 * MISSES=1: after each passage, the verses of it (and the two after it) whose
 * words were heard in order while it was up — most of the verse's content
 * words, within a stretch twice its length — that the follower never put up,
 * and the moves to verses nobody read. A ruler for recall, rougher than the
 * follower itself; read the WORDS=1 lines of any it flags.
 */
const MISSES = process.env.MISSES === '1'
const LIGHT = new Set(
  (
    'the and of to a an in that he she i it his her is for unto be shall with they not you thou thee ye him them my me your thy ' +
    'all was which but as on are have this will by from so at there their we our us or if when then what were had hath did do ' +
    'said say says saith also no one up out into upon who whom'
  )
    .split(' ')
    .map(readingWord)
)
const content = (words: string[]): string[] => words.filter((w) => !LIGHT.has(w))
/** The most of `verse` heard in order in any stretch of `heard` twice its length. */
const heardShare = (verse: string[], heard: string[]): number => {
  const n = verse.length
  if (n === 0) return 0
  let best = 0
  for (let start = 0; start < Math.max(1, heard.length - n + 1); start += 1) {
    const part = heard.slice(start, start + 2 * n)
    let prev = new Array<number>(part.length + 1).fill(0)
    for (let i = 1; i <= n; i += 1) {
      const cur = new Array<number>(part.length + 1).fill(0)
      for (let j = 1; j <= part.length; j += 1) cur[j] = verse[i - 1] === part[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!)
      prev = cur
    }
    best = Math.max(best, prev[part.length]!)
  }
  return best / n
}

test('read-along on the recorded readings', () => {
  const kjv = JSON.parse(readFileSync('.cache/profiles/dev/bibles/KJV.json', 'utf8')) as {
    books: Array<{ index: number; name: string }>
    verses: Array<{ b: number; c: number; v: number; t: string }>
  }
  const bookName = new Map(kjv.books.map((b) => [b.index, b.name]))
  const chapters = new Map<string, Array<{ verse: number; text: string }>>()
  for (const row of kjv.verses) {
    const key = `${row.b}:${row.c}`
    if (!chapters.has(key)) chapters.set(key, [])
    chapters.get(key)!.push({ verse: row.v, text: row.t })
  }
  const counts = { end: 0, next: 0, jump: 0 }
  for (const id of readdirSync('.cache/campaign').sort()) {
    if (ONLY && id !== ONLY) continue
    const file = `.cache/campaign/${id}/shows-${TAG}.jsonl`
    if (!existsSync(file)) continue
    const rows = readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Row)
    const out: string[] = []
    let follower: ReadAlong | null = null
    let name = ''
    let since = 0
    /** The line that put the verse up comes next, and its words are before it (ReadAlong.skip). */
    let fresh = false
    /** MISSES: the passage up, what was said while it was, and where the follower went. */
    let passage: { verses: Array<{ verse: number; text: string }>; first: number; last: number } | null = null
    const passageSaid = new Map<string, string>()
    const passageMoved = new Set<number>()
    const flush = (): void => {
      if (!MISSES || !passage) return
      const heard = [...passageSaid.values()].flatMap((t) => content(readingWords(t)))
      const flagged: string[] = []
      for (const v of passage.verses) {
        if (v.verse <= passage.first || v.verse > passage.last + 2) continue
        const words = content(readingWords(v.text))
        const share = heardShare(words, heard)
        const read = share >= 0.6 && share * words.length >= 4
        if (read && !passageMoved.has(v.verse)) flagged.push(`MISS ${v.verse} (${Math.round(share * 100)}%)`)
        if (!read && passageMoved.has(v.verse)) flagged.push(`UNREAD MOVE ${v.verse} (${Math.round(share * 100)}%)`)
      }
      if (flagged.length) out.push(`               ${flagged.join(', ')}`)
      passage = null
      passageSaid.clear()
      passageMoved.clear()
    }
    for (const r of rows) {
      if (r.k === 'read' && r.why === 'shown' && r.bookIndex !== undefined) {
        flush()
        const verses = chapters.get(`${r.bookIndex}:${r.chapter}`) ?? []
        follower = new ReadAlong(verses, { first: r.first!, last: r.last! }, r.first!)
        passage = { verses, first: r.first!, last: r.last! }
        name = `${bookName.get(r.bookIndex)} ${r.chapter}`
        since = r.at
        fresh = true
        out.push(`${mmss(r.at).padStart(6)} shown   ${name}:${r.first}  [${r.range}]`)
        continue
      }
      if (r.k !== 'heard' || !follower) continue
      if (fresh) {
        fresh = false
        follower.skip(r.id!, r.text!)
        continue
      }
      if (r.at - since > HOLD_S) {
        flush()
        follower = null
        continue
      }
      const move = follower.hear(r.id!, r.text!, r.final!, r.at * 1000)
      if (WORDS && r.final) out.push(`          ${mmss(r.at)}  ${r.text!.slice(-140)}`)
      if (MISSES && r.final) passageSaid.set(r.id!, r.text!)
      if (!move) continue
      since = r.at
      counts[move.why] += 1
      if (MISSES) passageMoved.add(move.verse)
      out.push(
        `${mmss(r.at).padStart(6)} ${move.why.padEnd(7)} ${name}:${move.verse}${r.final ? '' : ' (unsettled)'}  | ${r.text!.slice(-100)}`
      )
    }
    flush()
    console.log(`######## ${id}\n${out.join('\n')}`)
  }
  console.log(`moves: ${counts.end} end, ${counts.next} next, ${counts.jump} jump`)
})
