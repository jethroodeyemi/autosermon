/**
 * New words in a text box that stays up from one slide to the next (a lower
 * third's line, a prayer point's tag) that move rather than cut: the old words
 * cross-fade with the new, or leave by the box's exit as the new ones come in
 * by its entrance (shared/motion.ts, LayerMotion.change). The box itself — its
 * fill, its place — stays; only its words turn over.
 *
 * Each element is named by the key it is drawn under, so a box carried on
 * from slide to slide (handover.ts) is followed across them.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Layer, MotionChange, TextLayer } from '@shared/types'
import { WORDS_FADE_MS, entrancesOf, exitsOf, stepsSpan } from '@shared/motion'

export interface WordTurn {
  /** The box as it was, with the words leaving. */
  old: TextLayer
  mode: Exclude<MotionChange, 'cut'>
  /** The words that came in: a turn is made once for them, however often the slide is drawn. */
  text: string
  /** When the old words are gone, by performance.now(). */
  until: number
}

interface State {
  turns: ReadonlyMap<string, WordTurn>
  /** How often each element's words have turned: the new words are drawn afresh, their entrance played again, with each. */
  counts: ReadonlyMap<string, number>
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** How long an old set of words takes to go and the new to come. */
const turnSpan = (old: TextLayer, next: TextLayer, mode: WordTurn['mode']): number =>
  mode === 'fade' ? WORDS_FADE_MS : Math.max(stepsSpan(exitsOf(old), old), stepsSpan(entrancesOf(next), next))

export function useWordTurns(layers: readonly Layer[], keyOf: (layer: Layer) => string, enabled: boolean): State {
  const shown = useRef(new Map<string, TextLayer>())
  const [state, setState] = useState<State>({ turns: new Map(), counts: new Map() })

  // Worked out while drawing, so the frame the new words arrive in already has the old ones going.
  let next: { turns: Map<string, WordTurn>; counts: Map<string, number> } | null = null
  if (enabled) {
    for (const layer of layers) {
      if (layer.kind !== 'text' || layer.visible === false) continue
      const mode = layer.motion?.change
      if (mode !== 'fade' && mode !== 'again') continue
      const key = keyOf(layer)
      const was = shown.current.get(key)
      if (!was || was.text === layer.text || (next ?? state).turns.get(key)?.text === layer.text) continue
      next ??= { turns: new Map(state.turns), counts: new Map(state.counts) }
      next.turns.set(key, { old: was, mode, text: layer.text, until: now() + turnSpan(was, layer, mode) + 60 })
      next.counts.set(key, (next.counts.get(key) ?? 0) + 1)
    }
  }
  if (next) setState(next)

  useLayoutEffect(() => {
    const words = new Map<string, TextLayer>()
    for (const layer of layers) if (layer.kind === 'text' && layer.visible !== false && layer.motion?.change) words.set(keyOf(layer), layer)
    shown.current = words
  })

  // Old words that have gone are let go.
  useEffect(() => {
    if (state.turns.size === 0) return
    const soonest = Math.min(...Array.from(state.turns.values(), (t) => t.until))
    const id = window.setTimeout(
      () =>
        setState((cur) => {
          // A timer's delay is whole milliseconds and can run a little before the mark: words due within a frame have gone.
          const at = now() + 16
          const kept = new Map(Array.from(cur.turns).filter(([, t]) => t.until > at))
          // None due yet: a new map all the same, so this effect looks again rather than leaving the old words for good.
          return { turns: kept.size === cur.turns.size ? new Map(cur.turns) : kept, counts: cur.counts }
        }),
      Math.ceil(Math.max(0, soonest - now()))
    )
    return () => window.clearTimeout(id)
  }, [state.turns])

  return state
}
