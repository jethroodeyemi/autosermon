/**
 * The clock behind the Go to next timer (shared/go-to-next.ts): the slide sent
 * live from this computer goes on to the next by itself.
 *
 * It starts with the slide, however it was sent (a click, Next, the phone, a
 * voice command), and ends with it: anything else going up, or a Clear, and
 * nothing goes on. A slide mirrored from another desk (sync) starts nothing
 * here; that desk moves it on. A time changed while its slide is up counts
 * from the change.
 */
import type { Id, ProgramContent, ServiceItem, Slide } from '@shared/types'
import { goToNextAt, goToNextOf, goToNextSlide, videoSeconds } from '@shared/go-to-next'
import { playbackOrder, slidePosition, type SlideContent } from '@shared/stage'

export interface GoToNextDeps {
  /** What is on the screens. */
  content: () => ProgramContent | null
  item: (id: Id) => ServiceItem | undefined
  /** A video's length in seconds, when it is known. */
  length: (assetId: Id) => number | undefined
  /** Sends the next slide live. */
  show: (content: SlideContent) => void
  /** The time it goes on has changed, with no change to the screens to say so. */
  changed: () => void
}

export interface GoToNextClock {
  /** A slide was sent live: its wait starts, also when it is the one already up. */
  sent: (content: ProgramContent) => void
  /** What the screens have now; another slide, or none, ends the wait. */
  seen: (content: ProgramContent | null) => void
  /** The library changed: the slide's time, its presentation's, or what comes next. */
  refresh: () => void
  /** A video's length was read in after its slide went up. */
  lengthRead: () => void
  /** When it goes on, in wall-clock ms; undefined while it stays. */
  nextAt: () => number | undefined
  stop: () => void
}

const keyOf = (content: ProgramContent | null): string | null =>
  content?.type === 'slide' ? `${content.itemId}:${content.slideIndex}:${content.slide.id}` : null

export const goToNextClock = (deps: GoToNextDeps): GoToNextClock => {
  /** The slide sent from here that is up: which, when it went up, and the wait it was given. */
  let up: { key: string; at: number; wait: string | null } | null = null
  let due: number | undefined
  let timer: ReturnType<typeof setTimeout> | null = null

  const disarm = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    due = undefined
  }

  /** The slide as the library has it now; the copy that is up, once it is deleted. */
  const slideNow = (item: ServiceItem, content: SlideContent): Slide => playbackOrder(item)[slidePosition(item, content)] ?? content.slide

  const go = (): void => {
    disarm()
    const content = deps.content()
    if (!up || content?.type !== 'slide' || keyOf(content) !== up.key) return
    const next = goToNextSlide(deps.item(content.itemId), content)
    if (next) deps.show(next)
    else deps.changed()
  }

  /** Works the wait out again, counting from `from`; one that is what it was is left running. */
  const arm = (from: number): void => {
    const content = deps.content()
    if (!up || content?.type !== 'slide') return
    const item = deps.item(content.itemId)
    const slide = item && slideNow(item, content)
    const after = item && slide ? goToNextOf(item, slide) : null
    const goes = item && slide && after !== null && goToNextSlide(item, content) !== null
    const video = goes ? videoSeconds(slide, deps.length) : 0
    const wait = goes ? `${after}|${video}` : null
    if (wait === up.wait) return
    up.wait = wait
    disarm()
    if (!goes) return
    due = goToNextAt(up.at, from, video, after)
    timer = setTimeout(go, Math.max(0, due - Date.now()))
  }

  /** The same, and the screens told when it comes to another time. */
  const again = (from: () => number): void => {
    if (!up) return
    const was = due
    arm(from())
    if (due !== was) deps.changed()
  }

  return {
    sent: (content) => {
      disarm()
      const key = keyOf(content)
      up = key === null ? null : { key, at: Date.now(), wait: null }
      if (up) arm(up.at)
    },
    seen: (content) => {
      if (!up || keyOf(content) === up.key) return
      up = null
      disarm()
    },
    refresh: () => again(() => Date.now()),
    lengthRead: () => again(() => up?.at ?? Date.now()),
    nextAt: () => due,
    stop: () => {
      up = null
      disarm()
    }
  }
}
