/**
 * Go to next timer: slides that go on by themselves, as ProPresenter's do.
 *
 * A presentation has one time for all its slides and says whether the last
 * goes on to the first (ServiceItem.goToNext); a slide can have a time of its
 * own, or stay up until someone moves on (Slide.goToNext). A slide with a
 * video that plays once lets it finish first, so 0 seconds is "as the video
 * ends". What comes next is what the Next key would put up: the song's order,
 * past the disabled slides.
 *
 * Pure: main/services/go-to-next.ts runs the clock, and the desk shows the
 * times on the cards.
 */
import { decimalMark, inSeconds } from './units'
import type { Id, ProgramContent, ServiceItem, Slide } from './types'
import { playbackOrder, slidePosition, stepSlide, type SlideContent } from './stage'

/** What the menu offers, as ProPresenter's does. */
export const GO_TO_NEXT_PRESETS: readonly number[] = [5, 10, 15, 20]
/** The longest: an hour. */
export const GO_TO_NEXT_MAX = 3600
/** The shortest a slide without a video stays up: at 0 a loop would run through the deck without anyone reading it. */
export const GO_TO_NEXT_MIN = 1
/** Left for a video to start on the screens, so its end is not cut: until then its last frame stays. */
const VIDEO_SETTLE_S = 0.5

type Timed = Pick<ServiceItem, 'goToNext'>

/** A time as typed or read from a file: seconds, to a tenth; null when it is not one. */
export const goToNextSeconds = (v: unknown): number | null => {
  const n = typeof v === 'string' ? (v.trim() ? Number(v.trim().replace(',', '.')) : NaN) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(GO_TO_NEXT_MAX, Math.round(n * 10) / 10) : null
}

/** A presentation's setting as a file has it; undefined when there is none. */
export const coerceGoToNext = (v: unknown): ServiceItem['goToNext'] => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined
  const { seconds, loop } = v as Record<string, unknown>
  const read = goToNextSeconds(seconds)
  return read === null && loop !== true ? undefined : { seconds: read, loop: loop === true }
}

/** How long after it goes up (or its video ends) a slide goes on, in seconds; null when it stays. */
export const goToNextOf = (item: Timed | null | undefined, slide: Pick<Slide, 'goToNext'>): number | null =>
  slide.goToNext !== undefined ? slide.goToNext : (item?.goToNext?.seconds ?? null)

/** Whether anything in it goes on by itself. */
export const goesOn = (item: Timed & Pick<ServiceItem, 'slides'>): boolean =>
  item.slides.some((slide) => goToNextOf(item, slide) !== null)

const withoutOwn = (slide: Slide): Slide => {
  if (slide.goToNext === undefined) return slide
  const { goToNext: _own, ...rest } = slide
  return rest
}

/**
 * The presentation with one time for every slide, or null for none, as
 * ProPresenter's menu sets it: a slide's own time goes. The first time one is
 * set, the last slide goes on to the first.
 */
export const withGoToNext = <T extends ServiceItem>(item: T, seconds: number | null): T => ({
  ...item,
  goToNext: { seconds, loop: item.goToNext?.loop ?? true },
  slides: item.slides.map(withoutOwn)
})

/** The same for some of its slides, by place: a time of their own, or null to stay up. */
export const withSlideGoToNext = <T extends ServiceItem>(item: T, indices: readonly number[], seconds: number | null): T => {
  const picked = new Set(indices)
  const shared = item.goToNext?.seconds ?? null
  return {
    ...item,
    ...(item.goToNext || seconds === null ? {} : { goToNext: { seconds: null, loop: true } }),
    slides: item.slides.map((slide, i) => (!picked.has(i) ? slide : seconds === shared ? withoutOwn(slide) : { ...slide, goToNext: seconds }))
  }
}

/** Whether the last slide goes on to the first. */
export const withGoToNextLoop = <T extends ServiceItem>(item: T, loop: boolean): T => ({
  ...item,
  goToNext: { seconds: item.goToNext?.seconds ?? null, loop }
})

/** The longest of a slide's videos that play once, in seconds; 0 with none, or none whose length is known. */
export const videoSeconds = (slide: Pick<Slide, 'background' | 'layers'>, lengthOf: (assetId: Id) => number | undefined): number => {
  const once: Array<Id | null | undefined> = []
  const bg = slide.background
  if (bg?.type === 'video' && bg.loop === false && bg.autoplay !== false) once.push(bg.assetId)
  for (const layer of slide.layers ?? []) {
    if (layer.kind === 'video' && layer.visible !== false && !layer.loop && layer.autoplay !== false) once.push(layer.assetId)
  }
  return Math.max(0, ...once.map((id) => (id ? (lengthOf(id) ?? 0) : 0)))
}

/**
 * When a slide goes on, in wall-clock ms: `after` seconds from the end of its
 * video, or from `from` when it has none or its video is over by then. `from`
 * is when it went up or, for a time set while it is up, when that was set.
 */
export const goToNextAt = (up: number, from: number, video: number, after: number): number => {
  const played = video > 0 ? up + (video + VIDEO_SETTLE_S) * 1000 : 0
  return played > from ? played + after * 1000 : from + Math.max(GO_TO_NEXT_MIN, after) * 1000
}

/**
 * The slide the one that is up goes on to: the next in the item's order,
 * disabled slides passed over; after the last, the first when the
 * presentation loops. Null when it stays, and when there is no other slide.
 */
export const goToNextSlide = (item: ServiceItem | null | undefined, content: ProgramContent | null | undefined): SlideContent | null => {
  if (!item || content?.type !== 'slide' || content.itemId !== item.id) return null
  const order = playbackOrder(item)
  const here = slidePosition(item, content)
  // Deleted while it was up: on from where it was. One the song's order leaves out has no next.
  if (here < 0 && (order !== item.slides || order.length === 0)) return null
  let at = stepSlide(order, here < 0 ? Math.min(content.slideIndex, order.length) - 1 : here, 1)
  if (at < 0 && item.goToNext?.loop) at = stepSlide(order, -1, 1)
  const slide = order[at]
  if (!slide || at === here) return null
  return { type: 'slide', itemId: item.id, slideIndex: at, slide }
}

/** What a card says of a slide that goes on by itself: after how long, and whether that is back to the first. */
export interface GoToNextMark {
  seconds: number
  loops: boolean
}

/** The marks of a presentation's cards, by slide id: none for a slide that stays up. */
export const goToNextMarks = (item: ServiceItem): ReadonlyMap<Id, GoToNextMark> => {
  const marks = new Map<Id, GoToNextMark>()
  if (item.slides.every((slide) => goToNextOf(item, slide) === null)) return marks
  playbackOrder(item).forEach((slide, at) => {
    const seconds = goToNextOf(item, slide)
    const next = seconds === null ? null : goToNextSlide(item, { type: 'slide', itemId: item.id, slideIndex: at, slide })
    if (seconds === null || !next) return
    // A slide the order repeats goes back to the first only if every one of its turns does.
    marks.set(slide.id, { seconds, loops: next.slideIndex <= at && marks.get(slide.id)?.loops !== false })
  })
  return marks
}

/** A time as the cards and the menu write it: 10 s, and 2:30 from 100 seconds on. */
export const goToNextLabel = (seconds: number): string => {
  if (seconds < 100) return inSeconds(String(seconds).replace('.', decimalMark()))
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
