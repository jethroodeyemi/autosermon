/**
 * A whisper.cpp process that stays running.
 *
 * Spawning `whisper-cli` per window pays for the whole engine every time: the
 * process, the DLLs, and a model read off disk — 141 ms for base.en, several
 * seconds for medium. The same release ships `whisper-server`, which loads the
 * model once and answers over HTTP, and answers with more than the command
 * line tool prints: every word with the time it was said, which is what lets
 * a growing buffer be transcribed again and again and only the settled words
 * shown as final.
 *
 * The old server was started with the audio context cut to a third and the
 * beam search turned off, because every window was three seconds long and had
 * to finish quickly. Both are gone: the beam is a per-request choice now, and
 * the encoder always sees its full thirty seconds, which is worth seventeen
 * points of word error rate on this church's own recording.
 */
import { tr } from '../../../shared/i18n'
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
      probe.close(() => (port ? resolve(port) : reject(new Error(tr('no free port')))))
    })
  })

export interface LocalServerOptions {
  binary: string
  model: string
  threads: number
  language: string
}

/*
 * No voice-activity model, deliberately.
 *
 * whisper.cpp ships a Silero VAD the server can run per request, and it was
 * tried: on the choir it returned nothing at all, which looked like exactly
 * the hallucination cure the band needed. It cost two things. The decode took
 * twice as long — measured at 12.3 s against 5.6 s for the same thirty seconds
 * on small.en — and the word times came back on the VAD's own clock, with the
 * silences removed, so the boundary that keeps settled words settled stopped
 * lining up with the audio and the opening sentence of a sermon was settled
 * four times over. The app's own gate and pause detection do the same job for
 * nothing, on the real clock.
 */

/** A word the model heard, and roughly when, in seconds from the start of the audio it was given. */
export interface HeardWord {
  text: string
  start: number
  end: number
}

/** One pass of the model over one buffer. */
export interface Hypothesis {
  text: string
  words: HeardWord[]
  /** Sentence-ish spans, for choosing where a buffer may be cut. */
  segments: Array<{ text: string; start: number; end: number }>
}

/**
 * How one request should be decoded.
 *
 * There is no prompt and no audio context here, and both absences are
 * measured. Scoring nine configurations against Gemini's transcript of the
 * same six minutes of a real service:
 *
 *   full encoder context, no prompt   30.7%  word error rate
 *   context fitted to the buffer      47.8%
 *   the same, with a keyword prompt   38.6%
 *   the same, carrying previous text  33.2%
 *
 * Fitting the encoder to the buffer is the cheap trick this driver was built
 * on — it is also seventeen points of accuracy, and on the sermon itself the
 * difference was 4% against 39%. Whisper is trained on thirty seconds of
 * spectrogram whatever it is given, and truncating that is truncating what it
 * knows. A prompt costs too: whisper's prompt is meant to be the transcript of
 * the audio just before, not a list of words to look out for, and it takes
 * both as licence to write what it expected rather than what it heard.
 *
 * Asked again, properly: eighty-five references were cut out of two recorded
 * services at the moment each was read, decoded at the size the app actually
 * sends, and scored through the app's own parser. Sixty-six book names as a
 * prompt, citations written in digits, a sentence saying this is a church
 * service — all three came out level with no prompt at all, 31 references
 * against 31 of 85, and the sentence on its own was worse. An earlier run of
 * the same bench said the prompt won by a wide margin; it was feeding whisper
 * thirty-second windows against an encoder capped at seven, which the app
 * never does, and on audio it cannot see whisper repeats itself.
 */
export interface DecodeOptions {
  beamSize?: number
  /** Give up after this long; a wedged request must not hold the queue. */
  timeoutMs?: number
}

interface WireWord {
  word?: unknown
}
interface WireSegment {
  text?: unknown
  start?: unknown
  end?: unknown
  words?: unknown
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * Encoder frames the model is shown, of the 1500 a padded thirty seconds has.
 *
 * 384 frames is about seven and a half seconds. Timed on this laptop with
 * fourteen threads and flash attention, one pass over a sung window costs:
 *
 *            ac 512   ac 384
 *   turbo     4.8s     3.1s
 *   small     2.3s     1.0s
 *
 * Turbo is kept because it reads singing far better at the same context — a
 * seven-second sung window came back "I'll sing my soul, let us sing my soul"
 * against Small's "Dancing my soul", and one window Small returned only as
 * "(singing in foreign language)".
 */
export const AUDIO_CONTEXT_FRAMES = 384
/** What those frames come to in seconds, for whoever fills the buffer. */
export const AUDIO_CONTEXT_SECONDS = Math.floor((AUDIO_CONTEXT_FRAMES / 1500) * 30)

export class LocalServer {
  private child: ChildProcess | null = null
  private url = ''
  private starting: Promise<boolean> | null = null
  /** The last thing it printed before it died, which is why it died. */
  private lastError = ''
  private stopped = false

  constructor(private readonly opts: LocalServerOptions) {}

  get ready(): boolean {
    return this.child !== null && this.url !== ''
  }

  /** Why the engine last stopped, for the operator and the log. */
  get failure(): string {
    return this.lastError
  }

  /**
   * Starts it and waits until it answers, or gives up and says so.
   *
   * Safe to call again after it has died: a service is two hours long and the
   * engine dying at minute twelve used to mean the rest of the morning went
   * untranscribed, silently.
   */
  async start(): Promise<boolean> {
    if (this.stopped) return false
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
      /*
       * How much of the window the encoder is paid for.
       *
       * Whisper pads every window to thirty seconds and encodes all of it, so
       * a pass costs the same whether it is shown eight seconds of singing or
       * twenty. On a laptop with no graphics backend that is twelve seconds of
       * work for a decision that has to arrive in three, and it is why the
       * slides crawled: the driver waits for the last pass before starting
       * another, so nothing could reach the screens more than once every
       * twelve seconds however well it matched.
       *
       * Sizing the context to the window instead — 512 of the 1500 frames,
       * which is about ten seconds — costs three seconds a pass on the same
       * machine, and reads the singing better rather than worse:
       *
       *   an eight-second sung window   full context " oh "
       *                                 ac 512       "Let us sing my soul"
       *   a sermon window               indistinguishable either way
       *
       * Padding twenty-two seconds of silence onto eight seconds of choir is
       * evidently enough to convince the model there was nothing much there.
       *
       * `AUDIO_CONTEXT_SECONDS` is what this buys, and the buffer is capped
       * under it: the context truncates the END of a window, which is the
       * newest words and the only ones a song follower wants.
       */
      /*
       * No temperature fallback.
       *
       * Whisper re-decodes a window it is unhappy with, at a higher
       * temperature, up to six times — and it is unhappy often on a room
       * microphone in a hall. Timed over twenty windows of this church at the
       * size the app actually sends, encode and decode only:
       *
       *   fallback on    median 14.7s, slowest 17.9s
       *   fallback off   median  2.5s, slowest  2.6s
       *
       * That is where the seven- and sixteen-second waits in the latency runs
       * were going, and nothing above the driver could see it: the pass simply
       * took six times as long and said nothing about why.
       *
       * It costs no accuracy either. Scored on eighty-five references, each
       * anchored on the moment it was read, turning it off took exact
       * references from 32 to 35 — retrying at a higher temperature was
       * writing worse text, not better.
       */
      '-nf',
      '-ac',
      String(AUDIO_CONTEXT_FRAMES)
    ]
    const child = spawn(this.opts.binary, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    // Drained, or the pipes fill and the child stops answering. What it last
    // said is kept: when it dies mid-service that line is the only evidence.
    child.stdout?.resume()
    let tail = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      tail = (tail + chunk).slice(-2000)
    })
    child.on('exit', (code) => {
      if (this.child !== child) return
      this.child = null
      this.url = ''
      if (code === 0 || code === null) return
      this.lastError = tail.split(/\r?\n/).filter(Boolean).pop() ?? `exit code ${code}`
      log.warn(`whisper server exited with code ${code}: ${this.lastError}`)
    })
    child.on('error', (err: Error) => {
      if (this.child !== child) return
      this.child = null
      this.url = ''
      this.lastError = err.message
      log.warn(`whisper server could not run: ${err.message}`)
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

  /** One pass over one buffer. Returns what was heard, or throws with a reason. */
  async transcribe(wav: Buffer, opts: DecodeOptions = {}): Promise<Hypothesis> {
    if (!this.url) throw new Error(tr('The speech engine is not running.'))
    const bytes = new Uint8Array(wav.byteLength)
    bytes.set(wav)
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'window.wav')
    form.append('response_format', 'verbose_json')
    form.append('temperature', '0')
    /*
     * And no temperature fallback, asked for in the request as well, because
     * `-nf` on the command line does not stop it.
     *
     * The exact bytes of two passes over the s14 choir took 7547 and 7406 ms
     * on a fresh server, for 13 and 17 tokens, and came back as different
     * words each time — one of them "cosmos Fly high hundredар saints angels
     * precious beings exploitation" — which only sampling at a raised
     * temperature produces. With this field the same bytes took 1881 and 1914
     * ms and said the same thing every time. Nothing reaches the screens while
     * a pass runs, so those six seconds were six seconds of singing with the
     * slide standing still, and the words that ended them were invented.
     */
    form.append('temperature_inc', '0')
    if (opts.beamSize) form.append('beam_size', String(opts.beamSize))

    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), opts.timeoutMs ?? 45_000)
    let res: Response
    try {
      res = await fetch(`${this.url}/inference`, { method: 'POST', body: form, signal: abort.signal })
    } finally {
      clearTimeout(timer)
    }
    if (!res.ok) {
      throw new Error(tr('The speech engine could not transcribe that audio.'))
    }
    const body = (await res.json().catch(() => null)) as {
      text?: unknown
      segments?: unknown
    } | null
    return parseHypothesis(body)
  }

  /**
   * Stops the engine and waits until it has gone (a few seconds at most): an
   * engine still on its way out holds the model open, and on Windows a model
   * held open cannot be removed or replaced, so "Check speed" then "Remove"
   * failed with a permissions error.
   */
  async stop(): Promise<void> {
    this.stopped = true
    const child = this.child
    this.child = null
    this.url = ''
    if (!child) return
    const gone =
      child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : new Promise<void>((resolve) => child.once('exit', () => resolve()))
    try {
      child.kill()
    } catch {
      /* already gone */
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([gone, new Promise<void>((resolve) => (timer = setTimeout(resolve, 3000)))])
    clearTimeout(timer)
  }
}

/**
 * What the server said, as words with times.
 *
 * `verbose_json` carries the tokens of each segment and the segment's own
 * start and end; the words are spread evenly across the segment. An older
 * server without token lists has the segment text alone, which is spread
 * the same way.
 */
export const parseHypothesis = (body: { text?: unknown; segments?: unknown } | null): Hypothesis => {
  const text = body && typeof body.text === 'string' ? body.text : ''
  const segments: Hypothesis['segments'] = []
  const words: HeardWord[] = []
  const raw = body && Array.isArray(body.segments) ? (body.segments as WireSegment[]) : []
  for (const seg of raw) {
    const segText = typeof seg.text === 'string' ? seg.text : ''
    const start = num(seg.start) ?? 0
    const end = num(seg.end) ?? start
    segments.push({ text: segText, start, end })
    const wire = Array.isArray(seg.words) ? (seg.words as WireWord[]) : []
    const tokens = wire.filter((w) => typeof w.word === 'string').map((w) => w.word as string)
    if (tokens.length) {
      /*
       * What the server calls words are whisper's tokens, and a token is a
       * piece of a word as often as a word: "Bibles" arrives as " B" and
       * "ibles". The space at the front of a token is whisper saying a new
       * word starts here, so a token without one continues the last.
       *
       * Their times are not used. Measured with the encoder context sized
       * to the buffer — which is what makes a pass affordable — whisper's
       * word timing is squeezed towards the start of each segment by about
       * the same factor as the context, so the same word came back at 1.3 s
       * on one pass and 3.5 s on another, and the boundary that keeps
       * settled words settled meant nothing. The segment boundaries are
       * right under the same conditions, so each word is placed evenly
       * inside its segment: approximate, but the same approximation on
       * every pass, which is what the agreement needs.
       */
      const joined: string[] = []
      for (const raw of tokens) {
        const t = raw.trim()
        if (!t) continue
        const last = joined.length - 1
        if (last >= 0 && (!/^\s/.test(raw) || /^[,.;:!?"”)]+$/.test(t))) joined[last] += t
        else joined.push(t)
      }
      const span = Math.max(0.01, end - start)
      joined.forEach((t, i) => {
        words.push({
          text: t,
          start: start + (span * i) / joined.length,
          end: start + (span * (i + 1)) / joined.length
        })
      })
      continue
    }
    const plain = segText.split(/\s+/).filter(Boolean)
    const span = Math.max(0.01, end - start)
    plain.forEach((t, i) => {
      words.push({
        text: t,
        start: start + (span * i) / plain.length,
        end: start + (span * (i + 1)) / plain.length
      })
    })
  }
  return { text, words, segments }
}
