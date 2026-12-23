/**
 * Videos that have left the page: their decoders handed back, and the last
 * frame kept of those that come back to it.
 *
 * Copying a frame out of a video holds the whole window until the graphics
 * process gets to it, and that is busiest just as the next video opens: with
 * one film giving way to the next on four screens, each window stood still
 * for up to a second and the new film with it. So a video that leaves is
 * stopped at once, and its frame is copied a moment later, one video at a
 * time, when no new one in the window is still opening. One whose frame
 * nobody will ask for goes at once: a decoder more than needed is memory the
 * next one waits for.
 */

/** How long one is kept after it leaves: longer than a new video takes to open. */
const SETTLE_MS = 1500
/** And at most, however long the new one takes. */
const LONGEST_MS = 5000
/** Between one going and the next. */
const GAP_MS = 250
/**
 * How many wait in a window. Past this the oldest goes at once: quick changes
 * of page once left dozens of decoders running, and the clip on the audience
 * screen dropped to a few frames a second.
 */
const WAITING_MAX = 4

interface Leaving {
  video: HTMLVideoElement
  /** Its address while its last frame is still to be kept, or null. */
  src: string | null
  at: number
}

const waiting: Leaving[] = []
let timer: ReturnType<typeof setTimeout> | null = null

/*
 * The frame each video was on when it was last taken off a page, by source.
 *
 * The operator's previews are drawn again on every page change, and a new
 * video element is black until its first frame decodes: going from Bible to
 * Presentation blinked every preview and started its background from the top,
 * while the screens themselves played on. The frame it left on is its poster
 * when it comes back, and `startedAt` seeks it to where the screens are.
 */
const lastFrames = new Map<string, string>()
const LAST_FRAMES = 12

/** Copies the frame a leaving video stopped on, once. */
const keepFrame = (one: Leaving): void => {
  const { video, src } = one
  one.src = null
  if (!src || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = Math.max(1, Math.round((320 * video.videoHeight) / video.videoWidth))
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    lastFrames.delete(src)
    lastFrames.set(src, canvas.toDataURL('image/jpeg', 0.7))
    if (lastFrames.size > LAST_FRAMES) lastFrames.delete(lastFrames.keys().next().value as string)
  } catch {
    // A frame the page may not read leaves no poster; the video still joins on time.
  }
}

/** The frame a video was on when it last left a page, copied now if it only just has. */
export const lastFrameOf = (src: string): string | undefined => {
  const one = waiting.find((w) => w.src === src)
  if (one) keepFrame(one)
  return lastFrames.get(src)
}

/** Keeps its last frame, and hands its decoder back: emptied and reloaded, an element holds none. */
const release = (one: Leaving): void => {
  keepFrame(one)
  try {
    one.video.removeAttribute('src')
    one.video.load()
  } catch {
    // Already gone: nothing to hand back.
  }
}

/** The videos on the page that are to play and have no picture yet. */
const opening = (): HTMLVideoElement[] =>
  Array.from(document.querySelectorAll('video')).filter(
    (v) => v.autoplay && v.hasAttribute('src') && !v.error && v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
  )

const next = (): void => {
  timer = null
  const first = waiting[0]
  if (!first) return
  const kept = performance.now() - first.at
  if (kept < SETTLE_MS || (kept < LONGEST_MS && opening().length > 0)) {
    timer = setTimeout(next, Math.max(GAP_MS, SETTLE_MS - kept))
    return
  }
  waiting.shift()
  release(first)
  if (waiting.length) timer = setTimeout(next, GAP_MS)
}

/**
 * Stops a video that has left the page and lets it go: at once, or shortly
 * when `src`, its address, says its last frame is to be kept.
 *
 * Chromium keeps a <video> taken off the page decoding until it is garbage
 * collected, so every one that leaves comes through here.
 */
export const retireVideo = (video: HTMLVideoElement, src: string | null): void => {
  video.pause()
  const one: Leaving = { video, src, at: performance.now() }
  if (src === null) return release(one)
  // The same video is already opening again in its place (a page change): it needs the frame now.
  if (opening().some((v) => v.getAttribute('src') === src)) keepFrame(one)
  waiting.push(one)
  while (waiting.length > WAITING_MAX) release(waiting.shift()!)
  timer ??= setTimeout(next, SETTLE_MS)
}
