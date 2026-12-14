/**
 * A picture or a video, fitted to its frame by one of ProPresenter's five
 * modes. Every place the app draws media draws it through this: slide
 * backgrounds and picture layers (SlideView), the program's media layer and a
 * theme's background (ProgramView), and the theme editor's stage.
 *
 * Scale to Fit, Scale to Fill and Stretch to Fill are one element with an
 * object-fit, exactly as they always were. Scale + Blur is the picture fitted
 * over a blurred copy of itself filling the frame, so the bars beside a
 * portrait photo are the photo rather than black. Custom Fit is the picture
 * fitted, then moved and sized by a transform inside a frame that clips it.
 *
 * A video's blurred copy is not a second video. Small church computers run
 * the projector off integrated graphics, and two decodes of one clip is the
 * difference between smooth and stuttering; so the backdrop is painted from
 * the video already playing into a 64-pixel canvas, a frame at a time, and
 * the browser enlarges and blurs that.
 */
import React, { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import type { MediaCrop, MediaFit } from '@shared/types'
import { assetIdOf } from '@shared/media'
import {
  BLUR_BLEED,
  backdropSize,
  blurRadius,
  coverSource,
  cropTransform,
  objectFitOf
} from '@shared/media-fit'

export interface MediaFrameProps {
  kind: 'image' | 'video'
  src: string
  /** Absent is Scale to Fill, what a background has always been. */
  fit: MediaFit | undefined
  /** Custom Fit's size and place. */
  crop?: MediaCrop
  /** Video only. */
  autoPlay?: boolean
  loop?: boolean
  muted?: boolean
  /**
   * A thumbnail: a video holds its first frame instead of playing, and a
   * blurred backdrop is painted from that frame once.
   */
  still?: boolean
  /**
   * A still video's poster frame (posters.ts): drawn as a picture in its
   * place, fitted as the video would be, with no player and no decoder.
   */
  poster?: string
  /** Corner radius in CSS pixels, for picture layers. */
  radius?: number
  /** Where the frame sits: a background passes `position: absolute; inset: 0`. */
  style?: React.CSSProperties
  /** What it is on its surface ("background", "layer", "media", "theme"), as `data-media`. */
  tag?: string
  /**
   * Wall-clock time a playing video went up (ProgramState.mediaAt). A video
   * drawn after that joins where it has got to instead of starting over.
   */
  startedAt?: number
  /** Seconds in where the media controls paused it (ProgramState.mediaPausedAt). */
  pausedAt?: number
  /** 0..1; absent is full. */
  volume?: number
}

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

/** Where a video that went up at `startedAt` has got to, or null to leave it at the start. */
export const joinedTime = (startedAt: number | undefined, duration: number, loop: boolean | undefined, now = Date.now()): number | null => {
  if (!startedAt || !Number.isFinite(duration) || duration <= 0) return null
  const elapsed = (now - startedAt) / 1000
  if (elapsed < 0.25) return null
  return loop === false ? Math.min(elapsed, Math.max(0, duration - 0.05)) : elapsed % duration
}

/**
 * Lets a video's decoder go the moment the element leaves the page.
 *
 * Chromium keeps a <video> taken off the page decoding until it is garbage
 * collected. The desk draws its previews again on every page change, so
 * switching between screens while a 1080p clip played on the media layer left
 * dozens of hardware decoders running; the graphics card ran out, and the
 * clip on the audience screen dropped to a few frames a second and stayed
 * there after the desk was quiet again. Emptied and reloaded, an element
 * hands its decoder back at once.
 */
export const releaseVideo = (video: HTMLVideoElement): void => {
  try {
    video.pause()
    video.removeAttribute('src')
    video.load()
  } catch {
    // Already gone: nothing to hand back.
  }
}

/**
 * Releases the video `ref` holds when it leaves the page. Called after
 * useJoinedVideo, so its last frame is kept first (effects clean up in the
 * order they were declared); a new source on the same element is not a
 * leaving, since the element stays on the page.
 */
function useReleasedVideo(ref: React.RefObject<HTMLVideoElement>, src: string, isVideo: boolean): void {
  useEffect(() => {
    const video = ref.current
    if (!video || !isVideo) return
    return () => {
      if (!video.isConnected) releaseVideo(video)
    }
  }, [ref, src, isVideo])
}

/** A playing video joins where the screens are, and leaves its last frame behind for next time. */
function useJoinedVideo(
  ref: React.RefObject<HTMLVideoElement>,
  src: string,
  startedAt: number | undefined,
  loop: boolean | undefined,
  still: boolean | undefined
): { poster: string | undefined; onLoadedMetadata: ((e: React.SyntheticEvent<HTMLVideoElement>) => void) | undefined } {
  useEffect(() => {
    if (still) return
    const video = ref.current
    return () => {
      if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return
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
  }, [ref, src, still])
  if (still) return { poster: undefined, onLoadedMetadata: undefined }
  return {
    poster: lastFrames.get(src),
    onLoadedMetadata: (e) => {
      const v = e.currentTarget
      const at = joinedTime(startedAt, v.duration, loop)
      if (at !== null && Math.abs(v.currentTime - at) > 0.25) v.currentTime = at
    }
  }
}

/** How long a playing video's picture may stand still before it is started again. */
export const STALL_MS = 4000
/** And one that has not started at all, which may still be opening a large file. */
export const START_MS = 12_000
/** How long a video whose lighter copy is waiting may stand still before it moves to the copy. */
export const COPY_STALL_MS = 1500

/**
 * The source a playing video keeps, and a watchdog that starts it again when
 * its picture sticks.
 *
 * A 4K background on two screens froze for good on a GTX 1650 — the graphics
 * card's decoders gave out with seconds of video buffered — and nothing
 * started it again short of sending it again. Now a video that is playing
 * (not paused, not ended, on a page that is showing) and whose time has not
 * moved for STALL_MS is loaded again where it was, which hands it a new
 * decoder; a second stall waits longer before the next try, up to a minute.
 *
 * A new address for the same file — its playback copy, ready while it plays
 * — is not taken mid-picture while the video plays well: it waits for the
 * loop back to the start, a cut the picture already has. A video that is
 * struggling (stuck for COPY_STALL_MS, or at under half speed over the last
 * few seconds, as a 4K original on two screens plays) takes it at once.
 * A different file is taken at once.
 */
function useSteadyVideo(
  ref: React.RefObject<HTMLVideoElement>,
  src: string,
  active: boolean,
  startedAt: number | undefined
): string {
  const held = useRef(src)
  const latest = useRef(src)
  latest.current = src
  const [, bump] = useReducer((n: number) => n + 1, 0)
  if (held.current !== src) {
    const v = ref.current
    const playing = active && !!v && !v.paused && v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    const same = assetIdOf(held.current) !== null && assetIdOf(held.current) === assetIdOf(src)
    if (!(playing && same)) held.current = src
  }
  const shown = held.current

  useEffect(() => {
    const v = ref.current
    if (!active || !v) return
    let last = -1
    let since = performance.now()
    let played = false
    let wait = STALL_MS
    let notBefore = 0
    let healthySince = performance.now()
    // How far the video got in each of the last few seconds.
    const steps: number[] = []
    const timer = window.setInterval(() => {
      const now = performance.now()
      if (v.paused || v.ended || document.visibilityState === 'hidden') {
        last = v.currentTime
        since = now
        steps.length = 0
        return
      }
      const time = v.currentTime
      const looped = last >= 0 && time + 0.5 < last
      if (last >= 0 && !looped) steps.push(time - last)
      if (steps.length > 4) steps.shift()
      const waiting = latest.current !== held.current
      // The copy goes up at the loop, or now if this one is struggling.
      const slow = steps.length === 4 && steps.reduce((a, b) => a + b, 0) < 2
      const moved = time !== last
      if (moved) {
        if (last >= 0) played = true
        last = time
        since = now
      }
      if (!waiting && moved) {
        // A minute of playing well and the next stall is tried again at once.
        if (now - healthySince > 60_000) wait = STALL_MS
        return
      }
      if (waiting) {
        if (!looped && !slow && (moved || now - since < COPY_STALL_MS)) return
      } else if (now - since < (played ? STALL_MS : START_MS) || now < notBefore) return
      if (!waiting) {
        notBefore = now + wait
        wait = Math.min(wait * 2, 60_000)
      }
      healthySince = now
      since = now
      steps.length = 0
      const at = v.currentTime
      // Where it was, unless it joins the screens at their own place (useJoinedVideo).
      v.addEventListener(
        'loadedmetadata',
        () => {
          if (!startedAt && at > 0 && Math.abs(v.currentTime - at) > 0.25) v.currentTime = at
          void v.play().catch(() => undefined)
        },
        { once: true }
      )
      // Why it changed, for whoever is watching: the loop, a struggle, or a stall.
      v.dataset.switched = waiting ? (looped ? 'loop' : slow ? 'struggle' : 'stall') : 'restart'
      v.dataset.switchedAt = String(Math.round(time * 100) / 100)
      if (latest.current !== held.current) {
        held.current = latest.current
        bump()
      } else {
        v.load()
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [ref, active, shown, startedAt])

  return shown
}

/**
 * The media controls beside the program (program:mediaTransport), on this
 * element: a pause holds the frame it was paused on, a seek — `startedAt`
 * moved — goes to where the screens now are, and Play carries on. The sound
 * and its level are set here too: React gives an element `muted` only when
 * it makes it, so turning the sound on later did nothing.
 */
function useTransport(
  ref: React.RefObject<HTMLVideoElement>,
  active: boolean,
  startedAt: number | undefined,
  pausedAt: number | undefined,
  loop: boolean | undefined,
  muted: boolean,
  volume: number | undefined
): void {
  useEffect(() => {
    const v = ref.current
    if (v && active) v.muted = muted
  }, [ref, active, muted])
  useEffect(() => {
    const v = ref.current
    if (v && active) v.volume = Math.max(0, Math.min(1, volume ?? 1))
  }, [ref, active, volume])
  useEffect(() => {
    const v = ref.current
    if (!v || !active || startedAt === undefined) return
    const sync = (): void => {
      if (typeof pausedAt === 'number') {
        if (!v.paused) v.pause()
        if (Math.abs(v.currentTime - pausedAt) > 0.15) v.currentTime = pausedAt
        return
      }
      const length = v.duration
      if (Number.isFinite(length) && length > 0) {
        const elapsed = Math.max(0, (Date.now() - startedAt) / 1000)
        const at = loop === false ? Math.min(elapsed, Math.max(0, length - 0.05)) : elapsed % length
        if (Math.abs(v.currentTime - at) > 0.5) v.currentTime = at
      }
      if (v.paused && !(loop === false && v.ended)) void v.play().catch(() => undefined)
    }
    if (v.readyState >= HTMLMediaElement.HAVE_METADATA) sync()
    else v.addEventListener('loadedmetadata', sync, { once: true })
    return () => v.removeEventListener('loadedmetadata', sync)
  }, [ref, active, startedAt, pausedAt, loop])
}

/**
 * True beneath a surface that only shows the picture: the operator's previews
 * and a stage screen. A clip set to play with sound makes it on the audience's
 * screens alone — drawn again on the desk and in each stage picture, it would
 * come out of the speakers two or three times over, a beat apart.
 */
export const SilentMedia = createContext(false)

/**
 * The sound the media controls gave the slide that is up (ProgramState
 * slideSound), over each of its videos' own. Only the program's slide lane
 * provides one.
 */
export const SlideSound = createContext<{ muted: boolean; volume: number } | null>(null)

/**
 * True in the main window's copy of the program that is only heard
 * (ProgramSound's ClipSound, while no audience screen is open): a video is an
 * <audio> element there, playing its sound by the same rules and the same
 * clock with no picture decoded, and a picture is nothing.
 */
export const HeardOnly = createContext(false)

/** What every element inside a layered frame shares: the frame's whole box. */
const FILL: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' }

export const MediaFrame: React.FC<MediaFrameProps> = ({
  kind,
  src,
  fit,
  crop,
  autoPlay,
  loop,
  muted,
  still,
  poster,
  radius,
  style,
  tag,
  startedAt,
  pausedAt,
  volume
}) => {
  const objectFit = objectFitOf(fit)
  // A still video with a poster is that picture, drawn where and as the video would be.
  const posted = Boolean(still && poster && kind === 'video')
  if (posted && poster) {
    kind = 'image'
    src = poster
  }
  const video = kind === 'video'
  const videoRef = useRef<HTMLVideoElement>(null)
  const steady = useSteadyVideo(videoRef, src, video && !still && autoPlay !== false, startedAt)
  // A picture's address is used as it comes; a video's is the one it keeps playing.
  if (video) src = steady
  const joined = useJoinedVideo(videoRef, src, startedAt, loop, !video || still)
  useReleasedVideo(videoRef, src, video)
  const silent = useContext(SilentMedia)
  const over = useContext(SlideSound)
  const heardOnly = useContext(HeardOnly)
  if (over) {
    muted = over.muted
    volume = over.volume
  }
  useTransport(videoRef, video && !still, startedAt, pausedAt, loop, Boolean(still || silent || muted), volume)
  // The same three rules SlideView's thumbnails follow: a still never plays and never makes a sound.
  const videoProps = {
    autoPlay: still ? false : autoPlay,
    preload: still ? 'metadata' : undefined,
    loop,
    muted: still || silent ? true : muted,
    playsInline: true,
    poster: joined.poster,
    onLoadedMetadata: still ? showFirstFrame : joined.onLoadedMetadata
  }

  if (heardOnly) {
    return video && !still ? (
      <audio
        ref={videoRef as unknown as React.RefObject<HTMLAudioElement>}
        src={src}
        autoPlay={videoProps.autoPlay}
        loop={loop}
        muted={videoProps.muted}
        preload="auto"
        onLoadedMetadata={joined.onLoadedMetadata as unknown as React.ReactEventHandler<HTMLAudioElement> | undefined}
        data-media={tag}
        data-heard-only=""
      />
    ) : null
  }

  /*
   * A still's picture is decoded off the main thread, so a grid of them
   * scrolls while they arrive, and read only once it is near the view.
   */
  const imgProps: React.ImgHTMLAttributes<HTMLImageElement> & { 'data-media-poster'?: string } = still
    ? { decoding: 'async', loading: 'lazy', 'data-media-poster': posted ? '' : undefined }
    : {}

  if (fit !== 'blur' && fit !== 'custom') {
    // One element, as before this file existed: nothing about the three classic modes changes.
    const css: React.CSSProperties = { ...style, width: '100%', height: '100%', objectFit, borderRadius: radius }
    return video ? (
      <video ref={videoRef} src={src} style={css} data-media={tag} data-media-fit={fit ?? 'cover'} {...videoProps} />
    ) : (
      <img src={src} alt="" style={css} draggable={false} data-media={tag} data-media-fit={fit ?? 'cover'} {...imgProps} />
    )
  }

  const frame: React.CSSProperties = {
    position: 'relative',
    ...style,
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    borderRadius: radius
  }

  if (fit === 'custom') {
    const moved: React.CSSProperties = {
      ...FILL,
      objectFit: 'contain',
      transform: cropTransform(crop),
      transformOrigin: '50% 50%'
    }
    return (
      <div data-media={tag} data-media-fit="custom" style={frame}>
        {video ? (
          <video ref={videoRef} src={src} style={moved} {...videoProps} />
        ) : (
          <img src={src} alt="" style={moved} draggable={false} {...imgProps} />
        )}
      </div>
    )
  }

  return (
    <BlurFrame
      kind={kind}
      src={src}
      frame={frame}
      videoProps={videoProps}
      imgProps={imgProps}
      still={Boolean(still)}
      tag={tag}
      videoRef={videoRef}
    />
  )
}

/**
 * A still video shows its opening frame, not a black box.
 *
 * Loading only the metadata, which is what keeps a grid of thumbnails cheap,
 * gives the browser the size and length and no picture. Asking for the first
 * instant makes it decode exactly one frame, and fires `seeked`, which is what
 * the blur backdrop paints from.
 */
export const showFirstFrame = (e: React.SyntheticEvent<HTMLVideoElement>): void => {
  const v = e.currentTarget
  if (v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) v.currentTime = 0.001
}

/**
 * Calls `done` once what a box paints can be seen: for a video, its first
 * frame decoded (its size, for one that does not play), or its poster for a
 * still drawn from one; for a picture, `picture`, the one its CSS or its
 * element paints, decoded; anything else at once. A file that will not open
 * counts as seen; one whose address has not come yet is waited for, and the
 * caller runs this again when it has. Returns what stops the wait.
 */
export const whenSeen = (
  box: HTMLElement,
  kind: 'image' | 'video' | null,
  picture: string | undefined,
  holds: boolean,
  done: () => void
): (() => void) => {
  let live = true
  const stop = (): void => {
    live = false
  }
  const once = (): void => {
    if (!live) return
    live = false
    done()
  }
  if (kind === 'video') {
    // A copy that is only heard plays it as an <audio> element (HeardOnly).
    const v = box.querySelector<HTMLMediaElement>('video, audio')
    // A still drawn from its poster frame is that picture.
    const poster = v ? null : box.querySelector<HTMLImageElement>('img[data-media-poster]')
    if (poster) return whenSeen(box, 'image', poster.src, holds, done)
    if (!v) return stop
    // One that does not play has nothing more to wait for once it is open.
    const enough = holds ? HTMLMediaElement.HAVE_METADATA : HTMLMediaElement.HAVE_CURRENT_DATA
    if (v.readyState >= enough || v.error) {
      once()
      return stop
    }
    const events = holds ? ['loadedmetadata', 'loadeddata', 'error'] : ['loadeddata', 'error']
    for (const e of events) v.addEventListener(e, once)
    return () => {
      live = false
      for (const e of events) v.removeEventListener(e, once)
    }
  }
  if (kind === 'image') {
    if (!picture) return stop
    // Decoded here, the box paints it from the same copy.
    const img = new Image()
    img.decoding = 'async'
    img.src = picture
    void img.decode().then(once, once)
  } else once()
  return stop
}

/** Scale + Blur: the picture fitted, over a blurred copy filling the frame. */
const BlurFrame: React.FC<{
  kind: 'image' | 'video'
  src: string
  frame: React.CSSProperties
  videoProps: React.VideoHTMLAttributes<HTMLVideoElement>
  /** The front picture's own (a still's decoding, and the mark of a poster). */
  imgProps: React.ImgHTMLAttributes<HTMLImageElement>
  still: boolean
  tag?: string
  videoRef: React.RefObject<HTMLVideoElement>
}> = ({ kind, src, frame, videoProps, imgProps, still, tag, videoRef }) => {
  const frameRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  /*
   * The frame's size decides how hard the backdrop blurs and the canvas's
   * shape. Measured before the first paint, so the backdrop never shows at the
   * wrong blur first, and again whenever the frame is resized.
   */
  useLayoutEffect(() => {
    const el = frameRef.current
    if (!el) return
    const measure = (): void => {
      const w = el.clientWidth
      const h = el.clientHeight
      setSize((cur) => (cur.w === w && cur.h === h ? cur : { w, h }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const blur = blurRadius(size.w, size.h)
  const backdrop: React.CSSProperties = {
    ...FILL,
    filter: `blur(${blur}px)`,
    transform: `scale(${BLUR_BLEED})`,
    pointerEvents: 'none'
  }
  const front: React.CSSProperties = { ...FILL, objectFit: 'contain' }
  const canvas = backdropSize(size.w, size.h)

  useVideoBackdrop(kind === 'video' ? videoRef : null, canvasRef, canvas.width, canvas.height, still, src)

  return (
    <div ref={frameRef} data-media={tag} data-media-fit="blur" style={frame}>
      {kind === 'video' ? (
        <>
          <canvas
            ref={canvasRef}
            data-media-backdrop=""
            aria-hidden
            width={canvas.width}
            height={canvas.height}
            style={backdrop}
          />
          <video ref={videoRef} src={src} style={front} {...videoProps} />
        </>
      ) : (
        <>
          <img
            data-media-backdrop=""
            src={src}
            alt=""
            aria-hidden
            draggable={false}
            style={{ ...backdrop, objectFit: 'cover' }}
            decoding={imgProps.decoding}
            loading={imgProps.loading}
          />
          <img src={src} alt="" draggable={false} style={front} {...imgProps} />
        </>
      )}
    </div>
  )
}

/**
 * Paints the video's current frame, filling the canvas, into the backdrop:
 * every new frame while it plays, through requestVideoFrameCallback where the
 * browser has it (one paint per decoded frame, none while it holds still) and
 * requestAnimationFrame where it does not.
 *
 * It stops when the video pauses or ends — painting the frame it stopped on —
 * and when the frame unmounts. A still paints once, from the first frame
 * loaded, and never loops.
 */
function useVideoBackdrop(
  videoRef: React.RefObject<HTMLVideoElement> | null,
  canvasRef: React.RefObject<HTMLCanvasElement>,
  width: number,
  height: number,
  still: boolean,
  src: string
): void {
  useEffect(() => {
    const video = videoRef?.current
    const canvas = canvasRef.current
    if (!video || !canvas) return
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = canvas.getContext('2d', { alpha: false })
    } catch {
      ctx = null
    }
    if (!ctx) return
    const paint = ctx

    let live = true
    let handle: number | null = null
    let byFrame = false

    /** One frame into the canvas; false when there is no frame to draw yet. */
    const draw = (): boolean => {
      if (!live || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return false
      const { sx, sy, sw, sh } = coverSource(video.videoWidth, video.videoHeight, canvas.width, canvas.height)
      try {
        paint.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
        return true
      } catch {
        // A frame the browser will not hand over (a decode error mid-clip): the last one stays.
        return false
      }
    }

    const cancel = (): void => {
      if (handle === null) return
      if (byFrame) video.cancelVideoFrameCallback?.(handle)
      else cancelAnimationFrame(handle)
      handle = null
    }

    const schedule = (): void => {
      if (!live || still || handle !== null || video.paused || video.ended) return
      if (typeof video.requestVideoFrameCallback === 'function') {
        byFrame = true
        handle = video.requestVideoFrameCallback(tick)
      } else {
        byFrame = false
        handle = requestAnimationFrame(tick)
      }
    }

    const tick = (): void => {
      handle = null
      draw()
      schedule()
    }

    /*
     * A playing video paints whatever frame it is on. A still paints at each
     * step of loading — a handful of events, never a loop — because "ready"
     * can arrive before the first frame is on screen, and a paint then is
     * black. The frame-presented callback below is the one that is certain.
     */
    const onFrame = (): void => {
      draw()
    }
    if (still && typeof video.requestVideoFrameCallback === 'function') {
      video.requestVideoFrameCallback(() => draw())
    }
    const onPlay = (): void => schedule()
    const onStop = (): void => {
      cancel()
      draw()
    }

    video.addEventListener('loadeddata', onFrame)
    video.addEventListener('seeked', onFrame)
    video.addEventListener('canplay', onFrame)
    video.addEventListener('playing', onPlay)
    video.addEventListener('pause', onStop)
    video.addEventListener('ended', onStop)

    draw()
    schedule()

    return () => {
      live = false
      cancel()
      video.removeEventListener('loadeddata', onFrame)
      video.removeEventListener('seeked', onFrame)
      video.removeEventListener('canplay', onFrame)
      video.removeEventListener('playing', onPlay)
      video.removeEventListener('pause', onStop)
      video.removeEventListener('ended', onStop)
    }
    // A new size clears the canvas, so it is painted again from the frame on screen.
  }, [videoRef, canvasRef, width, height, still, src])
}
