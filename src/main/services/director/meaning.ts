/**
 * What the preacher's words mean, for following the sermon's slides (deck.ts,
 * `DeckMeaning`): the thread that works it out (meaning-worker.ts), the model
 * it reads with, and the meanings already worked out.
 *
 * The model is fetched the first time a sermon's deck is followed, in the
 * background, as the speech engine fetches its speaker model; until it is
 * there, and if it never comes, the deck goes on by words alone, as it
 * always did. Nothing waits on it and nothing is shown.
 *
 * The words of the last few seconds are wanted now, and go before anything
 * else; only the newest is kept waiting, as an older one is stale the moment
 * a newer one is asked for. The slides' lines are worked out ahead, a few at
 * a time between them.
 */
import { Worker } from 'node:worker_threads'
import { createWriteStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { once } from 'node:events'
import type { ServiceContext } from '../../context'
import { log } from '../../log'
import { INSTALL_MS, renameWhenFree } from '../../rename'
import type { DeckMeaning } from './deck'
import type { MeaningWorkerConfig } from './meaning-worker'

/**
 * e5-small-v2 (intfloat, MIT) in int8, as exported for onnxruntime by Xenova:
 * 34 MB. Every text is read as a query ("query: "), as it was when the
 * deck's thresholds were measured, with these files on this runtime.
 */
export const MEANING_MODEL = {
  dir: 'e5-small-v2',
  repo: 'Xenova/e5-small-v2',
  /** The commit fetched from, never `main`, which can move (see nvidia/install.ts NvidiaComponent.rev). */
  rev: '02af79985278377e65c724a76275707cb0333c70',
  prefix: 'query: ',
  files: [
    ['onnx/model_quantized.onnx', 34_014_367],
    ['tokenizer.json', 711_396]
  ] as Array<[string, number]>
}

/** Meanings kept: a deck's lines and the last several minutes of turns many times over. */
const KEPT = 4_000
/** Slides' lines sent to the thread at a time, so words wanted now wait at most for these. */
const LINES_AT_ONCE = 4
/** After the model could not be fetched (offline, say), the wait before it is tried again. */
const RETRY_MS = 10 * 60_000

const modelDir = (ctx: ServiceContext): string => path.join(ctx.paths.models, 'meaning', MEANING_MODEL.dir)
const fileOf = (ctx: ServiceContext, name: string): string => path.join(modelDir(ctx), path.basename(name))

const sizeOf = async (file: string): Promise<number> => (await fs.stat(file).catch(() => null))?.size ?? -1

export const meaningInstalled = async (ctx: ServiceContext): Promise<boolean> => {
  for (const [name, bytes] of MEANING_MODEL.files) if ((await sizeOf(fileOf(ctx, name))) !== bytes) return false
  return true
}

const fetchFile = async (url: string, dest: string): Promise<void> => {
  const part = `${dest}.part`
  await fs.mkdir(path.dirname(dest), { recursive: true })
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`${res.status} for ${url}`)
  const out = createWriteStream(part)
  const reader = res.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && !out.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength))) await once(out, 'drain')
    }
    out.end()
    await once(out, 'finish')
    await renameWhenFree(part, dest, INSTALL_MS)
  } catch (err) {
    out.destroy()
    await fs.rm(part, { force: true }).catch(() => undefined)
    throw err
  }
}

let fetching: Promise<boolean> | null = null

/** The model's files, any not already there, once per run of the app (again after a failure, see RETRY_MS). True once they are all there. */
export const ensureMeaningModel = (ctx: ServiceContext): Promise<boolean> => {
  fetching ??= (async () => {
    try {
      for (const [name, bytes] of MEANING_MODEL.files) {
        const dest = fileOf(ctx, name)
        if ((await sizeOf(dest)) === bytes) continue
        await fetchFile(`https://huggingface.co/${MEANING_MODEL.repo}/resolve/${MEANING_MODEL.rev}/${name}`, dest)
      }
      return await meaningInstalled(ctx)
    } catch (err) {
      log.warn('meaning: the model could not be fetched', err)
      return false
    }
  })().then((ok) => {
    if (!ok) fetching = null
    return ok
  })
  return fetching
}

/** The worker's file, outside the asar archive in an installed app (as nvidia/driver.ts finds its own). */
const workerFile = (): string => {
  const candidates = [__dirname, path.dirname(__dirname)].map((dir) =>
    path.join(dir, 'meaning-worker.js').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)
  )
  return candidates.find((file) => existsSync(file)) ?? candidates[0]!
}

class Meanings implements DeckMeaning {
  private known = new Map<string, Float32Array>()
  private asked = new Set<string>()
  /** Words wanted now: only the newest. */
  private now: string | null = null
  private later: string[] = []
  private worker: Worker | null = null
  private ready = false
  private busy = false
  private broken = false
  /** The model being fetched or the thread being started. */
  private starting = false
  /** Not tried again before this (Date.now()), after a fetch that failed. */
  private retryAt = 0
  private sent = 0
  private listeners = new Set<() => void>()

  constructor(private readonly ctx: ServiceContext) {}

  /** `fn` is called whenever meanings asked for become known. */
  onKnown(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  prepare(texts: string[]): void {
    for (const text of texts) {
      if (!text || this.known.has(text) || this.asked.has(text)) continue
      this.asked.add(text)
      this.later.push(text)
    }
    this.pump()
  }

  of(text: string): Float32Array | undefined {
    const v = this.known.get(text)
    if (v) {
      // Kept longest: the slides' lines are asked for over and over.
      this.known.delete(text)
      this.known.set(text, v)
      return v
    }
    if (text && !this.asked.has(text) && !this.broken) {
      if (this.now) this.asked.delete(this.now)
      this.now = text
      this.asked.add(text)
      this.pump()
    }
    return undefined
  }

  private start(): void {
    if (this.worker || this.broken || this.starting || Date.now() < this.retryAt) return
    this.starting = true
    void ensureMeaningModel(this.ctx).then((ok) => {
      this.starting = false
      if (!ok) this.retryAt = Date.now() + RETRY_MS
      if (!ok || this.worker || this.broken) return
      const file = workerFile()
      const config: MeaningWorkerConfig = {
        runtime: path.join(path.dirname(file), 'meaning'),
        model: fileOf(this.ctx, MEANING_MODEL.files[0]![0]),
        tokenizer: fileOf(this.ctx, MEANING_MODEL.files[1]![0]),
        prefix: MEANING_MODEL.prefix
      }
      const worker = new Worker(file, { workerData: config })
      this.worker = worker
      worker.on('message', (message: { ready?: boolean; id?: number; vectors?: Float32Array[]; failed?: string }) => {
        if (message.ready) {
          this.ready = true
          this.pump()
          return
        }
        if (message.failed) {
          log.warn(`meaning: ${message.failed}`)
          this.stop(true)
          return
        }
        this.busy = false
        this.take(message.vectors ?? [])
        this.pump()
      })
      worker.on('error', (err) => {
        log.warn('meaning: the thread stopped', err)
        this.stop(true)
      })
    })
  }

  private batch: string[] = []

  private pump(): void {
    if (!this.worker) return this.start()
    if (!this.ready || this.busy) return
    const texts = this.now ? [this.now] : this.later.splice(0, LINES_AT_ONCE)
    this.now = null
    if (!texts.length) return
    this.batch = texts
    this.busy = true
    this.sent += 1
    this.worker.postMessage({ id: this.sent, texts })
  }

  private take(vectors: Float32Array[]): void {
    this.batch.forEach((text, k) => {
      const v = vectors[k]
      this.asked.delete(text)
      if (!v) return
      this.known.set(text, v)
    })
    this.batch = []
    while (this.known.size > KEPT) this.known.delete(this.known.keys().next().value!)
    for (const fn of this.listeners) fn()
  }

  /** The thread down; `broken`, not started again this run. */
  stop(broken = false): void {
    this.broken ||= broken
    void this.worker?.terminate()
    this.worker = null
    this.ready = false
    this.busy = false
    this.batch = []
  }
}

let shared: Meanings | null = null

/**
 * The meanings for a deck the director follows, shared by every deck of the
 * run; none without a models folder (a test's or a replay's context).
 */
export const deckMeaning = (ctx: ServiceContext): (DeckMeaning & { onKnown(fn: () => void): () => void }) | undefined => {
  if (!ctx.paths?.models) return undefined
  shared ??= new Meanings(ctx)
  return shared
}

/** The thread down when the app quits. */
export const stopMeaning = (): void => {
  shared?.stop()
  shared = null
}
