/**
 * A whisper.cpp process that stays running.
 *
 * Spawning `whisper-cli` per window pays for the whole engine every time: the
 * process, the DLLs, and a 142 MB model read off disk. Measured on base.en with
 * a three second window, that fixed cost is most of the wall clock —
 *
 *   spawn + DLLs      ~70 ms
 *   model load        141 ms
 *   encoder           432 ms   (see below)
 *   decode             25 ms
 *
 * — and it is paid again for every three seconds of a sermon. The same release
 * ships `whisper-server`, which loads the model once and answers over HTTP.
 * Same audio, same flags, measured end to end including the request: 175 ms
 * against 425 ms.
 *
 * The encoder is the other half. Whisper pads every input to its full thirty
 * second window, so a three second window costs a thirty second encode unless
 * the audio context is cut to fit — which is what `-ac` does, and which halves
 * it again with no change to the words at these lengths.
 *
 * Together they are what makes a second pass over the audio affordable, and a
 * second pass is what lets words appear while somebody is still speaking.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import path from 'node:path'
import { log } from '../../log'

/** Given `.../bin/whisper-cli.exe`, the server beside it. */
export const serverBesideCli = (cli: string): string => {
  const dir = path.dirname(cli)
  const exe = path.basename(cli).toLowerCase().endsWith('.exe')
  return path.join(dir, exe ? 'whisper-server.exe' : 'whisper-server')
}

/** A port nothing else is on, asked of the OS rather than guessed. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.unref()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => (port ? resolve(port) : reject(new Error('no free port'))))
    })
  })

export interface LocalServerOptions {
  binary: string
  model: string
  threads: number
  language: string
  /** Encoder frames. Sized to the window, not to whisper's 30-second default. */
  audioCtx: number
}

export class LocalServer {
  private child: ChildProcess | null = null
  private url = ''
  private starting: Promise<boolean> | null = null

  constructor(private readonly opts: LocalServerOptions) {}

  get ready(): boolean {
    return this.child !== null && this.url !== ''
  }

  /** Starts it and waits until it answers, or gives up and says so. */
  async start(): Promise<boolean> {
    if (this.ready) return true
    if (this.starting) return this.starting
    this.starting = this.launch().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private async launch(): Promise<boolean> {
    let port: number
    try {
      port = await freePort()
    } catch {
      return false
    }

    const args = [
      '-m',
      this.opts.model,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '-t',
      String(this.opts.threads),
      '-l',
      this.opts.language,
      '-nt',
      '-bs',
      '1',
      '-bo',
      '1',
      '-sns',
      '-ac',
      String(this.opts.audioCtx)
    ]

    const child = spawn(this.opts.binary, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    // Drained, or the pipes fill and the child stops answering.
    child.stdout?.resume()
    child.stderr?.resume()
    child.on('exit', (code) => {
      if (this.child === child) {
        this.child = null
        this.url = ''
        if (code !== 0 && code !== null) log.warn(`whisper server exited with code ${code}`)
      }
    })
    child.on('error', () => {
      if (this.child === child) {
        this.child = null
        this.url = ''
      }
    })
    this.child = child

    /*
     * Wait for it to answer rather than for a fixed delay: loading a model is
     * anywhere between a tenth of a second and several seconds depending on
     * its size and whether the file is in the page cache.
     */
    const base = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      if (!this.child) return false
      try {
        const res = await fetch(`${base}/`, { method: 'GET' })
        // Any answer at all means the listener is up and the model is loaded.
        if (res.status > 0) {
          this.url = base
          return true
        }
      } catch {
        /* not listening yet */
      }
      await new Promise((r) => setTimeout(r, 120))
    }
    await this.stop()
    return false
  }

  /** One window. Returns the words, or throws with a reason. */
  async transcribe(wav: Buffer, prompt: string): Promise<string> {
    if (!this.url) throw new Error('The local speech server is not running.')
    const bytes = new Uint8Array(wav.byteLength)
    bytes.set(wav)
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'window.wav')
    form.append('response_format', 'json')
    form.append('temperature', '0')
    if (prompt) form.append('prompt', prompt)

    const res = await fetch(`${this.url}/inference`, { method: 'POST', body: form })
    if (!res.ok) {
      throw new Error(`The local speech server answered ${res.status}.`)
    }
    const body = (await res.json().catch(() => null)) as { text?: unknown } | null
    return body && typeof body.text === 'string' ? body.text : ''
  }

  async stop(): Promise<void> {
    const child = this.child
    this.child = null
    this.url = ''
    if (!child) return
    try {
      child.kill()
    } catch {
      /* already gone */
    }
  }
}
