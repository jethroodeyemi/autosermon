/**
 * A live video input's picture framed as its input says (shared/framing.ts):
 * zoomed, panned and tilted, and with Auto framing on, eased toward where the
 * operator window aims it, as a camera operator pans.
 *
 * The transform is written to the video element itself rather than through
 * React, one frame at a time while the picture moves, so a following camera
 * does not draw the slide again sixty times a second. The layer's own crop
 * (a slide's Video input layer) goes on top: it frames the framed shot.
 */
import { useLayoutEffect, useRef } from 'react'
import type { FrameTarget, MediaCrop, VideoInput } from '@shared/types'
import { cropTransform } from '@shared/media-fit'
import { framingOf, framingRoom, framingTransform, springStep } from '@shared/framing'
import { followedTarget, onFollowed, showInput } from './live'

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))
/** Close enough to stop: well under a pixel on any screen. */
const SETTLED = 1e-4

export function useFramedPicture(
  video: React.RefObject<HTMLVideoElement | null>,
  input: VideoInput | null,
  /** The picture is on show here: live, with its input, and not a switcher's hole. */
  shown: boolean,
  fit: 'contain' | 'cover' | 'fill',
  crop: MediaCrop | undefined
): void {
  const id = shown ? (input?.id ?? null) : null
  // Told to the app while on show, so the operator window follows it.
  useLayoutEffect(() => (id ? showInput(id) : undefined), [id])

  const framing = framingOf(input)
  const mirror = input?.mirror === true
  const cropped = crop ? cropTransform(crop) : ''
  // Where the picture is now, kept from one setting to the next so a change of setting eases from where it was.
  const at = useRef<(FrameTarget & { vx: number; vy: number }) | null>(null)
  const set = useRef<{ x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    const el = video.current
    if (!el || !id) return
    const { zoom, x, y, follow } = framing
    const goal = (): FrameTarget => {
      const t = follow ? followedTarget(id) : null
      const g = { x: t?.x ?? x, y: t?.y ?? y, zoom }
      // Only as far as this box can show: easing toward a place past it would only start to move once back within it.
      const room = framingRoom({ w: el.videoWidth, h: el.videoHeight }, { w: el.clientWidth, h: el.clientHeight }, fit, zoom)
      return room ? { ...g, x: clamp(g.x, room.x[0], room.x[1]), y: clamp(g.y, room.y[0], room.y[1]) } : g
    }
    const before = set.current
    set.current = { x, y }
    // Set by hand (a slider, the assistant): there at once. Aimed by Auto framing: eased there.
    const byHand = !follow && (!before || before.x !== x || before.y !== y)
    const g0 = goal()
    let s = at.current
    if (!s || byHand) s = { ...g0, vx: 0, vy: 0 }
    s.zoom = zoom
    at.current = s
    const draw = (): void => {
      const framed = framingTransform({ w: el.videoWidth, h: el.videoHeight }, { w: el.clientWidth, h: el.clientHeight }, fit, s)
      el.style.transform = [cropped, framed ?? '', mirror ? 'scaleX(-1)' : ''].filter(Boolean).join(' ')
    }
    let raf = 0
    let last = 0
    const tick = (now: number): void => {
      const g = goal()
      const dt = last ? (now - last) / 1000 : 1 / 60
      last = now
      const nx = springStep(s.x, s.vx, g.x, dt)
      const ny = springStep(s.y, s.vy, g.y, dt)
      s.x = nx.at
      s.vx = nx.speed
      s.y = ny.at
      s.vy = ny.speed
      s.zoom = g.zoom
      const settled =
        Math.abs(s.x - g.x) < SETTLED && Math.abs(s.y - g.y) < SETTLED && Math.abs(s.vx) < SETTLED && Math.abs(s.vy) < SETTLED
      if (settled) {
        s.x = g.x
        s.y = g.y
        s.vx = 0
        s.vy = 0
        raf = 0
        last = 0
      } else raf = requestAnimationFrame(tick)
      draw()
    }
    const kick = (): void => {
      if (raf) return
      last = 0
      raf = requestAnimationFrame(tick)
    }
    draw()
    kick()
    const resized = new ResizeObserver(kick)
    resized.observe(el)
    el.addEventListener('resize', kick)
    el.addEventListener('loadedmetadata', kick)
    const off = follow ? onFollowed(id, kick) : undefined
    return () => {
      cancelAnimationFrame(raf)
      resized.disconnect()
      el.removeEventListener('resize', kick)
      el.removeEventListener('loadedmetadata', kick)
      off?.()
    }
  }, [video, id, framing.zoom, framing.x, framing.y, framing.follow, fit, cropped, mirror])
}
