/**
 * The interactive walkthrough that runs after onboarding.
 *
 * Each step points at a real element via `data-tour="…"`, dims everything
 * else, and explains what that control does. Steps can switch screens or open
 * panels first, and the tour waits for the element to actually exist rather
 * than pointing at empty space — a step whose target never appears is skipped
 * instead of stranding the operator, in the direction they were going. Steps
 * on a workspace switched off in Settings → General are left out altogether.
 *
 * Escape, Skip and the backdrop all end it; the arrow keys move between steps.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@/store'
import { Button, useEscapeLayer } from '@/components/ui'
import s from './tour.module.css'
import type { Settings } from '@shared/types'
import { isMac } from '@/lib/chord'
import { hotkeyLabel } from '@/hooks/useHotkeyLabel'

export interface TourStep {
  id: string
  /** `data-tour` value of the element to spotlight. Omit for a centred card. */
  target?: string
  title: string
  /** Its words, or how to write them from the keys Settings → Hotkeys holds. */
  body: string | ((hotkeys: Settings['hotkeys'] | undefined) => string)
  /** Run before the step shows — switch screens, open a panel. */
  before?: () => void
  /** Preferred side; the tour flips it when there is no room. */
  place?: 'top' | 'bottom' | 'left' | 'right'
  /** The workspace its target is on: switched off in Settings → General, the step is left out. */
  feature?: keyof Settings['features']
}

/** Padding around the highlighted element, in px. */
const PAD = 6
/** How long to wait for a target to appear before skipping the step. */
const TARGET_TIMEOUT_MS = 1200

const STEPS: TourStep[] = [
  {
    id: 'detected',
    target: 'detected',
    get title() { return tr('Detected verses') },
    get body() { return tr('Verses heard in the sermon appear here.') },
    place: 'right',
    feature: 'bible',
    before: () => useStore.getState().setScreen('verses')
  },
  {
    id: 'transcript',
    target: 'transcript',
    get title() { return tr('Transcript') },
    get body() { return tr('Press Start and the live transcript appears here.') },
    place: 'left',
    feature: 'bible',
    before: () => useStore.getState().setScreen('verses')
  },
  {
    id: 'program',
    target: 'program',
    get title() { return tr('Program') },
    get body() { return tr('Shows what the congregation sees.') },
    place: 'left',
    feature: 'bible',
    before: () => useStore.getState().setScreen('verses')
  },
  {
    id: 'audience',
    target: 'audience',
    get title() { return tr('Output') },
    get body() { return tr('Turns your screens on or off.') },
    place: 'bottom'
  },
  {
    id: 'library',
    target: 'library',
    get title() { return tr('Library') },
    get body() { return tr('Pick a folder or playlist, then click a presentation to load its slides.') },
    place: 'right',
    feature: 'slides',
    before: () => {
      const st = useStore.getState()
      st.setScreen('service')
      // The sidebar only renders this pane on its own tab, so a tour that
      // arrives with AI notes open would spotlight nothing. It opens on the
      // running order, which is what the step is about.
      st.showPlaylist()
    }
  },
  {
    id: 'slides',
    target: 'slides',
    get title() { return tr('Slides') },
    get body() { return isMac ? tr('Click a slide to send it live, or ⌘-click to select several.') : tr('Click a slide to send it live, or Ctrl-click to select several.') },
    place: 'left',
    feature: 'slides',
    before: () => {
      const st = useStore.getState()
      st.setScreen('service')
      // The grid replaces itself with an empty state when no item is open,
      // taking the target with it; open the first one rather than lose a step.
      if (!st.activeItemId && st.items[0]) st.setActiveItem(st.items[0].id)
    }
  },
  {
    id: 'nav',
    target: 'nav',
    get title() { return tr('Workspaces') },
    get body() { return tr('Switch between workspaces here.') },
    place: 'bottom'
  },
  {
    id: 'search',
    target: 'search',
    get title() { return tr('Search') },
    body: (hotkeys) => {
      const key = hotkeyLabel(hotkeys, 'slideSearch')
      return key ? tr('Find songs, slides and verses from anywhere with {key}.', { key }) : tr('Find songs, slides and verses from anywhere.')
    },
    place: 'bottom'
  },
  {
    id: 'account',
    target: 'account',
    get title() { return tr('Settings') },
    get body() { return tr('Account, settings and shortcuts are in this menu.') },
    place: 'left'
  }
]

/**
 * The nearest step from `from`, itself included, in the direction of travel
 * whose workspace is on; -1 when there is none.
 */
export const stepFrom = (from: number, dir: 1 | -1, features: Settings['features'] | undefined): number => {
  for (let i = from; i >= 0 && i < STEPS.length; i += dir) {
    const feature = STEPS[i].feature
    if (!feature || features?.[feature] !== false) return i
  }
  return -1
}

interface Rect {
  top: number
  left: number
  width: number
  height: number
}

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect()
  return {
    top: Math.max(0, r.top - PAD),
    left: Math.max(0, r.left - PAD),
    width: r.width + PAD * 2,
    height: r.height + PAD * 2
  }
}

/**
 * The element a step points at, on the page showing. Presentation is kept,
 * hidden, while another page shows (App.tsx Freeze), so a part both pages
 * have, such as the transcript, is in the document twice.
 */
const tourTarget = (name: string): Element | null =>
  Array.from(document.querySelectorAll(`[data-tour="${name}"]`)).find((el) => el.checkVisibility()) ?? null

/** Resolves once the element exists, or null if it never turns up. */
const waitForTarget = (name: string, signal: AbortSignal): Promise<Element | null> =>
  new Promise((resolve) => {
    const find = (): Element | null => tourTarget(name)
    const immediate = find()
    if (immediate) return resolve(immediate)

    const started = Date.now()
    const tick = (): void => {
      if (signal.aborted) return resolve(null)
      const el = find()
      if (el) return resolve(el)
      if (Date.now() - started > TARGET_TIMEOUT_MS) return resolve(null)
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

export const ProductTour: React.FC = () => {
  const open = useStore((st) => st.tourOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const patchSettings = useStore((st) => st.patchSettings)
  const hotkeys = useStore((st) => st.settings?.hotkeys)
  const features = useStore((st) => st.settings?.features)

  const [index, setIndex] = useState(0)
  /** Which way the operator is going: a step whose target is missing is passed over that way. */
  const dir = useRef<1 | -1>(1)
  const [rect, setRect] = useState<Rect | null>(null)
  /** False only before the very first target resolves, so the tour never
   *  flashes an un-anchored card on open. After that the previous cut-out
   *  stays put while the next one is located. */
  const [started, setStarted] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)

  const step = STEPS[index]

  const finish = useCallback(() => {
    setOverlay({ tourOpen: false })
    void patchSettings({ ui: { tourDone: true } })
  }, [setOverlay, patchSettings])

  useEffect(() => {
    if (open) {
      dir.current = 1
      setIndex(Math.max(0, stepFrom(0, 1, useStore.getState().settings?.features)))
      setStarted(false)
      setRect(null)
    }
  }, [open])

  /* Prepare the step, then wait for its target before painting anything. */
  useEffect(() => {
    if (!open || !step) return
    const abort = new AbortController()
    step.before?.()

    void (async () => {
      if (!step.target) {
        if (!abort.signal.aborted) {
          setRect(null)
          setStarted(true)
        }
        return
      }
      const el = await waitForTarget(step.target, abort.signal)
      if (abort.signal.aborted) return
      if (!el) {
        /*
         * The target is not on screen. Move past it the way the operator was
         * going rather than spotlighting nothing: Back skipped forwards onto
         * the same step again. Back with nothing before it returns to where it
         * came from; forwards with nothing after it ends the tour.
         */
        const on = useStore.getState().settings?.features
        const to = stepFrom(index + dir.current, dir.current, on)
        const ahead = to < 0 && dir.current < 0 ? stepFrom(index + 1, 1, on) : -1
        if (to >= 0) setIndex(to)
        else if (ahead >= 0) {
          dir.current = 1
          setIndex(ahead)
        } else finish()
        return
      }
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      setRect(rectOf(el))
      setStarted(true)
    })()

    return () => abort.abort()
  }, [open, index, finish]) // eslint-disable-line react-hooks/exhaustive-deps

  /* Keep the cut-out on the element while the window resizes or scrolls. */
  useLayoutEffect(() => {
    const target = step?.target
    if (!open || !started || !target) return
    const track = (): void => {
      const el = tourTarget(target)
      if (el) setRect(rectOf(el))
    }
    window.addEventListener('resize', track)
    window.addEventListener('scroll', track, true)
    return () => {
      window.removeEventListener('resize', track)
      window.removeEventListener('scroll', track, true)
    }
  }, [open, started, step?.target])

  // The steps whose workspace is on: the count, the dots and Back go by these.
  const shown = useMemo(() => STEPS.map((_, i) => i).filter((i) => stepFrom(i, 1, features) === i), [features])
  const earlier = stepFrom(index - 1, -1, features)

  const next = useCallback(() => {
    const to = stepFrom(index + 1, 1, useStore.getState().settings?.features)
    dir.current = 1
    if (to < 0) finish()
    else setIndex(to)
  }, [index, finish])

  const back = useCallback(() => {
    const to = stepFrom(index - 1, -1, useStore.getState().settings?.features)
    if (to < 0) return
    dir.current = -1
    setIndex(to)
  }, [index])

  // Escape ends the tour, unless something opened over it takes the key first.
  useEscapeLayer(open, finish)

  /*
   * The card takes the keyboard once it shows, so Space and the section letters
   * pressed during the tour are not the live deck's.
   */
  useEffect(() => {
    const card = cardRef.current
    if (open && started && card && !card.contains(document.activeElement)) card.focus({ preventScroll: true })
  }, [open, started])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault()
        next()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        back()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, next, back, finish])

  if (!open || !step || !started) return null

  const last = stepFrom(index + 1, 1, features) < 0

  return (
    <div className={s.root} role="dialog" aria-modal="true" aria-label={tr('Tour: {title}', { title: step.title })}>
      {/* Four panes around the target leave a real hole, so the highlighted
          control keeps its own colours instead of being tinted. */}
      {rect ? (
        <>
          <div className={s.shade} style={{ top: 0, left: 0, right: 0, height: rect.top }} onClick={finish} />
          <div
            className={s.shade}
            style={{ top: rect.top, left: 0, width: rect.left, height: rect.height }}
            onClick={finish}
          />
          <div
            className={s.shade}
            style={{ top: rect.top, left: rect.left + rect.width, right: 0, height: rect.height }}
            onClick={finish}
          />
          <div
            className={s.shade}
            style={{ top: rect.top + rect.height, left: 0, right: 0, bottom: 0 }}
            onClick={finish}
          />
          <div
            className={s.ring}
            style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
          />
        </>
      ) : (
        <div className={s.shade} style={{ inset: 0 }} onClick={finish} />
      )}

      <div ref={cardRef} className={s.card} style={{ ...cardPosition(rect, step.place), outline: 'none' }} tabIndex={-1}>
        <div className={s.head}>
          <span className={s.count}>
            {shown.indexOf(index) + 1} / {shown.length}
          </span>
          <h2 className={s.title}>{step.title}</h2>
        </div>
        <p className={s.body}>{typeof step.body === 'function' ? step.body(hotkeys) : step.body}</p>
        <div className={s.foot}>
          <button type="button" className={s.skip} onClick={finish}>
            {tr('Skip tour')}
          </button>
          <span className={s.dots} aria-hidden>
            {shown.map((i) => (
              <span key={STEPS[i].id} className={i === index ? s.dotOn : s.dot} />
            ))}
          </span>
          {earlier >= 0 && (
            <Button size="sm" onClick={back}>
              {tr('Back')}
            </Button>
          )}
          <Button size="sm" variant="primary" onClick={next}>
            {last ? tr('Done') : tr('Next')}
          </Button>
        </div>
      </div>
    </div>
  )
}

const CARD_W = 320
const CARD_H = 190
const GAP = 14

/** Places the card beside the cut-out, flipping when it would run off-screen. */
function cardPosition(rect: Rect | null, place: TourStep['place'] = 'bottom'): React.CSSProperties {
  if (!rect) {
    return { top: '50%', left: '50%', transform: 'translate(-50%,-50%)' }
  }
  const vw = window.innerWidth
  const vh = window.innerHeight
  const clampX = (x: number): number => Math.min(Math.max(12, x), vw - CARD_W - 12)
  const clampY = (y: number): number => Math.min(Math.max(12, y), vh - CARD_H - 12)

  const fits = {
    bottom: rect.top + rect.height + GAP + CARD_H < vh,
    top: rect.top - GAP - CARD_H > 0,
    right: rect.left + rect.width + GAP + CARD_W < vw,
    left: rect.left - GAP - CARD_W > 0
  }
  const order: Array<NonNullable<TourStep['place']>> = [place, 'bottom', 'top', 'right', 'left']
  const side = order.find((p) => fits[p]) ?? 'bottom'

  switch (side) {
    case 'top':
      return { top: clampY(rect.top - GAP - CARD_H), left: clampX(rect.left + rect.width / 2 - CARD_W / 2) }
    case 'left':
      return { top: clampY(rect.top + rect.height / 2 - CARD_H / 2), left: clampX(rect.left - GAP - CARD_W) }
    case 'right':
      return { top: clampY(rect.top + rect.height / 2 - CARD_H / 2), left: clampX(rect.left + rect.width + GAP) }
    default:
      return { top: clampY(rect.top + rect.height + GAP), left: clampX(rect.left + rect.width / 2 - CARD_W / 2) }
  }
}
