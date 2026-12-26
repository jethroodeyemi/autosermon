/**
 * Transition, under the Props tab and under the Messages tab: how what is in
 * that tab comes up and goes.
 *
 * As ProPresenter's: the types in a list, a click on one takes it, and beside
 * them a preview that plays it, on something of the operator's own, with its
 * side and its length. Props have one and messages another, each kept in
 * settings and used by every screen.
 */
import { tr } from '@shared/i18n'
import { fixed, inSeconds } from '@shared/units'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { OverlayTransition, OverlayTransitionKind, Slide, TransitionSide } from '@shared/types'
import { CANVAS, DEFAULT_OVERLAY_TRANSITION } from '@shared/defaults'
import { OVERLAY_TRANSITIONS, comesFromSide, overlayMove, transitionMs, transitionText } from '@shared/overlay-transition'
import { useStore } from '@/store'
import { Popover, Segmented, cx, useToast } from '@/components/ui'
import { SlideViewAuto } from '@/components/slide/SlideView'
import type { SlideViewProps } from '@/components/slide/SlideView'
import { useAssetResolver } from './SlideCard'
import r from './rail.module.css'

/** What the preview plays a transition on. */
export interface TransitionSample {
  slide: Slide
  message?: SlideViewProps['message']
}

/** How long the preview holds the sample up, and then leaves it away. */
const UP_MS = 900
const AWAY_MS = 450
/** The slider's ends, in ms. */
const SHORTEST = 100
const LONGEST = 3000
/** How long the slider rests before it is saved. */
const HOLD_MS = 250

const SIDES: Array<{ value: TransitionSide; label: string }> = [
  { value: 'left', get label() { return tr('Left') } },
  { value: 'right', get label() { return tr('Right') } },
  { value: 'top', get label() { return tr('Top') } },
  { value: 'bottom', get label() { return tr('Bottom') } }
]

/** The sample coming up and going, over and over, from the start at every change. */
const TransitionPreview: React.FC<{ transition: OverlayTransition; sample: TransitionSample }> = ({ transition, sample }) => {
  const resolveAsset = useAssetResolver()
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.1)
  useLayoutEffect(() => {
    if (box.current) setScale(box.current.clientWidth / CANVAS.width)
  }, [])
  const { kind, side, duration } = transition
  const [beat, setBeat] = useState({ n: 0, up: true })
  useEffect(() => setBeat((b) => ({ n: b.n + 1, up: true })), [kind, side, duration])
  useEffect(() => {
    const id = window.setTimeout(
      () => setBeat((b) => (b.up ? { ...b, up: false } : { n: b.n + 1, up: true })),
      transitionMs({ kind, side, duration }) + (beat.up ? UP_MS : AWAY_MS)
    )
    return () => window.clearTimeout(id)
  }, [beat, kind, side, duration])
  const { 'transform-origin': transformOrigin, ...move } = overlayMove(transition, sample.slide, !beat.up, scale, CANVAS)
  return (
    <div className={r.transitionPreview} ref={box} aria-hidden>
      <div
        key={beat.n}
        data-transition-preview={beat.up ? 'up' : 'away'}
        style={{ position: 'absolute', inset: 0, transformOrigin, visibility: kind === 'none' && !beat.up ? 'hidden' : undefined, ...move }}
      >
        <SlideViewAuto still frame={CANVAS} slide={sample.slide} message={sample.message} resolveAsset={resolveAsset} />
      </div>
    </div>
  )
}

export const TransitionButton: React.FC<{
  layer: 'props' | 'messages'
  sample: TransitionSample
  /** Said under the choices when some have animations of their own, which play instead. */
  note?: string
}> = ({ layer, sample, note }) => {
  const saved = useStore((st) => st.settings?.[layer]?.transition) ?? DEFAULT_OVERLAY_TRANSITION
  const patchSettings = useStore((st) => st.patchSettings)
  const screen = useStore((st) => st.screen)
  const { push } = useToast()
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ right: number; bottom: number } | null>(null)
  const close = useCallback(() => setPlace(null), [])
  // The column is one panel kept across the pages: what it opened does not stay over the next one.
  useEffect(() => close(), [screen, close])

  const toggle = (): void => {
    // Above the button, from the column's right edge: in a narrow column it reaches over the deck instead of off the window.
    const at = button.current?.parentElement?.getBoundingClientRect()
    setPlace((was) => (was || !at ? null : { right: Math.max(8, window.innerWidth - at.right + 8), bottom: window.innerHeight - at.top + 6 }))
  }
  // From the keys, the types are where they go next; back on the button when it closes.
  const open = place !== null
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    else if (wasOpen.current && (document.activeElement === document.body || document.activeElement === null)) button.current?.focus()
    wasOpen.current = open
  }, [open])

  const save = useCallback(
    (patch: Partial<OverlayTransition>): Promise<unknown> =>
      patchSettings({ [layer]: { transition: patch } }).catch((err: unknown) =>
        push('error', tr('Could not change the transition. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
      ),
    [layer, patchSettings, push]
  )

  /*
   * The length as it is dragged, saved a moment after it rests so a drag is
   * one write rather than thirty, and at once when the tab closes on it.
   */
  const [length, setLength] = useState<number | null>(null)
  const pending = useRef<{ ms: number; timer: number } | null>(null)
  const flush = useCallback((): void => {
    const due = pending.current
    if (!due) return
    pending.current = null
    window.clearTimeout(due.timer)
    void save({ duration: due.ms }).finally(() => {
      if (!pending.current) setLength(null)
    })
  }, [save])
  const latest = useRef(flush)
  latest.current = flush
  useEffect(() => () => latest.current(), [])
  const drag = (ms: number): void => {
    setLength(ms)
    if (pending.current) window.clearTimeout(pending.current.timer)
    pending.current = { ms, timer: window.setTimeout(() => latest.current(), HOLD_MS) }
  }

  const { kind, side } = saved
  const duration = length ?? saved.duration
  const shown = useMemo<OverlayTransition>(() => ({ kind, side, duration }), [kind, side, duration])

  const take = (next: OverlayTransitionKind): void => {
    // From None there is no length to speak of: a cut kept at 0 would come back as another cut.
    void save({ kind: next, ...(next !== 'none' && duration < SHORTEST ? { duration: DEFAULT_OVERLAY_TRANSITION.duration } : {}) })
  }
  /** ↑ and ↓ go through the types and take each, as in any list with one choice. */
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    e.stopPropagation()
    const at = OVERLAY_TRANSITIONS.findIndex((t) => t.kind === kind)
    const next = OVERLAY_TRANSITIONS[at + (e.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    take(next.kind)
    list.current?.querySelector<HTMLElement>(`[data-transition="${next.kind}"]`)?.focus()
  }

  return (
    <>
      <span>{tr('Transition')}</span>
      <button
        ref={button}
        type="button"
        className={cx(r.iconBtn, open && r.iconBtnOn)}
        aria-label={tr('Transition: {name}', { name: transitionText(shown) })}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        {transitionText(shown)}
      </button>
      {place &&
        createPortal(
          <Popover open onClose={close} className={r.transition} style={{ position: 'fixed', ...place }}>
            <div className={r.transitionTypes} role="radiogroup" aria-label={tr('Transition')} ref={list} onKeyDown={onKeyDown}>
              {OVERLAY_TRANSITIONS.map((t) => (
                <button
                  key={t.kind}
                  type="button"
                  role="radio"
                  aria-checked={t.kind === kind}
                  tabIndex={t.kind === kind ? 0 : -1}
                  data-transition={t.kind}
                  className={cx(r.transitionType, t.kind === kind && r.transitionTypeOn)}
                  onClick={() => take(t.kind)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className={r.transitionOptions}>
              <TransitionPreview transition={shown} sample={sample} />
              {/* What a type has no use for keeps its room, so the list beside it holds still from one type to the next. */}
              <label className={r.transitionField} style={{ visibility: kind === 'none' ? 'hidden' : undefined }}>
                <span>{tr('Duration')}</span>
                <input
                  type="range"
                  min={SHORTEST}
                  max={LONGEST}
                  step={100}
                  value={duration}
                  aria-label={tr('Duration')}
                  onChange={(e) => drag(Number(e.target.value))}
                  onPointerUp={flush}
                />
                <span className={r.value}>{inSeconds(fixed(duration / 1000, 1))}</span>
              </label>
              <div className={r.transitionField} style={{ visibility: comesFromSide(kind) ? undefined : 'hidden' }}>
                <span>{tr('From')}</span>
                <Segmented size="xs" value={side} options={SIDES} onChange={(next) => void save({ side: next })} />
              </div>
              {note && <p className={r.transitionNote}>{note}</p>}
            </div>
          </Popover>,
          document.body
        )}
    </>
  )
}
