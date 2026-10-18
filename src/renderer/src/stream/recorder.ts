/**
 * The stream window recording itself, for the encoder.
 *
 * The window captures its own page — the camera on air with the overlay
 * screen's layers over it — and MediaRecorder turns that and the sound into
 * H.264 and Opus, using whatever the graphics card offers. Each piece goes to
 * the main process in order, a quarter of a second at a time, where ffmpeg
 * sends it on. A key frame every two seconds is what YouTube asks for.
 */
import { closeStream, openSound } from './devices'

export interface RecordRun {
  generation: number
  width: number
  height: number
  fps: number
  videoKbps: number
  /** The sound input's system name, or '' for silence. */
  audio: string
  /** Which of the inputs with that name, from 0. */
  audioIndex?: number
}

const H264 = 'video/webm;codecs=h264,opus'
const VP8 = 'video/webm;codecs=vp8,opus'

/** Whether this computer can record H.264; without it the encoder makes the picture instead. */
export const canRecordH264 = (): boolean => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(H264)

export class StreamRecorder {
  private recorder: MediaRecorder | null = null
  private capture: MediaStream | null = null
  private sound: MediaStream | null = null
  private silence: AudioContext | null = null
  private sending: Promise<void> = Promise.resolve()
  generation: number | null = null

  async start(run: RecordRun, onError: (message: string) => void): Promise<void> {
    if (this.generation === run.generation && this.recorder?.state === 'recording') return
    this.stop()
    this.generation = run.generation
    try {
      this.capture = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: run.width }, height: { ideal: run.height }, frameRate: { ideal: run.fps, max: run.fps } },
        audio: false
      })
      let audioTracks: MediaStreamTrack[] = []
      if (run.audio) {
        try {
          this.sound = await openSound(run.audio, run.audioIndex ?? 0)
          audioTracks = this.sound.getAudioTracks()
        } catch (err) {
          onError(err instanceof Error ? err.message : String(err))
        }
      }
      // YouTube wants a sound track even when there is nothing to hear.
      if (!audioTracks.length) {
        this.silence = new AudioContext({ sampleRate: 48000 })
        const dest = this.silence.createMediaStreamDestination()
        const quiet = this.silence.createConstantSource()
        quiet.offset.value = 0
        quiet.connect(dest)
        quiet.start()
        audioTracks = dest.stream.getAudioTracks()
      }
      const stream = new MediaStream([...this.capture.getVideoTracks(), ...audioTracks])
      const generation = run.generation
      const recorder = new MediaRecorder(stream, {
        mimeType: canRecordH264() ? H264 : VP8,
        videoBitsPerSecond: run.videoKbps * 1000,
        audioBitsPerSecond: 128_000,
        videoKeyFrameIntervalDuration: 2000
      } as MediaRecorderOptions)
      recorder.ondataavailable = (e) => {
        if (!e.data.size) return
        // One after another, in the order they were made: the stream is one file.
        this.sending = this.sending
          .then(async () => window.autosermon['stream:engineChunk'](generation, await e.data.arrayBuffer()))
          .catch(() => undefined)
      }
      recorder.onerror = () => onError('The recording stopped.')
      recorder.start(250)
      this.recorder = recorder
    } catch (err) {
      this.stop()
      onError(`Could not record the stream: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  stop(): void {
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop()
    this.recorder = null
    closeStream(this.capture)
    closeStream(this.sound)
    this.capture = this.sound = null
    void this.silence?.close()
    this.silence = null
    this.generation = null
  }
}
