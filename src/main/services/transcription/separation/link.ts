/**
 * The voice separator, as the speech engine's driver uses it.
 *
 * The room's feed is voices and a band together. While the room sings, the
 * separator takes the band out, and the sentence the engine settles is read
 * from the voices alone. Measured on the app's own recogniser (24 windows of
 * this church's singing, scored against the captions): with a full band,
 * Parakeet heard 57% of the words from the separated voices against 44% from
 * the room, and no window came back empty; streaming as it runs here, a 1.5 s
 * hop and 0.5 s of lookahead, cost nothing against separating offline. The
 * streaming model reads the room as before, so words still reach the screens
 * as they are sung; only what settles waits for the voices, about two seconds.
 *
 * Only while the room sings: the gate's own verdicts decide, a second at a
 * time. Speech is left alone — a sermon is read as it always was.
 */
import path from 'node:path'
import { appendFileSync, existsSync } from 'node:fs'
import { utilityProcess, type UtilityProcess } from 'electron'
import { log } from '../../../log'
import type { ServiceContext } from '../../../context'
import { runtimeDir, separationInstalled, separationModelPath } from './install'
import type { SeparatorConfig, SeparatorOut } from './worker'

/** Seconds of new audio each run of the model is for, and seconds of lookahead it hears after them. */
export const SEPARATION_HOP = 1.5
export const SEPARATION_LOOKAHEAD = 0.5
const LOAD_TIMEOUT_MS = 60_000
/** The same record the driver keeps of settled sentences, when it is named: when separating started and stopped. */
const SEPARATION_LOG = process.env.AUTOSERMON_SEPARATION_LOG ?? ''
const record = (row: Record<string, unknown>): void => {
  if (!SEPARATION_LOG) return
  try {
    appendFileSync(SEPARATION_LOG, `${JSON.stringify({ ...row, wall: Date.now() })}
`)
  } catch {
    // Diagnostics must never stop a service.
  }
}

const workerFile = (): string => {
  const candidates = [__dirname, path.dirname(__dirname)].map((dir) =>
    path.join(dir, 'separation-worker.js').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)
  )
  return candidates.find((file) => existsSync(file)) ?? candidates[0]!
}

export interface VoicesEvent {
  type: 'vocals' | 'sung' | 'spoken'
  /** Seconds on the engine's timeline. */
  from: number
  samples?: Float32Array
}

/** The separator's process, run while the driver's singing switch is on. */
export class VoiceSeparation {
  private runs = 0
  private runMs = 0

  private constructor(
    private readonly worker: UtilityProcess,
    private readonly send: (e: VoicesEvent, transfer?: ArrayBuffer[]) => void
  ) {
    worker.on('message', (m: SeparatorOut) => {
      if (m.type === 'vocals') {
        this.runs += 1
        this.runMs += m.runMs
        this.send({ type: 'vocals', from: m.from / 16_000, samples: m.samples }, [m.samples.buffer as ArrayBuffer])
      } else if (m.type === 'error') log.warn(`separation: ${m.message}`)
    })
    worker.on('exit', (code) => {
      if (!this.closing) {
        log.warn(`separation: the separator stopped (${code})`)
        record({ k: 'exit', code })
      }
    })
  }

  private closing = false

  /**
   * The separator, when the church has asked for it and it is installed; null
   * otherwise, or when it will not start — the engine runs without it.
   */
  static async open(ctx: ServiceContext, send: (e: VoicesEvent, transfer?: ArrayBuffer[]) => void): Promise<VoiceSeparation | null> {
    const wanted = ctx.settings().transcription.separateVoices === true
    record({ k: 'open', wanted })
    if (!wanted) return null
    if (!(await separationInstalled(ctx))) {
      record({ k: 'open', ok: false, why: 'not installed', dir: runtimeDir(ctx) })
      ctx.toast('warn', 'Separating voices is on, but the separator is not installed. Install it in Settings → Transcription.')
      return null
    }
    const file = workerFile()
    if (!existsSync(file)) {
      record({ k: 'open', ok: false, why: 'no worker', file })
      log.warn(`separation: the worker is missing (${file})`)
      return null
    }
    const config: SeparatorConfig = {
      runtimeDir: runtimeDir(ctx),
      modelPath: separationModelPath(ctx),
      hop: SEPARATION_HOP,
      lookahead: SEPARATION_LOOKAHEAD
    }
    // Its own process: the speech engine's onnxruntime.dll is already in this one. See worker.ts.
    const worker = utilityProcess.fork(file, [JSON.stringify(config)], { serviceName: 'AutoSermon voice separator', stdio: 'ignore' })
    try {
      const loadMs = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('the separator took too long to load')), LOAD_TIMEOUT_MS)
        const onMessage = (m: SeparatorOut): void => {
          if (m.type === 'ready') {
            clearTimeout(timer)
            worker.off('message', onMessage)
            resolve(m.loadMs)
          } else if (m.type === 'error' && m.fatal) {
            clearTimeout(timer)
            reject(new Error(m.message))
          }
        }
        worker.on('message', onMessage)
        worker.once('exit', (code) => {
          clearTimeout(timer)
          reject(new Error(`the separator exited (${code})`))
        })
      })
      log.info(`separation: ready in ${loadMs} ms`)
      record({ k: 'open', ok: true, loadMs })
      return new VoiceSeparation(worker, send)
    } catch (err) {
      worker.kill()
      const message = err instanceof Error ? err.message : String(err)
      record({ k: 'open', ok: false, why: message })
      log.warn(`separation: could not start: ${message}`)
      ctx.toast('warn', `The voice separator could not start (${message}). Singing is heard from the room as before.`)
      return null
    }
  }

  /** The room's audio, as the engine gets it. */
  push(samples: Float32Array): void {
    // Copied across, as everything sent to another process is.
    this.worker.postMessage({ type: 'audio', samples })
  }

  /** The room has started singing; separate from `from` seconds, already heard. */
  start(from: number): void {
    this.worker.postMessage({ type: 'start', from: Math.round(from * 16_000) })
    record({ k: 'start', from })
  }

  /** The room has stopped singing at `at` seconds. */
  stop(at: number): void {
    this.worker.postMessage({ type: 'stop' })
    log.info(`separation: stopped at ${at.toFixed(0)} s (${this.runs} runs, ${this.runs ? Math.round(this.runMs / this.runs) : 0} ms each)`)
    record({ k: 'stop', at, runs: this.runs, runMs: this.runs ? Math.round(this.runMs / this.runs) : 0 })
  }

  async close(): Promise<void> {
    this.closing = true
    this.worker.kill()
  }
}
