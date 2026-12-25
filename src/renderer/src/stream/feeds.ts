/**
 * Cameras kept open by key: the stream window's sources, and the Live page's
 * pictures of them. The stream window's microphones are kept the same way.
 *
 * Every window asks a camera for the same size and rate: the system opens it
 * once, as the first to ask wants it, and a small picture asked for first
 * would be all the stream got.
 *
 * Each key is opened on its own and left alone while what it names stays the
 * same, so adding a camera, or another one dropping out, never takes the one
 * on air off. A camera that drops out mid-service — unplugged, a capture card
 * resetting, a cable knocked — shows as missing at once and is opened again
 * as the video input layer does it (components/slide/LiveInput.tsx): when the
 * system's devices change, and a few seconds after it stopped. One that would
 * not open for another reason, such as another app having it, is tried again
 * every few seconds; one not plugged in waits to be plugged back in.
 *
 * Opens go one at a time, as they always have: a USB bus asked for several
 * cameras at once can refuse them all.
 */
import type { VideoInput } from '@shared/types'
import { resolutionSize } from '@shared/inputs'
import { MAX_INPUTS } from '@shared/switcher'
import { closeStream, deviceFailure, openCamera, openSound } from './devices'

/** How soon a camera that would not open, or stopped, is tried again. */
export const REOPEN_MS = 3000

export interface WantedFeed {
  key: string
  /** The system's name for the device. */
  label: string
  /** Which of the devices with that name, from 0. */
  index: number
  /** What a camera is asked for; nothing for a microphone. */
  size?: FeedSize
}

export interface FeedSize {
  width: number
  height: number
  fps: number
}

/** The switcher's cameras as every window opens them, for a picture made `fps` times a second. */
export const cameraFeeds = (video: readonly VideoInput[], fps: number): WantedFeed[] =>
  video
    .slice(0, MAX_INPUTS)
    .map((v) => ({ key: `cam:${v.id}`, label: v.device, index: v.deviceIndex ?? 0, size: { ...resolutionSize(v.resolution), fps: Math.max(v.frameRate, fps) } }))

/** Opens what a key names, of the devices no other key has taken. */
export type OpenFeed = (want: WantedFeed, prefer: string | undefined, taken: ReadonlySet<string>) => Promise<MediaStream>
const camera: OpenFeed = (w, prefer, taken) => openCamera(w.label, w.size ?? { ...resolutionSize('auto'), fps: 30 }, w.index, prefer, taken)
export const microphone: OpenFeed = (w, prefer) => openSound(w.label, w.index, prefer)

/** Opening: not tried yet. Missing: not plugged in. Failed: would not open, or not allowed. */
export type FeedStatus = 'opening' | 'ok' | 'missing' | 'failed'

export interface Feed {
  label: string
  index: number
  status: FeedStatus
  stream: MediaStream | null
}

/** The key two surfaces share a device by: its name, and which of that name. */
export const feedKey = (label: string, index = 0): string => `${label}#${index}`

interface Slot extends Feed {
  want: WantedFeed
  sizeKey: string
  /** The device it last opened, kept while it is listed: of two identical cameras, its own. */
  prefer: string | undefined
  /** Counted up to make an open in flight give up. */
  gen: number
  busy: boolean
  timer: ReturnType<typeof setTimeout> | undefined
}

const sizeKeyOf = (s: FeedSize | undefined): string => (s ? `${s.width}x${s.height}@${s.fps}` : '')

const deviceOf = (stream: MediaStream | null): string | undefined => {
  try {
    return stream?.getTracks()[0]?.getSettings().deviceId || undefined
  } catch {
    return undefined
  }
}

export class FeedKeeper {
  private slots = new Map<string, Slot>()
  private queue: Promise<void> = Promise.resolve()
  private closed = false
  private readonly changed = (): void => {
    for (const slot of this.slots.values()) if (!slot.stream && !slot.busy) this.open(slot)
  }

  constructor(
    private readonly onChange: (feeds: ReadonlyMap<string, Feed>) => void,
    private readonly openFeed: OpenFeed = camera
  ) {
    navigator.mediaDevices?.addEventListener?.('devicechange', this.changed)
  }

  /** The devices wanted now: the new ones opened, the gone ones let go, the rest left as they are. */
  set(wanted: readonly WantedFeed[]): void {
    if (this.closed) return
    const keys = new Set(wanted.map((w) => w.key))
    let changed = false
    for (const [key, slot] of this.slots) {
      if (keys.has(key)) continue
      this.release(slot)
      this.slots.delete(key)
      changed = true
    }
    for (const w of wanted) {
      const sizeKey = sizeKeyOf(w.size)
      const was = this.slots.get(w.key)
      if (was && was.label === w.label && was.index === w.index && was.sizeKey === sizeKey) continue
      const same = was && was.label === w.label && was.index === w.index
      if (was) this.release(was)
      const slot: Slot = {
        want: w,
        label: w.label,
        index: w.index,
        status: 'opening',
        stream: null,
        sizeKey,
        prefer: was && same ? was.prefer : undefined,
        gen: 0,
        busy: false,
        timer: undefined
      }
      this.slots.set(w.key, slot)
      this.open(slot)
      changed = true
    }
    if (changed) this.emit()
  }

  /** Lets every camera go, so their lights go off. */
  close(): void {
    this.closed = true
    navigator.mediaDevices?.removeEventListener?.('devicechange', this.changed)
    for (const slot of this.slots.values()) this.release(slot)
    this.slots.clear()
  }

  private current(slot: Slot, gen: number): boolean {
    return !this.closed && slot.gen === gen && this.slots.get(slot.want.key) === slot
  }

  private release(slot: Slot): void {
    slot.gen += 1
    slot.busy = false
    clearTimeout(slot.timer)
    slot.timer = undefined
    closeStream(slot.stream)
    slot.stream = null
  }

  private later(slot: Slot): void {
    clearTimeout(slot.timer)
    slot.timer = setTimeout(() => {
      slot.timer = undefined
      if (!slot.stream && !slot.busy && this.slots.get(slot.want.key) === slot) this.open(slot)
    }, REOPEN_MS)
  }

  private open(slot: Slot): void {
    const gen = ++slot.gen
    slot.busy = true
    clearTimeout(slot.timer)
    slot.timer = undefined
    // One that throws must not stop the ones queued after it.
    this.queue = this.queue.then(() => this.attempt(slot, gen)).catch(() => undefined)
  }

  private async attempt(slot: Slot, gen: number): Promise<void> {
    if (!this.current(slot, gen)) return
    /*
     * The devices the others of its name have open: of two identical cameras,
     * the one left is not this one. Two sources set to the very same device,
     * as two identical cameras were before they could be told apart, both
     * show it, as they did then.
     */
    const taken = new Set<string>()
    for (const other of this.slots.values()) {
      const id = other !== slot && other.label === slot.label && other.index !== slot.index ? deviceOf(other.stream) : undefined
      if (id) taken.add(id)
    }
    const before = slot.status
    try {
      const media = await this.openFeed(slot.want, slot.prefer, taken)
      if (!this.current(slot, gen)) {
        closeStream(media)
        return
      }
      slot.stream = media
      slot.status = 'ok'
      slot.prefer = deviceOf(media) ?? slot.prefer
      for (const t of media.getTracks()) t.addEventListener('ended', () => this.ended(slot, media), { once: true })
    } catch (err) {
      if (!this.current(slot, gen)) return
      const why = deviceFailure(err)
      slot.status = why === 'missing' ? 'missing' : 'failed'
      if (why !== 'missing') this.later(slot)
      // A camera another app holds is tried every few seconds; saying so each time would redraw every picture of it.
      if (slot.status === before) return
    } finally {
      if (slot.gen === gen) slot.busy = false
    }
    this.emit()
  }

  /** Stopped while in use: shown as missing now, rather than its last picture frozen, and tried again shortly. */
  private ended(slot: Slot, media: MediaStream): void {
    if (this.closed || slot.stream !== media) return
    closeStream(media)
    slot.stream = null
    slot.status = 'missing'
    this.later(slot)
    this.emit()
  }

  private emit(): void {
    if (this.closed) return
    const out = new Map<string, Feed>()
    for (const [key, s] of this.slots) out.set(key, { label: s.label, index: s.index, status: s.status, stream: s.stream })
    this.onChange(out)
  }
}
