/**
 * How a prop or a message comes up over the slide, and goes: its type, how
 * long it takes and the side it comes from. Props have one and messages have
 * another, as in ProPresenter (Transition, under each tab).
 *
 * Drawn for what is moving, not for the whole screen: a notice in a corner
 * slides in from just out of sight, a wipe crosses its own box rather than an
 * empty screen, and a zoom is about its middle.
 *
 * The screens, the preview and the browser display draw the same thing: what
 * overlayMove says, with keyframes from motion.ts's style sheet. The way out
 * has keyframes of its own, since an animation that is only told to run the
 * other way does not start again.
 */
import { tr, trx } from './i18n'
import { fixed, inSeconds } from './units'
import type { Layer, OverlayTransition, OverlayTransitionKind, Slide, SlideCanvas, TransitionSide } from './types'
import { exitSpan, movesByItself } from './motion'
import { placePage, sizeOf } from './sizes'
import { shownLayers } from './visibility'

/** The types, in the order they are offered. */
export const OVERLAY_TRANSITIONS: ReadonlyArray<{ kind: OverlayTransitionKind; label: string }> = [
  { kind: 'none', get label() { return tr('None') } },
  { kind: 'fade', get label() { return tr('Fade') } },
  { kind: 'slide', get label() { return trx('transition', 'Slide') } },
  { kind: 'wipe', get label() { return tr('Wipe') } },
  { kind: 'zoom', get label() { return tr('Zoom') } },
  { kind: 'blur', get label() { return tr('Blur') } }
]

export const TRANSITION_SIDES: readonly TransitionSide[] = ['left', 'right', 'top', 'bottom']

/** Whether a type comes from a side. */
export const comesFromSide = (kind: OverlayTransitionKind): boolean => kind === 'slide' || kind === 'wipe'

/** The longest a transition may take. */
export const TRANSITION_MAX_MS = 5000

/** How long it runs, in ms; none is a cut. */
export const transitionMs = (t: OverlayTransition): number => (t.kind === 'none' ? 0 : Math.max(0, t.duration))

/** "Slide, 0.6 s": what is chosen, in words. */
export const transitionText = (t: OverlayTransition): string => {
  const label = OVERLAY_TRANSITIONS.find((o) => o.kind === t.kind)?.label ?? tr('Fade')
  return t.kind === 'none' ? label : `${label}, ${inSeconds(fixed(t.duration / 1000, 1))}`
}

/**
 * Whether a prop's or a message's layers move by themselves (the Animations
 * in its editor), and how long the slowest takes to go. One whose layers do
 * plays those rather than the transition.
 */
export const overlayMotion = (slide: Slide): { own: boolean; exitMs: number } => {
  const shown = shownLayers(slide.layers)
  return { own: shown.some(movesByItself), exitMs: exitSpan(shown) }
}

/** Room around a layer for its shadow, in slide units. */
const EDGE = 40

/** The part of the screen a slide's layers cover, as parts of its width and height; all the slide takes when it has a background. */
const coverOf = (slide: Slide, screen: SlideCanvas): { left: number; top: number; right: number; bottom: number } => {
  const page = sizeOf(slide)
  const on = placePage(page, screen)
  const across = (x: number): number => Math.min(1, Math.max(0, (on.x + Math.min(page.width, Math.max(0, x)) * on.scale) / screen.width))
  const down = (y: number): number => Math.min(1, Math.max(0, (on.y + Math.min(page.height, Math.max(0, y)) * on.scale) / screen.height))
  const layers = slide.background.type === 'none' ? shownLayers(slide.layers).filter((l) => l.visible !== false) : []
  if (layers.length === 0) return { left: across(0), top: down(0), right: across(page.width), bottom: down(page.height) }
  const spans = layers.map((l: Layer) => {
    const turn = ((l.rotation || 0) * Math.PI) / 180
    const w = Math.abs(l.rect.w * Math.cos(turn)) + Math.abs(l.rect.h * Math.sin(turn))
    const h = Math.abs(l.rect.w * Math.sin(turn)) + Math.abs(l.rect.h * Math.cos(turn))
    const x = l.rect.x + l.rect.w / 2
    const y = l.rect.y + l.rect.h / 2
    return [x - w / 2, y - h / 2, x + w / 2, y + h / 2] as const
  })
  return {
    left: across(Math.min(...spans.map((s) => s[0])) - EDGE),
    top: down(Math.min(...spans.map((s) => s[1])) - EDGE),
    right: across(Math.max(...spans.map((s) => s[2])) + EDGE),
    bottom: down(Math.max(...spans.map((s) => s[3])) + EDGE)
  }
}

const pct = (part: number): string => `${Math.round(part * 1000) / 10}%`

const EASE: Readonly<Record<Exclude<OverlayTransitionKind, 'none'>, [way: string, back: string]>> = {
  fade: ['ease', 'ease'],
  slide: ['cubic-bezier(0.33, 1, 0.68, 1)', 'cubic-bezier(0.32, 0, 0.67, 0)'],
  wipe: ['ease-in-out', 'ease-in-out'],
  zoom: ['cubic-bezier(0.33, 1, 0.68, 1)', 'cubic-bezier(0.32, 0, 0.67, 0)'],
  blur: ['cubic-bezier(0.33, 1, 0.68, 1)', 'cubic-bezier(0.32, 0, 0.67, 0)']
}

/** A transition's CSS animation, coming up or going; none for a cut. */
export const overlayAnimation = (t: OverlayTransition, leaving: boolean): string | undefined => {
  const ms = transitionMs(t)
  if (t.kind === 'none' || ms === 0) return undefined
  return `ov-${t.kind}-${leaving ? 'out' : 'in'} ${ms}ms ${EASE[t.kind][leaving ? 1 : 0]} both`
}

/**
 * How one slide comes up, or goes, by a transition: the CSS properties of a
 * box the size of the screen that holds it. `screen` is that screen's size,
 * the slide's own when it does not say, and `scale` how large it is drawn.
 */
export const overlayMove = (
  t: OverlayTransition,
  slide: Slide,
  leaving: boolean,
  scale = 1,
  screen: SlideCanvas = sizeOf(slide)
): Record<string, string> => {
  const animation = overlayAnimation(t, leaving)
  if (!animation) return {}
  const move: Record<string, string> = { animation }
  if (t.kind === 'blur') move['--ov-blur'] = `${Math.max(1, Math.round(24 * scale * 10) / 10)}px`
  if (t.kind === 'fade' || t.kind === 'blur') return move
  const at = coverOf(slide, screen)
  if (t.kind === 'zoom') move['transform-origin'] = `${pct((at.left + at.right) / 2)} ${pct((at.top + at.bottom) / 2)}`
  // Just past the edge it comes from.
  if (t.kind === 'slide') {
    move['--ov-away'] = {
      left: `translateX(-${pct(at.right)})`,
      right: `translateX(${pct(1 - at.left)})`,
      top: `translateY(-${pct(at.bottom)})`,
      bottom: `translateY(${pct(1 - at.top)})`
    }[t.side]
  }
  // From where its box begins on that side to where it ends.
  if (t.kind === 'wipe') {
    const [none, whole] = {
      left: [`inset(0 ${pct(1 - at.left)} 0 0)`, `inset(0 ${pct(1 - at.right)} 0 0)`],
      right: [`inset(0 0 0 ${pct(at.right)})`, `inset(0 0 0 ${pct(at.left)})`],
      top: [`inset(0 0 ${pct(1 - at.top)} 0)`, `inset(0 0 ${pct(1 - at.bottom)} 0)`],
      bottom: [`inset(${pct(at.bottom)} 0 0 0)`, `inset(${pct(at.top)} 0 0 0)`]
    }[t.side]
    move['--ov-none'] = none!
    move['--ov-whole'] = whole!
  }
  return move
}

/** The same as a style attribute's text, for the browser display. */
export const overlayStyle = (t: OverlayTransition, slide: Slide, leaving: boolean, screen?: SlideCanvas): string =>
  Object.entries(overlayMove(t, slide, leaving, 1, screen))
    .map(([name, value]) => `${name}:${value}`)
    .join(';')
