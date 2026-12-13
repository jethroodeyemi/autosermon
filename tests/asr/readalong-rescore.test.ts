/**
 * The reading follower (bible/read-along.ts) as it is now, on the words a
 * verse-pass.sh replay handed it (8 Dec night): every `read` move of the
 * replay's rows is dropped and made again by today's ReadAlong from the
 * `heard` rows, so a change to the follower is scored on every service with
 * verse-readings.mjs in seconds instead of a replay of each.
 *
 *   DIR=.cache/campaign/verses/n0 OUT=.cache/campaign/verses/ra1 \
 *     npx vitest run --config tests/asr/vitest.asr.config.ts tests/asr/readalong-rescore.test.ts
 *   node tests/asr/verse-readings.mjs --dir .cache/campaign/verses/ra1
 *
 * What it cannot redo: a passage the replay cleared (two minutes without a
 * move) stays cleared where it was, and words after it were never recorded.
 * Confirm a change with a full replay (verse-pass.sh) before believing it.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { test } from 'vitest'
import { ReadAlong } from '../../src/main/services/bible/read-along'

const DIR = process.env.DIR ?? '.cache/campaign/verses/n0'
const OUT = process.env.OUT ?? '.cache/campaign/verses/ra'
const HOLD_S = 120

interface Row {
  at: number
  k: string
  why?: string
  ref?: string | null
  bookIndex?: number
  chapter?: number
  first?: number
  last?: number
  id?: string
  final?: boolean
  text?: string
}

test('the reading follower again on the words it heard', () => {
  const kjv = JSON.parse(readFileSync('.cache/profiles/dev/bibles/KJV.json', 'utf8')) as {
    verses: Array<{ b: number; c: number; v: number; t: string }>
  }
  const chapters = new Map<string, Array<{ verse: number; text: string }>>()
  for (const row of kjv.verses) {
    const key = `${row.b}:${row.c}`
    if (!chapters.has(key)) chapters.set(key, [])
    chapters.get(key)!.push({ verse: row.v, text: row.t })
  }
  mkdirSync(OUT, { recursive: true })
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.jsonl')).sort()) {
    const rows = readFileSync(`${DIR}/${file}`, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Row)
    const out: Row[] = []
    let follower: ReadAlong | null = null
    let book = ''
    let chapter = 0
    let shownAt = 0
    let fresh = false
    for (const r of rows) {
      if (r.k === 'read') {
        if (r.why === 'shown') {
          out.push(r)
          follower = new ReadAlong(chapters.get(`${r.bookIndex}:${r.chapter}`) ?? [], { first: r.first!, last: r.last! }, r.first!)
          book = String(r.ref).replace(/\s+\d+:\d+$/, '')
          chapter = r.chapter!
          shownAt = r.at
          fresh = true
        } else if (r.why === 'cleared') {
          if (follower) out.push(r)
          follower = null
        }
        continue
      }
      if (r.k === 'heard') {
        if (!follower) continue
        if (r.at - shownAt > HOLD_S) {
          out.push({ at: r.at, k: 'read', ref: null, why: 'cleared' })
          follower = null
          continue
        }
        out.push(r)
        if (fresh) {
          fresh = false
          follower.skip(r.id!, r.text!)
          continue
        }
        const move = follower.hear(r.id!, r.text!, r.final!, r.at * 1000)
        if (!move) continue
        shownAt = r.at
        out.push({ at: r.at, k: 'read', ref: `${book} ${chapter}:${move.verse}`, why: move.why, final: r.final })
        continue
      }
      out.push(r)
    }
    writeFileSync(`${OUT}/${file}`, out.map((r) => JSON.stringify(r)).join('\n') + '\n')
  }
  if (!existsSync(OUT)) throw new Error(`nothing written to ${OUT}`)
})
