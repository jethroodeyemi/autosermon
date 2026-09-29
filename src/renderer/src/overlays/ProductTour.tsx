/**
 * The interactive walkthrough that runs after onboarding.
 *
 * Each step points at a real element via `data-tour="…"`, dims everything
 * else, and explains what that control does. Steps can switch screens or open
 * panels first, and the tour waits for the element to actually exist rather
 * than pointing at empty space — a step whose target never appears is skipped
 * instead of stranding the operator.
 *
 * Escape, Skip and the backdrop all end it; the arrow keys move between steps.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from '@/store'
import { Button } from '@/components/ui'
import s from './tour.module.css'
import { isMac, keyLabel } from '@/lib/chord'

export interface TourStep {
  id: string
  /** `data-tour` value of the element to spotlight. Omit for a centred card. */
  target?: string
  title: string
  body: string
  /** Run before the step shows — switch screens, open a panel. */
  before?: () => void
  /** Preferred side; the tour flips it when there is no room. */
  place?: 'top' | 'bottom' | 'left' | 'right'
}

/** Padding around the highlighted element, in px. */
const PAD = 6
/** How long to wait for a target to appear before skipping the step. */
const TARGET_TIMEOUT_MS = 1200

const STEPS: TourStep[] = [
  {
    id: 'detected',
    target: 'detected',
    title: 'Scripture, without looking it up',
    body: 'This is what AutoSermon is for. As the sermon is preached, every reference it hears lands here — parsed straight from “Romans 8:28”, or matched by AI from a paraphrase — with the confidence behind it.',
    place: 'right',
    before: () => useStore.getState().setScreen('verses')
  },
  {
    id: 'transcript',
    target: 'transcript',
    title: 'Where the words come in',
    body: 'Press Start and the app listens to the room. The transcript scrolls here with detected references marked inside it, so you can see what it heard as well as what it matched.',
    place: 'left',
    before: () => useStore.getState().setScreen('verses')
  },
  {
    id: 'program',
    target: 'program',
    title: 'What the congregation sees',
    body: 'Send a verse and it lands here first — the program panel mirrors the audience output exactly. In Auto mode the top match arrives on its own. Clear blanks it without stopping the service.',
    place: 'left',
    before: () => useStore.getState().setScreen('verses')
  },
  {
    id: 'audience',
    target: 'audience',
    title: 'Going live',
    body: 'This sends the program to your outputs, and takes it back. It stays lit while anything is showing.',
    place: 'bottom'
  },
  {
    id: 'playlist',
    target: 'playlist',
    title: 'Your order of service',
    body: 'Playlists hold one service’s running order — songs, readings, announcements. Click an item to load its slides.',
    place: 'right',
    before: () => {
      const st = useStore.getState()
      st.setScreen('service')
      // The sidebar only renders this pane on its own tab, so a tour that
      // arrives with Library or Notes open would spotlight nothing.
      st.setLeftTab('playlist')
    }
  },
  {
    id: 'slides',
    target: 'slides',
    title: 'Slides',
    body: `Click a slide to send it straight to your outputs — there is no preview stage. ${isMac ? '⌘-click' : 'Ctrl-click'} to select several, right-click for everything else.`,
    place: 'left',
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
    title: 'The rest of the app',
    body: 'Timer runs the countdown and the service schedule, Recorder captures audio and video, and the Assistant answers questions about what is on screen.',
    place: 'bottom'
  },
  {
    id: 'search',
    target: 'search',
    title: 'Find anything',
    body: `Search every song, slide and verse in your library. ${keyLabel('Mod+K')} opens it from anywhere.`,
    place: 'bottom'
  },
  {
    id: 'account',
    target: 'account',
    title: 'Settings live here',
    body: 'Audio input, outputs, translations, AI providers and hotkeys are all behind this menu.',
    place: 'left'
  }
]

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

/** Resolves once the element exists, or null if it never turns up. */
const waitForTarget = (name: string, signal: AbortSignal): Promise<Element | null> =>
  new Promise((resolve) => {
    const find = (): Element | null => document.querySelector(`[data-tour="${name}"]`)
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

  const [index, setIndex] = useState(0)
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
      setIndex(0)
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
        // The target is not on screen — a workspace turned off, say. Move past
        // it rather than spotlighting nothing; if it was the last step, end.
        setIndex((i) => {
          if (i + 1 < STEPS.length) return i + 1
          finish()
          return i
        })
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
    if (!open || !started || !step?.target) return
    const track = (): void => {
      const el = document.querySelector(`[data-tour="${step.target}"]`)
      if (el) setRect(rectOf(el))
    }
    window.addEventListener('resize', track)
    window.addEventListener('scroll', track, true)
    return () => {
      window.removeEventListener('resize', track)
      window.removeEventListener('scroll', track, true)
    }
  }, [open, started, step?.target])

  const next = useCallback(() => {
    if (index + 1 >= STEPS.length) finish()
    else setIndex(index + 1)
  }, [index, finish])

  const back = useCallback(() => setIndex((i) => Math.max(0, i - 1)), [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        finish()
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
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

  const last = index + 1 === STEPS.length

  return (
    <div className={s.root} role="dialog" aria-modal="true" aria-label={`Tour: ${step.title}`}>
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

      <div ref={cardRef} className={s.card} style={cardPosition(rect, step.place)}>
        <div className={s.head}>
          <span className={s.count}>
            {index + 1} / {STEPS.length}
          </span>
          <h2 className={s.title}>{step.title}</h2>
        </div>
        <p className={s.body}>{step.body}</p>
        <div className={s.foot}>
          <button type="button" className={s.skip} onClick={finish}>
            Skip tour
          </button>
          <span className={s.dots} aria-hidden>
            {STEPS.map((st, i) => (
              <span key={st.id} className={i === index ? s.dotOn : s.dot} />
            ))}
          </span>
          {index > 0 && (
            <Button size="sm" onClick={back}>
              Back
            </Button>
          )}
          <Button size="sm" variant="primary" onClick={next}>
            {last ? 'Done' : 'Next'}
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
