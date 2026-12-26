/**
 * The stream window recording itself: for the stream, for the recording, or
 * for both at once.
 *
 * The window captures its own page once, cut to the picture on it, and each of
 * the two has a MediaRecorder on that and the mixer's sound, at a bit rate of
 * its own, using whatever the graphics card offers. Pieces go to the main
 * process in the order they were made: the stream's to ffmpeg, four a second,
 * with the key frame every two seconds that YouTube asks for; the recording's
 * to its file, as they are written. An MP4 is written from one key frame to
 * the next, so the recording has one a second, and a crash takes the last
 * second or two of it.
 */
import { tr } from '@shared/i18n'
import { closeStream } from '@/stream/devices'
import { STREAM_H264, STREAM_VP8, canRecordH264, forgetFormats, provenFormat, type Part } from './formats'

export interface PictureSize {
  width: number
  height: number
  fps: number
}
export interface StreamRun extends PictureSize {
  generation: number
  videoKbps: number
}
export interface TakeRun extends PictureSize {
  take: number
  videoKbps: number
  audioOnly: boolean
}

const STREAM_PIECE_MS = 250
const TAKE_PIECE_MS = 1000
/** How often a recording is asked for what has been written of it. */
const TAKE_ASK_MS = 250
const STREAM_KEY_FRAME_MS = 2000
const TAKE_KEY_FRAME_MS = 1000
/** How long an encoder has to hand over the last of what it makes. */
const LAST_PIECE_MS = 10_000
/** How many times a page is asked to be cut, how soon again, and how long its first cut frame is waited for. */
const CUT_TRIES = 20
const CUT_AGAIN_MS = 50
const CUT_WAIT_MS = 1000
const STREAM_AUDIO = 128_000
const TAKE_AUDIO = 192_000

/** A page capturing itself can have the picture cut to one of its elements (Region Capture), and look at each frame of it: TypeScript's own types have neither yet. */
declare const CropTarget: { fromElement: (element: Element) => Promise<object> } | undefined
declare const MediaStreamTrackProcessor: (new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> }) | undefined
type OwnPageTrack = MediaStreamTrack & { cropTo?: (target: object | null) => Promise<void> }

export interface CaptureHost {
  /** What is captured of the page: the picture, the size of the stream in real pixels. */
  element: () => Element | null
  /** The mixer's sound, silence and all. */
  sound: () => MediaStreamTrack[]
  /** Something went wrong the operator should know of. */
  failed: (message: string) => void
  /** What is being made has changed. */
  changed: () => void
}

/** One file or stream being made, its pieces handed over one after another. */
class Maker {
  private readonly recorder: MediaRecorder
  private sending: Promise<unknown> = Promise.resolve()
  private stopping = false
  private asking: ReturnType<typeof setInterval> | undefined
  private readonly ended: Promise<void>
  /** Whether anything has come of it. */
  made = false

  constructor(
    tracks: MediaStreamTrack[],
    options: MediaRecorderOptions & { videoKeyFrameIntervalDuration?: number },
    private readonly pieceMs: number,
    send: (piece: ArrayBuffer) => Promise<unknown>,
    lost: () => void
  ) {
    this.recorder = new MediaRecorder(new MediaStream(tracks), options)
    this.recorder.ondataavailable = (e) => {
      if (e.data.size === 0) return
      this.made = true
      this.sending = this.sending.then(async () => send(await e.data.arrayBuffer())).catch(() => undefined)
    }
    this.ended = new Promise((resolve) => {
      this.recorder.onstop = () => {
        clearInterval(this.asking)
        // The picture it was made from has gone, or the encoder has: not asked for.
        if (!this.stopping) lost()
        resolve()
      }
    })
  }

  get mimeType(): string {
    return this.recorder.mimeType
  }

  /**
   * With `askMs`, it is asked for its pieces too. A piece is let go only by
   * the next thing written, and an MP4 is written once a key frame: left to
   * itself, each second of it waited for the one after, and one key frame a
   * moment early or late made that two.
   */
  start(askMs?: number): void {
    this.recorder.start(this.pieceMs)
    if (askMs) this.asking = setInterval(() => this.recorder.state !== 'inactive' && this.recorder.requestData(), askMs)
  }

  pause(on: boolean): void {
    if (on && this.recorder.state === 'recording') this.recorder.pause()
    else if (!on && this.recorder.state === 'paused') this.recorder.resume()
  }

  /** Done once the last piece has been taken. */
  async stop(): Promise<void> {
    this.stopping = true
    if (this.recorder.state !== 'inactive') {
      this.recorder.stop()
      await Promise.race([this.ended, new Promise((resolve) => setTimeout(resolve, LAST_PIECE_MS))])
    }
    await this.sending
  }
}

export class Capture {
  private picture: Promise<MediaStream> | null = null
  private pictureSize: PictureSize | null = null
  private stream: { generation: number; maker: Maker } | null = null
  private take: { id: number; makers: Maker[]; running: boolean } | null = null

  constructor(private readonly host: CaptureHost) {}

  /** The stream's run being made, or null. */
  get generation(): number | null {
    return this.stream?.generation ?? null
  }

  /** The size of what is being made, or null: it is one size from beginning to end. */
  get size(): PictureSize | null {
    return this.pictureSize
  }

  /** Whether frames are wanted, whatever is on the page. */
  get busy(): boolean {
    return this.stream !== null || this.take !== null
  }

  /** Begins on a run of the stream, or carries on with the one it is on. Called on a gesture: the page captures itself. */
  async begin(run: StreamRun): Promise<void> {
    if (this.stream?.generation === run.generation) return
    await this.endStream()
    try {
      const picture = await this.shoot(run)
      const maker: Maker = new Maker(
        [...picture.getVideoTracks(), ...this.host.sound()],
        {
          mimeType: canRecordH264() ? STREAM_H264 : STREAM_VP8,
          videoBitsPerSecond: run.videoKbps * 1000,
          audioBitsPerSecond: STREAM_AUDIO,
          videoKeyFrameIntervalDuration: STREAM_KEY_FRAME_MS
        },
        STREAM_PIECE_MS,
        (piece) => window.autosermon['stream:engineChunk'](run.generation, piece),
        () => {
          if (this.stream?.maker !== maker) return
          this.stream = null
          this.release()
          this.host.failed(tr('The recording stopped.'))
        }
      )
      this.stream = { generation: run.generation, maker }
      maker.start()
      this.host.changed()
    } catch (err) {
      this.release()
      this.host.failed(tr('Could not record the stream: {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    }
  }

  async endStream(): Promise<void> {
    const was = this.stream
    this.stream = null
    if (!was) return
    this.host.changed()
    await was.maker.stop()
    this.release()
  }

  /** Readies a recording, and says what kind of file each part of it will be. Called on a gesture. */
  async prepare(run: TakeRun): Promise<{ video: string; audio: string | null }> {
    await this.stop(this.take?.id ?? -1)
    // Before anything is waited for: the gesture does not last.
    const shot = this.shoot(run)
    shot.catch(() => undefined)
    const [picture, video, audio] = await Promise.all([shot, provenFormat('video'), run.audioOnly ? provenFormat('audio') : null])
    const maker = (part: Part, tracks: MediaStreamTrack[], options: MediaRecorderOptions & { videoKeyFrameIntervalDuration?: number }): Maker =>
      new Maker(
        tracks,
        options,
        TAKE_PIECE_MS,
        (piece) => window.autosermon['recorder:writeChunk'](run.take, part, piece),
        () => {
          if (this.take?.id !== run.take) return
          this.host.failed(tr('The recording stopped.'))
          // What there is of it is saved.
          void window.autosermon['recorder:stop']().catch(() => undefined)
        }
      )
    const sound = this.host.sound()
    const makers = [
      maker('video', [...picture.getVideoTracks(), ...sound], {
        mimeType: video || undefined,
        videoBitsPerSecond: run.videoKbps * 1000,
        audioBitsPerSecond: TAKE_AUDIO,
        videoKeyFrameIntervalDuration: TAKE_KEY_FRAME_MS
      }),
      ...(audio === null ? [] : [maker('audio', sound, { mimeType: audio || undefined, audioBitsPerSecond: TAKE_AUDIO })])
    ]
    this.take = { id: run.take, makers, running: false }
    this.host.changed()
    return { video: video || makers[0].mimeType || 'video/webm', audio: audio === null ? null : audio || makers[1].mimeType || 'audio/webm' }
  }

  start(id: number): void {
    const take = this.take
    if (take?.id !== id || take.running) throw new Error(tr('That recording is not ready.'))
    take.running = true
    for (const m of take.makers) m.start(TAKE_ASK_MS)
  }

  pause(id: number, on: boolean): void {
    if (this.take?.id === id) for (const m of this.take.makers) m.pause(on)
  }

  /** Done once every piece of it has been taken. */
  async stop(id: number): Promise<void> {
    const take = this.take
    if (take?.id !== id) return
    if (take.running) await Promise.all(take.makers.map((m) => m.stop()))
    if (take.running && take.makers.some((m) => !m.made)) forgetFormats()
    if (this.take === take) this.take = null
    this.release()
    this.host.changed()
  }

  close(): void {
    void this.endStream()
    if (this.take) void this.stop(this.take.id)
  }

  /** The page's own picture, captured once for whoever needs it. */
  private shoot(size: PictureSize): Promise<MediaStream> {
    if (!this.picture) {
      this.pictureSize = size
      this.picture = this.cut(
        navigator.mediaDevices.getDisplayMedia({
          video: { width: { ideal: size.width, max: size.width }, height: { ideal: size.height, max: size.height }, frameRate: { ideal: size.fps, max: size.fps } },
          audio: false
        }),
        size
      )
    }
    return this.picture
  }

  /**
   * The page's picture cut to the stream's: pixel for pixel, at every scale a screen can have.
   *
   * A capture that has only just begun can refuse ("Invalid target"): one in
   * fifteen on a slow computer, and a 720p stream went out as 1268 × 720 with
   * a black edge. So it is asked again. The first frame is of the whole page
   * then, and can still be on its way once it is cut, so a cut one is waited
   * for: what is made of the picture has the size of the first it is given.
   */
  private async cut(page: Promise<MediaStream>, size: PictureSize): Promise<MediaStream> {
    const stream = await page
    const element = this.host.element()
    const track: OwnPageTrack | undefined = stream.getVideoTracks()[0]
    if (!element || !track?.cropTo || typeof CropTarget === 'undefined') return stream
    // Looked at from before it is cut: a page that stands still has one frame of it and no more.
    const frames = typeof MediaStreamTrackProcessor === 'undefined' ? null : new MediaStreamTrackProcessor({ track }).readable.getReader()
    let late: ReturnType<typeof setTimeout> | undefined
    try {
      const target = await CropTarget.fromElement(element)
      for (let tries = 1; ; tries += 1) {
        try {
          await track.cropTo(target)
          break
        } catch (err) {
          if (tries === CUT_TRIES) throw err
          await new Promise((resolve) => setTimeout(resolve, CUT_AGAIN_MS))
        }
      }
      late = setTimeout(() => void frames?.cancel().catch(() => undefined), CUT_WAIT_MS)
      while (frames) {
        const { value: frame, done } = await frames.read()
        if (done) break
        const { displayWidth, displayHeight } = frame
        frame.close()
        if (Math.abs(displayWidth - size.width) <= 2 && Math.abs(displayHeight - size.height) <= 2) break
      }
    } catch (err) {
      // Uncut, the picture has a thin black edge, which is better than no picture.
      console.warn('live: the picture could not be cut out of the page', err)
    } finally {
      clearTimeout(late)
      void frames?.cancel().catch(() => undefined)
    }
    return stream
  }

  private release(): void {
    if (this.busy) return
    const was = this.picture
    this.picture = null
    this.pictureSize = null
    this.host.changed()
    void was?.then(closeStream, () => undefined)
  }
}
