/**
 * The NVIDIA engine threads not yet ended, so quitting can wait for them.
 *
 * A thread ended while Parakeet is reading takes the whole app down
 * (0xc0000409): the read runs natively and returns into a thread that is
 * gone. A stop that cannot wait lets its thread go still reading, and the app
 * quitting under it crashed just the same — at the end of a long service, on
 * a computer that had fallen behind. So every thread is kept here until it
 * has exited, and quitting ends them all the safe way first.
 *
 * Its own module, and a small one: the transcription service imports it at
 * startup, and the driver itself is only loaded when transcription starts.
 */
import type { Worker } from 'node:worker_threads'
import { log } from '../../../log'

/** How long quitting waits for the reads still under way. */
export const QUIT_TIMEOUT_MS = 10_000

interface Engine {
  worker: Worker
  /** Shared with the thread: 1 lets its unread audio go (see WorkerConfig.skip). */
  skip: Int32Array
}

const engines = new Set<Engine>()

/** Keeps a thread until it has exited. */
export function trackEngine(worker: Worker, skip: Int32Array): void {
  const engine = { worker, skip }
  engines.add(engine)
  worker.once('exit', () => engines.delete(engine))
}

/**
 * Quitting: every thread still alive lets its unread audio go, gives up the
 * sentences waiting, and is ended once the read under way comes back.
 * Resolves when they have all exited, or after `ms`.
 */
export async function endEngines(ms = QUIT_TIMEOUT_MS): Promise<void> {
  if (!engines.size) return
  const exited = [...engines].map(({ worker, skip }) => {
    const gone = new Promise<void>((resolve) => worker.once('exit', () => resolve()))
    worker.on('message', (m: { type?: string }) => {
      if (m?.type === 'finished') void worker.terminate()
    })
    Atomics.store(skip, 0, 1)
    worker.postMessage({ type: 'abandon' })
    return gone
  })
  let timer: NodeJS.Timeout | undefined
  const ended = await Promise.race([
    Promise.all(exited).then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), ms)
    })
  ])
  clearTimeout(timer)
  if (!ended) log.warn(`nvidia: ${engines.size} engine thread(s) still reading after ${ms} ms at quit`)
}
