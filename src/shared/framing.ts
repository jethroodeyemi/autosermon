/**
 * A video input's framing (Settings → Inputs → Framing): the picture zoomed
 * in, panned and tilted, as a camera's digital zoom does it, everywhere the
 * input shows; and Auto framing, which keeps the person in the middle of the
 * picture as they move.
 *
 * A camera set wide for the whole platform showed the preacher small, and a
 * look that puts the camera in a narrow box beside a slide showed the middle
 * of the wide shot: the pulpit, with the preacher at its edge or out of it.
 * Framing is the input's own, so the screens, the stream and the previews
 * show the same shot, and a slide's or a theme's Video input layer fits and
 * crops that shot in its box as it did the whole picture.
 *
 * Auto framing (renderer/src/framing) looks for people in the picture a few
 * times a second in the operator window, keeps to the one it first found (the
 * largest, nearer the middle) while they move, and aims the picture at them:
 * across at their middle, down so their head sits near the top with a little
 * room above it. Each window eases its picture toward that aim, as a camera
 * operator pans, rather than jumping with every look. Lost for a moment
 * (turned away, behind the pulpit) the picture stays; lost for longer, it
 * goes back to the pan and tilt set here.
 */
import type { FrameTarget, VideoInput, VideoInputFraming } from './types'

/** The most it zooms in: past this a 1080p picture is too soft to show. */
export const FRAMING_ZOOM_MAX = 4

/** The whole picture, as an input with no framing shows. */
export const WHOLE_PICTURE: VideoInputFraming = { zoom: 1, x: 0.5, y: 0.5, follow: false }

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))
const finite = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/** A saved framing made whole: kept only when it changes something, so inputs that never had one read the same. */
export const coerceFraming = (v: unknown): VideoInputFraming | undefined => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const r = v as Record<string, unknown>
  const framing: VideoInputFraming = {
    zoom: clamp(finite(r.zoom, 1), 1, FRAMING_ZOOM_MAX),
    x: clamp(finite(r.x, 0.5), 0, 1),
    y: clamp(finite(r.y, 0.5), 0, 1),
    follow: r.follow === true
  }
  return isFramed(framing) ? framing : undefined
}

/** Whether a framing changes the picture at all. */
export const isFramed = (f: VideoInputFraming): boolean => f.follow || f.zoom > 1 || f.x !== 0.5 || f.y !== 0.5

/** An input's framing, the whole picture when it has none. */
export const framingOf = (input: Pick<VideoInput, 'framing'> | null | undefined): VideoInputFraming => input?.framing ?? WHOLE_PICTURE

/** A framing in the numbers Settings → Inputs shows: zoom, then pan and tilt from -100 to 100 (right and up), and Auto framing. */
export const framingWords = (f: VideoInputFraming): { zoom: number; pan: number; tilt: number; autoFraming: boolean } => ({
  zoom: Math.round(f.zoom * 10) / 10,
  pan: Math.round((f.x - 0.5) * 200),
  tilt: Math.round((0.5 - f.y) * 200),
  autoFraming: f.follow
})

/** Where the picture is framed when nothing is followed: the pan, tilt and zoom set for it. */
export const setTarget = (f: VideoInputFraming): FrameTarget => ({ x: f.x, y: f.y, zoom: f.zoom })

/**
 * How a picture `frame` px in size, drawn in a box `box` px in size with
 * `fit` and zoomed `zoom` times about the box's middle, can be moved: the
 * size the fit draws it, and the places (as parts of the picture) that can be
 * brought to the box's middle without showing past the picture's edge where
 * the fit had the box covered. Null when either size is not known yet.
 */
export const framingRoom = (
  frame: { w: number; h: number },
  box: { w: number; h: number },
  fit: 'contain' | 'cover' | 'fill',
  zoom: number
): { w: number; h: number; zoom: number; x: [number, number]; y: [number, number] } | null => {
  if (!(frame.w > 0 && frame.h > 0 && box.w > 0 && box.h > 0)) return null
  const z = clamp(zoom, 1, FRAMING_ZOOM_MAX)
  // The picture as the fit draws it, in px, centred in the box.
  let w = box.w
  let h = box.h
  if (fit !== 'fill') {
    const s = fit === 'cover' ? Math.max(box.w / frame.w, box.h / frame.h) : Math.min(box.w / frame.w, box.h / frame.h)
    w = frame.w * s
    h = frame.h * s
  }
  // As far as keeps covered what the fit covered, as a part of the picture either side of its middle.
  const across = Math.max(0, (z * w - Math.min(w, box.w)) / 2) / (w * z)
  const down = Math.max(0, (z * h - Math.min(h, box.h)) / 2) / (h * z)
  return { w, h, zoom: z, x: [0.5 - across, 0.5 + across], y: [0.5 - down, 0.5 + down] }
}

/**
 * The CSS transform that frames a picture `frame` px in size, drawn in a box
 * `box` px in size with `fit`, at `target`: zoomed about the box's middle and
 * moved so the target's point is in the middle, as far as `framingRoom` lets
 * it. Places are in the picture as it is shown, after a mirrored input is
 * turned round, so panning right moves the shot right however the input is
 * set. Null when either size is not known yet, or when it changes nothing.
 */
export const framingTransform = (
  frame: { w: number; h: number },
  box: { w: number; h: number },
  fit: 'contain' | 'cover' | 'fill',
  target: FrameTarget
): string | null => {
  const room = framingRoom(frame, box, fit, target.zoom)
  if (!room) return null
  const x = clamp(target.x, room.x[0], room.x[1])
  const y = clamp(target.y, room.y[0], room.y[1])
  const r = (n: number): number => Math.round(n * 100) / 100
  const tx = r(-(x - 0.5) * room.w * room.zoom)
  const ty = r(-(y - 0.5) * room.h * room.zoom)
  if (room.zoom === 1 && tx === 0 && ty === 0) return null
  return `translate(${tx}px, ${ty}px) scale(${Math.round(room.zoom * 1000) / 1000})`
}

/* ------------------------------------------------------------ following */

/** A person found in the picture, its box as parts of the picture's width and height. */
export interface PersonBox {
  x: number
  y: number
  w: number
  h: number
  score: number
}

/** What Auto framing knows of the person it follows, and where it aims. */
export interface FollowState {
  /** The person followed, their box smoothed look to look; null while there is none. */
  subject: PersonBox | null
  /** How fast their middle moves, in parts of the picture a second. */
  vx: number
  vy: number
  /** When they were last seen, and when the last look was, ms. */
  seenAt: number
  at: number
  /** Whether the last look found them. */
  matched: boolean
  target: FrameTarget
}

export const FOLLOW = {
  /** How long the picture stays where it is while the person is not seen, ms, before it goes back to the pan and tilt set. */
  holdMs: 3000,
  /** How far each look moves the box toward where they were found, and how much of the miss goes into their speed. */
  ease: 0.6,
  speed: 0.25,
  /** How fast the box's size follows theirs: a box cut short by the pulpit for a look does not shrink the person. */
  sizeEase: 0.3,
  /** How far ahead of a person walking the shot aims, s: it reaches them, rather than trailing behind. */
  lead: 0.35,
  /** The fastest a person is taken to move, in parts of the picture a second. */
  maxSpeed: 0.6,
  /** Room above the head, as a part of the height that shows. */
  headroom: 0.12,
  /** A move smaller than this part of what shows across or down is left alone: a person shifting their weight does not move the picture. */
  still: 0.04,
  /** The same person, from one look to the next: within this many of their own heights of where they were heading, and no more than this much bigger or smaller. */
  near: 0.8,
  size: 1.65
} as const

export const startFollow = (framing: VideoInputFraming): FollowState => ({
  subject: null,
  vx: 0,
  vy: 0,
  seenAt: -Infinity,
  at: -Infinity,
  matched: false,
  target: setTarget(framing)
})

const middle = (b: PersonBox): { x: number; y: number } => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

/**
 * Which of the people found is the one followed. With someone followed:
 * the one nearest where they were heading, about their size, within about a
 * body's height; someone else in the picture (a choir behind, people
 * passing) is not taken for them, nor a box a fraction of their size. With
 * nobody followed yet: the largest, nearer the middle.
 */
export const pickSubject = (people: readonly PersonBox[], previous: PersonBox | null, heading?: { x: number; y: number }): PersonBox | null => {
  if (!people.length) return null
  if (previous) {
    const was = middle(previous)
    const c = heading ?? was
    let best: PersonBox | null = null
    let bestCost = Infinity
    for (const p of people) {
      const ratio = p.h / previous.h
      if (!(ratio > 1 / FOLLOW.size && ratio < FOLLOW.size)) continue
      const m = middle(p)
      // Near where they were heading, or where they were: someone who turns round is still them.
      const d = Math.min(Math.hypot(m.x - c.x, m.y - c.y), Math.hypot(m.x - was.x, m.y - was.y)) / previous.h
      if (d > FOLLOW.near) continue
      // Their build as well as their size: a narrower figure behind them is someone else.
      const cost = d + Math.abs(Math.log(ratio)) + 0.6 * Math.abs(Math.log(p.w / previous.w)) - 0.2 * p.score
      if (cost < bestCost) {
        best = p
        bestCost = cost
      }
    }
    return best
  }
  let best: PersonBox | null = null
  let bestScore = -Infinity
  for (const p of people) {
    const s = p.w * p.h * (1 - 0.6 * Math.abs(p.x + p.w / 2 - 0.5))
    if (s > bestScore) {
      best = p
      bestScore = s
    }
  }
  return best
}

/** Where the picture aims for a person: across at their middle (ahead of them as they walk), down so their head is near the top with room above it. */
export const aimAt = (person: PersonBox, zoom: number, vx = 0): { x: number; y: number } => {
  const shown = 1 / clamp(zoom, 1, FRAMING_ZOOM_MAX)
  return {
    x: clamp(person.x + person.w / 2 + vx * FOLLOW.lead, 0, 1),
    y: clamp(person.y - FOLLOW.headroom * shown + shown / 2, 0, 1)
  }
}

/** One look's worth of following: the people found now (in the picture's terms), at `now` ms, with the framing set. */
export const followStep = (state: FollowState, people: readonly PersonBox[], now: number, framing: VideoInputFraming): FollowState => {
  const dt = Number.isFinite(state.at) ? clamp((now - state.at) / 1000, 0.05, 1) : 0.2
  const prev = state.subject
  // Where they would be now, going on as they were.
  const heading = prev ? { x: middle(prev).x + state.vx * dt, y: middle(prev).y + state.vy * dt } : undefined
  const found = pickSubject(people, prev, heading)
  let subject = prev
  let { vx, vy, seenAt } = state
  if (found && prev && heading) {
    const m = middle(found)
    const rx = m.x - heading.x
    const ry = m.y - heading.y
    const x = heading.x + FOLLOW.ease * rx
    const y = heading.y + FOLLOW.ease * ry
    vx = clamp(vx + (FOLLOW.speed / dt) * rx, -FOLLOW.maxSpeed, FOLLOW.maxSpeed)
    vy = clamp(vy + (FOLLOW.speed / dt) * ry, -FOLLOW.maxSpeed, FOLLOW.maxSpeed)
    const w = prev.w + (found.w - prev.w) * FOLLOW.sizeEase
    const h = prev.h + (found.h - prev.h) * FOLLOW.sizeEase
    subject = { x: x - w / 2, y: y - h / 2, w, h, score: found.score }
    seenAt = now
  } else if (found) {
    subject = found
    vx = 0
    vy = 0
    seenAt = now
  } else {
    // Not seen: where they were, slowing, until given up on.
    vx /= 2
    vy /= 2
    if (now - seenAt > FOLLOW.holdMs) {
      subject = null
      vx = 0
      vy = 0
    }
  }
  const aim = subject ? aimAt(subject, framing.zoom, vx) : { x: framing.x, y: framing.y }
  const shown = 1 / clamp(framing.zoom, 1, FRAMING_ZOOM_MAX)
  const t = state.target
  // Given up on, the picture goes back to where it was set, however near.
  const back = !subject
  return {
    subject,
    vx,
    vy,
    seenAt,
    at: now,
    matched: !!found,
    target: {
      x: back || Math.abs(aim.x - t.x) > FOLLOW.still * shown ? aim.x : t.x,
      y: back || Math.abs(aim.y - t.y) > FOLLOW.still * shown ? aim.y : t.y,
      zoom: framing.zoom
    }
  }
}

/* -------------------------------------------------------------- easing */

/** How quickly a window's picture follows the aim: a critically damped spring, about a second to settle. */
export const FRAMING_SPRING = 3.5

/** One step of a critically damped spring toward `to`, `dt` seconds on: the new place and speed. */
export const springStep = (at: number, speed: number, to: number, dt: number, omega = FRAMING_SPRING): { at: number; speed: number } => {
  const step = Math.min(dt, 0.1)
  const accel = omega * omega * (to - at) - 2 * omega * speed
  const nextSpeed = speed + accel * step
  return { at: at + nextSpeed * step, speed: nextSpeed }
}
