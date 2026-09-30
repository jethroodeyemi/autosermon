/**
 * The verse index held as postings, against the dense loop it replaced.
 *
 * Matching a quotation in every installed version meant holding one index per
 * version, which the dense 61 MB block could not afford. The postings are a
 * quarter of the size; what they must not change is a single score, or every
 * threshold the paraphrase pass was measured at would move with them.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { BibleDocument } from '../../src/shared/types'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))
const { DIMS, buildIndex, dropIndex, query, scorePostings, toPostings } = await import(
  '../../src/main/services/bible/embed'
)

const KJV_PATH = resolve(__dirname, '../../resources/bibles/KJV.json')

let dir: string
let dense: Float32Array
let count: number
let deps: Parameters<typeof buildIndex>[0]

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'as-embed-'))
  const doc = JSON.parse(readFileSync(KJV_PATH, 'utf8')) as BibleDocument
  const loaded = { id: 'KJV', translation: doc.translation, verses: doc.verses }
  const store = {
    resolve: () => 'KJV',
    load: async () => loaded,
    indexFiles: () => ({ header: join(dir, 'KJV.index.json'), vectors: join(dir, 'KJV.index.bin') })
  }
  deps = { ctx: { toast: () => undefined }, store } as unknown as Parameters<typeof buildIndex>[0]
  const built = await buildIndex(deps, 'KJV')
  expect(built.ok).toBe(true)
  const bytes = readFileSync(join(dir, 'KJV.index.bin'))
  dense = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  count = doc.verses.length
}, 120_000)

afterAll(() => {
  dropIndex('KJV')
  rmSync(dir, { recursive: true, force: true })
})

/** The scoring loop as it was before the postings, verbatim in what it computes. */
const denseTop = (dims: number[], values: number[], want: number): Array<{ row: number; score: number }> => {
  const bestRow = new Int32Array(want).fill(-1)
  const bestScore = new Float32Array(want)
  let worst = 0
  for (let i = 0; i < count; i++) {
    const base = i * DIMS
    let score = 0
    for (let j = 0; j < dims.length; j++) score += dense[base + dims[j]] * values[j]
    if (score <= worst) continue
    let slot = want - 1
    while (slot > 0 && bestScore[slot - 1] < score) {
      bestScore[slot] = bestScore[slot - 1]
      bestRow[slot] = bestRow[slot - 1]
      slot--
    }
    bestScore[slot] = score
    bestRow[slot] = i
    worst = bestScore[want - 1]
  }
  const out: Array<{ row: number; score: number }> = []
  for (let i = 0; i < want; i++) if (bestRow[i] >= 0 && bestScore[i] > 0) out.push({ row: bestRow[i], score: bestScore[i] })
  return out
}

/** A deterministic stand-in for Math.random, so a failure can be reproduced. */
const seeded = (seed: number): (() => number) => {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

describe('postings', () => {
  it('hold every value the dense block set, and are a fraction of its size', () => {
    const postings = toPostings(dense, count)
    const set = dense.reduce((n, v) => (v !== 0 ? n + 1 : n), 0)
    expect(postings.weights.length).toBe(set)
    expect(postings.start[DIMS]).toBe(set)
    const bytes = postings.weights.byteLength + postings.rows.byteLength + postings.start.byteLength
    expect(bytes).toBeLessThan(dense.byteLength / 3)
  })

  it('score exactly as the dense loop did, row for row', () => {
    const postings = toPostings(dense, count)
    const random = seeded(20260930)
    for (let n = 0; n < 300; n++) {
      // A verse's own vector as the probe, and random sparse probes.
      const dims: number[] = []
      const values: number[] = []
      if (n % 2 === 0) {
        const row = Math.floor(random() * count)
        for (let d = 0; d < DIMS; d++) {
          const v = dense[row * DIMS + d]
          if (v !== 0) {
            dims.push(d)
            values.push(v)
          }
        }
      } else {
        for (let d = 0; d < DIMS; d++) {
          if (random() < 0.08) {
            dims.push(d)
            values.push(Math.fround((random() - 0.5) * 0.4))
          }
        }
      }
      const want = 1 + (n % 12)
      expect(scorePostings(postings, count, dims, values, want)).toEqual(denseTop(dims, values, want))
    }
  })

  it('still find the verse a quotation names, through the query itself', async () => {
    const found = await query(deps, 'KJV', 'for god so loved the world that he gave his only begotten son', 3)
    expect(found[0]?.row).toBe(26_136) // John 3:16's row in the vendored KJV
  })
})
