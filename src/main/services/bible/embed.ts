/**
 * The semantic layer.
 *
 * Every verse becomes a fixed 512-dimension vector: TF-IDF over word stems plus
 * hashed character trigrams, so "the Lord is my shepherd" still lands near "he
 * leads me like a shepherd" without a model, a runtime, or a native module. The
 * whole corpus lives in ONE `Float32Array` — 31,102 verses is a 61 MB block —
 * written to `<ID>.index.bin` with a small `<ID>.index.json` header beside it,
 * so the cost is paid once per translation rather than once per launch.
 *
 * In memory the block is held as postings (see `Postings`), a quarter of its
 * size, so every installed translation can be held ready. Scoring walks
 * only the dimensions the query set. Nothing in the query path allocates per
 * verse.
 */
import { tr } from '../../../shared/i18n'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { log } from '../../log'
import { renameWhenFree } from '../../rename'
import { stemTokens } from './search'
import type { ServiceContext } from '../../context'
import type { BibleStore, LoadedBible } from './store'

/** Fixed width of every verse vector. */
export const DIMS = 512
/** Bumped when the vector recipe changes, which invalidates every index. */
const INDEX_VERSION = 2
/**
 * One more for a Bible in another language: its words are read in their own
 * letters now (shared/words.ts). An English Bible's come out the same, so its
 * index is still good.
 */
const versionFor = (doc: LoadedBible): number => (/^en\b/i.test(doc.translation.language ?? 'en') ? INDEX_VERSION : INDEX_VERSION + 1)
/** Verses hashed between yields, so a build never blocks the event loop. */
const CHUNK = 400
/**
 * Character n-grams give the model its tolerance for unfamiliar wording, and
 * they carry real weight: measured over twenty paraphrase queries against the
 * KJV, dropping them takes top-1 recall from 18/20 to 14/20.
 */
const TRIGRAM_WEIGHT = 0.6
/**
 * Translations whose vectors stay in memory, so switching versions mid-service
 * — one the preacher names (transcription/version-named.ts), or one the
 * operator picks — finds its index ready. At about 15 MB of postings each,
 * eight is a generous church.
 */
export const MAX_RESIDENT = 8

export interface EmbedDeps {
  ctx: ServiceContext
  store: BibleStore
}

export interface Neighbour {
  /** Row position in `LoadedBible.verses`. */
  row: number
  /** Cosine similarity, 0..1. */
  score: number
}

export type ProgressFn = (percent: number, message: string) => void

interface IndexHeader {
  version: number
  translation: string
  dims: number
  count: number
  /** Cheap content check so a re-imported translation rebuilds. */
  fingerprint: number
  builtAt: number
  /** Document frequency per stem, needed to embed a query the same way. */
  df: Record<string, number>
}

/**
 * The vectors as a query reads them: for each dimension, the verses that set
 * it and by how much.
 *
 * About 78 of a verse's 512 dimensions are set (measured over the KJV), so the
 * dense block spent three quarters of its 61 MB on zeros. Postings keep only
 * what is set, about 15 MB, which is what lets every installed version stay
 * ready for a switch, and a query reads only the dimensions it set. The file
 * on disk stays dense; this is how it is held.
 */
export interface Postings {
  /** Where each dimension's run starts in `rows` and `weights`; DIMS + 1 entries. */
  start: Uint32Array
  /** Verse rows, ascending within each dimension's run. */
  rows: Uint16Array | Uint32Array
  weights: Float32Array
}

interface ResidentIndex {
  header: IndexHeader
  postings: Postings
}

/** Dense vectors, one row of DIMS per verse, to postings. */
export const toPostings = (vectors: Float32Array, count: number): Postings => {
  const sizes = new Uint32Array(DIMS)
  for (let i = 0; i < count; i++) {
    const base = i * DIMS
    for (let d = 0; d < DIMS; d++) if (vectors[base + d] !== 0) sizes[d] += 1
  }
  const start = new Uint32Array(DIMS + 1)
  for (let d = 0; d < DIMS; d++) start[d + 1] = start[d] + sizes[d]
  const total = start[DIMS]
  const rows = count <= 0x10000 ? new Uint16Array(total) : new Uint32Array(total)
  const weights = new Float32Array(total)
  const fill = start.slice(0, DIMS)
  for (let i = 0; i < count; i++) {
    const base = i * DIMS
    for (let d = 0; d < DIMS; d++) {
      const value = vectors[base + d]
      if (value === 0) continue
      const at = fill[d]
      fill[d] = at + 1
      rows[at] = i
      weights[at] = value
    }
  }
  return { start, rows, weights }
}

/** Per-verse scores, reused by every query: the scoring below never awaits. */
let scratch = new Float64Array(0)

/* ------------------------------------------------------------- hashing */

/** FNV-1a, 32 bit. Deterministic across runs and platforms. */
const hash32 = (text: string, seed = 0x811c9dc5): number => {
  let h = seed >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Signed hashing keeps collisions from piling up in one direction. */
const addFeature = (vec: Float32Array, base: number, feature: string, weight: number): void => {
  const h = hash32(feature)
  const dim = h % DIMS
  const sign = (h & 0x80000000) === 0 ? 1 : -1
  vec[base + dim] += sign * weight
}

const addTrigrams = (vec: Float32Array, base: number, token: string, weight: number): void => {
  const padded = `#${token}#`
  if (padded.length < 3) return
  for (let i = 0; i + 3 <= padded.length; i++) {
    addFeature(vec, base, padded.slice(i, i + 3), weight)
  }
}

const normalise = (vec: Float32Array, base: number): void => {
  let sum = 0
  for (let d = 0; d < DIMS; d++) {
    const value = vec[base + d]
    sum += value * value
  }
  if (sum <= 0) return
  const inv = 1 / Math.sqrt(sum)
  for (let d = 0; d < DIMS; d++) vec[base + d] *= inv
}

/* ---------------------------------------------------------- embedding */

/** Term frequencies for one piece of text, keyed by stem. */
const counts = (text: string): Map<string, number> => {
  const map = new Map<string, number>()
  for (const token of stemTokens(text)) map.set(token, (map.get(token) ?? 0) + 1)
  return map
}

/**
 * Inverse document frequency. A word the corpus has never seen — a modern
 * paraphrase of an archaic term — is treated as maximally rare rather than
 * discarded, so its character trigrams can still find a neighbour.
 */
const idfOf = (df: number, total: number): number =>
  Math.log(1 + total / Math.max(1, df))

/** Write one L2-normalised vector at `base`, using the corpus statistics. */
const embedInto = (
  vec: Float32Array,
  base: number,
  text: string,
  df: Map<string, number> | Record<string, number>,
  total: number
): void => {
  const lookup = (token: string): number =>
    df instanceof Map ? (df.get(token) ?? 0) : (df[token] ?? 0)
  for (const [token, tf] of counts(text)) {
    const weight = (1 + Math.log(tf)) * idfOf(lookup(token), total)
    if (weight <= 0) continue
    addFeature(vec, base, token, weight)
    addTrigrams(vec, base, token, weight * TRIGRAM_WEIGHT)
  }
  normalise(vec, base)
}

const fingerprintOf = (doc: LoadedBible): number => {
  const rows = doc.verses
  if (rows.length === 0) return 0
  const middle = rows[Math.floor(rows.length / 2)]
  const last = rows[rows.length - 1]
  return hash32(`${rows.length}|${rows[0].t}|${middle.t}|${last.t}`)
}

/* ------------------------------------------------------------- caching */

/**
 * How long a query will wait for an in-flight index build before giving up.
 * Long enough to cover the tail of a build that started at launch, short
 * enough that a stuck build never holds up the operator.
 */
const QUERY_WAIT_MS = 4000

const resident = new Map<string, ResidentIndex>()
const building = new Map<string, Promise<{ ok: boolean; vectors: number }>>()
/** Translations whose build already failed; do not retry on every keystroke. */
const failed = new Set<string>()
const scheduled = new Map<string, NodeJS.Timeout>()

const keep = (id: string, index: ResidentIndex): ResidentIndex => {
  resident.delete(id)
  resident.set(id, index)
  while (resident.size > MAX_RESIDENT) {
    const oldest = resident.keys().next()
    if (oldest.done) break
    resident.delete(oldest.value)
  }
  return index
}

/** Forget everything cached for a translation (uninstall, re-import). */
export const dropIndex = (id: string): void => {
  resident.delete(id)
  failed.delete(id)
  const timer = scheduled.get(id)
  if (timer) {
    clearTimeout(timer)
    scheduled.delete(id)
  }
}

/* ----------------------------------------------------------- disk load */

const readHeader = async (file: string, doc: LoadedBible): Promise<IndexHeader | null> => {
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as unknown
    if (typeof raw !== 'object' || raw === null) return null
    const header = raw as Partial<IndexHeader>
    if (
      header.version !== versionFor(doc) ||
      typeof header.count !== 'number' ||
      header.dims !== DIMS ||
      typeof header.fingerprint !== 'number' ||
      typeof header.df !== 'object' ||
      header.df === null
    ) {
      return null
    }
    return {
      version: header.version,
      translation: String(header.translation ?? ''),
      dims: DIMS,
      count: header.count,
      fingerprint: header.fingerprint,
      builtAt: typeof header.builtAt === 'number' ? header.builtAt : 0,
      df: header.df as Record<string, number>
    }
  } catch {
    return null
  }
}

/** Load a saved index, but only if it still matches the document on disk. */
const loadIndex = async (deps: EmbedDeps, id: string, doc: LoadedBible): Promise<ResidentIndex | null> => {
  const cached = resident.get(id)
  if (cached && cached.header.count === doc.verses.length) {
    return keep(id, cached)
  }

  const files = deps.store.indexFiles(id)
  const header = await readHeader(files.header, doc)
  if (!header) return null
  if (header.count !== doc.verses.length || header.fingerprint !== fingerprintOf(doc)) return null

  try {
    const info = await stat(files.vectors)
    if (info.size !== header.count * DIMS * 4) return null
    const bytes = await readFile(files.vectors)
    // A view where the bytes allow one: the block is read once, into postings.
    const vectors =
      bytes.byteOffset % 4 === 0
        ? new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
        : new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    if (vectors.length !== header.count * DIMS) return null
    return keep(id, { header, postings: toPostings(vectors, header.count) })
  } catch {
    return null
  }
}

/* -------------------------------------------------------------- build */

const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

/**
 * Build (and persist) the vector index for a translation. Runs in chunks with a
 * yield between them, so it can be kicked off while the operator works.
 */
export async function buildIndex(
  deps: EmbedDeps,
  translationId: string,
  onProgress?: ProgressFn
): Promise<{ ok: boolean; vectors: number }> {
  const id = deps.store.resolve(translationId)
  if (!id) return { ok: false, vectors: 0 }

  const inFlight = building.get(id)
  if (inFlight) return inFlight

  const work = (async (): Promise<{ ok: boolean; vectors: number }> => {
    const doc = await deps.store.load(id)
    if (!doc || doc.verses.length === 0) return { ok: false, vectors: 0 }

    const total = doc.verses.length
    onProgress?.(0, tr('Preparing verse matching for {name}…', { name: doc.translation.name }))

    // Pass 1: document frequency per stem.
    const df = new Map<string, number>()
    const lastSeen = new Map<string, number>()
    for (let i = 0; i < total; i++) {
      for (const token of stemTokens(doc.verses[i].t)) {
        if (lastSeen.get(token) === i) continue
        lastSeen.set(token, i)
        df.set(token, (df.get(token) ?? 0) + 1)
      }
      if (i % CHUNK === CHUNK - 1) await yieldToLoop()
    }

    // Pass 2: one contiguous block of vectors.
    const vectors = new Float32Array(total * DIMS)
    let lastPercent = 0
    for (let i = 0; i < total; i++) {
      embedInto(vectors, i * DIMS, doc.verses[i].t, df, total)
      if (i % CHUNK === CHUNK - 1) {
        await yieldToLoop()
        const percent = Math.floor(((i + 1) / total) * 100)
        if (percent >= lastPercent + 25 && percent < 100) {
          lastPercent = percent - (percent % 25)
          onProgress?.(lastPercent, tr('Verse matching: {percent}%', { percent: lastPercent }))
        }
      }
    }

    const header: IndexHeader = {
      version: versionFor(doc),
      translation: id,
      dims: DIMS,
      count: total,
      fingerprint: fingerprintOf(doc),
      builtAt: Date.now(),
      df: Object.fromEntries(df)
    }

    const files = deps.store.indexFiles(id)
    const tmpVectors = `${files.vectors}.tmp`
    const tmpHeader = `${files.header}.tmp`
    try {
      await writeFile(tmpVectors, Buffer.from(vectors.buffer, 0, vectors.byteLength))
      await renameWhenFree(tmpVectors, files.vectors)
      await writeFile(tmpHeader, JSON.stringify(header), 'utf8')
      await renameWhenFree(tmpHeader, files.header)
    } catch (err) {
      await rm(tmpVectors, { force: true }).catch(() => undefined)
      await rm(tmpHeader, { force: true }).catch(() => undefined)
      log.error(`bible: could not save the ${id} search index`, err)
      // The index is still usable this session even if it could not be saved.
    }

    keep(id, { header, postings: toPostings(vectors, total) })
    failed.delete(id)
    onProgress?.(100, tr('Verse matching ready for {name}.', { name: doc.translation.name }))
    return { ok: true, vectors: total }
  })()
    .catch((err) => {
      log.error(`bible: building the ${id} search index failed`, err)
      failed.add(id)
      return { ok: false, vectors: 0 }
    })
    .finally(() => {
      building.delete(id)
    })

  building.set(id, work)
  return work
}

/**
 * True once the vectors for a translation are usable without any more work.
 *
 * `query()` returns an empty array both when nothing matches and when the
 * index is still warming — very different answers for a live operator — so
 * callers use this to tell them apart and fall back instead of showing an
 * empty panel during the first seconds of a service.
 */
export const indexReady = (id: string): boolean => resident.has(id)

/** True while a build is running. */
export const indexBuilding = (id: string): boolean => building.has(id)

/**
 * Make sure an index exists, loading it from disk or building it. Callers that
 * must not wait should use `scheduleIndex` instead.
 */
export async function ensureIndex(
  deps: EmbedDeps,
  translationId: string,
  onProgress?: ProgressFn
): Promise<ResidentIndex | null> {
  const id = deps.store.resolve(translationId)
  if (!id) return null
  const doc = await deps.store.load(id)
  if (!doc) return null

  const loaded = await loadIndex(deps, id, doc)
  if (loaded) return loaded

  const built = await buildIndex(deps, id, onProgress)
  if (!built.ok) return null
  return resident.get(id) ?? null
}

/**
 * Kick a build off in the background after the app has settled. Never awaited,
 * never blocks startup, and only ever runs once per translation.
 */
export const scheduleIndex = (deps: EmbedDeps, translationId: string, delayMs = 6000, quiet = false): void => {
  const id = deps.store.resolve(translationId)
  if (!id || resident.has(id) || building.has(id) || failed.has(id) || scheduled.has(id)) return
  const timer = setTimeout(() => {
    scheduled.delete(id)
    void ensureIndex(
      deps,
      id,
      quiet
        ? undefined
        : (percent, message) => {
            // Only the endpoints are worth interrupting the operator for.
            if (percent === 0 || percent === 100) deps.ctx.toast('info', message)
          }
    )
  }, delayMs)
  timer.unref?.()
  scheduled.set(id, timer)
}

/* -------------------------------------------------------------- query */

/**
 * The `k` nearest verses to `text`. Returns an empty list — never an error —
 * when the index is not ready yet, and starts building it in the background so
 * the next request can answer.
 */
export async function query(
  deps: EmbedDeps,
  translationId: string,
  text: string,
  k: number
): Promise<Neighbour[]> {
  const id = deps.store.resolve(translationId)
  if (!id || !text.trim()) return []

  let index = resident.get(id) ?? null
  if (!index) {
    const doc = await deps.store.load(id)
    if (!doc) return []
    index = await loadIndex(deps, id, doc)
  }
  if (!index) {
    if (failed.has(id)) return []
    // Start the build here rather than via scheduleIndex: that one arms a
    // timer, so nothing would be in `building` to wait on yet.
    //
    // Waiting beats returning "no match", which is indistinguishable from a
    // real miss and leaves the operator with an empty panel during the first
    // seconds of a service. Bounded, because a live service must not block.
    const build = ensureIndex(deps, id, (percent, message) => {
      if (percent === 0 || percent === 100) deps.ctx.toast('info', message)
    })
    index = await Promise.race([
      build,
      new Promise<ResidentIndex | null>((resolve) => setTimeout(() => resolve(null), QUERY_WAIT_MS))
    ])
    if (!index) return []
  }

  const { header, postings } = index
  const probe = new Float32Array(DIMS)
  embedInto(probe, 0, text, header.df, Math.max(1, header.count))

  // Only the dimensions the query actually set matter; for a sentence that is a
  // few dozen out of 512, which is what makes the scan cheap.
  const dims: number[] = []
  const values: number[] = []
  for (let d = 0; d < DIMS; d++) {
    const value = probe[d]
    if (value !== 0) {
      dims.push(d)
      values.push(value)
    }
  }
  if (dims.length === 0) return []

  const want = Math.max(1, Math.min(200, Math.trunc(k) || 1))
  return scorePostings(postings, header.count, dims, values, want)
}

/**
 * The `want` best rows for a query's set dimensions and their values.
 *
 * Dimension by dimension, in the order the dense loop added them, so every
 * verse's score is the same sum it always was; exported for the test that
 * holds it to that loop.
 */
export const scorePostings = (
  postings: Postings,
  count: number,
  dims: readonly number[],
  values: readonly number[],
  want: number
): Neighbour[] => {
  const bestRow = new Int32Array(want).fill(-1)
  const bestScore = new Float32Array(want)
  let worst = 0

  if (scratch.length < count) scratch = new Float64Array(count)
  const scores = scratch
  scores.fill(0, 0, count)
  const { start, rows, weights } = postings
  for (let j = 0; j < dims.length; j++) {
    const d = dims[j]
    const value = values[j]
    const end = start[d + 1]
    for (let p = start[d]; p < end; p++) scores[rows[p]] += weights[p] * value
  }
  for (let i = 0; i < count; i++) {
    const score = scores[i]
    if (score <= worst) continue

    // Insertion sort into the top-k; `want` is small so this stays cheap.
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

  const out: Neighbour[] = []
  for (let i = 0; i < want; i++) {
    if (bestRow[i] < 0 || bestScore[i] <= 0) continue
    out.push({ row: bestRow[i], score: bestScore[i] })
  }
  return out
}
