/**
 * A layer shown only while the slide's text boxes say so: the Layer tab's
 * Visibility, as ProPresenter has it ("Object is shown when all of the
 * following conditions are met: Text does not have text").
 *
 * Asked for from the desk: a theme's accent bar beside its words stood alone
 * on a slide with none. With a condition on the bar ("Text has text"), it goes
 * with the words. The same works for a slide's own layers, a prop's and a
 * message theme's.
 *
 * A condition names a text box. On a slide wearing a theme, the box is found
 * the way the theme finds it (shared/text-slots.ts): by its name, else by
 * what its name says it is, so "Text" finds a song's "Lyrics" box and "Title"
 * a "points-title".
 */
import type { Layer, LayerCondition, LayerShowWhen, TextLayer } from './types'
import { MAIN_SLOT, normalName, roleOf } from './text-slots'

export const LAYER_CONDITION_TESTS = ['has-text', 'no-text'] as const

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A visibility rule as read from disk, a renderer or the assistant; null when it is not one or has no conditions. */
export const coerceShowWhen = (v: unknown): LayerShowWhen | null => {
  if (!isRecord(v) || !Array.isArray(v.conditions)) return null
  const conditions = v.conditions
    .filter(isRecord)
    .map((c): LayerCondition | null => {
      const box = typeof c.box === 'string' ? c.box.trim() : ''
      const test = LAYER_CONDITION_TESTS.includes(c.test as LayerCondition['test']) ? (c.test as LayerCondition['test']) : null
      return box && test ? { box: box.slice(0, 200), test } : null
    })
    .filter((c): c is LayerCondition => c !== null)
    .slice(0, 20)
  return conditions.length ? { match: v.match === 'any' ? 'any' : 'all', conditions } : null
}

/** The slide's text boxes a condition's box name stands for. */
export const boxesNamed = (layers: readonly Layer[], name: string): TextLayer[] => {
  const texts = layers.filter((l): l is TextLayer => l.kind === 'text')
  const want = normalName(name)
  const exact = texts.filter((l) => normalName(l.name) === want)
  if (exact.length) return exact
  const role = roleOf(name)
  if (role) {
    const same = texts.filter((l) => roleOf(l.name) === role)
    if (same.length) return same
  }
  // The main box: a theme gives it whatever box says nothing of what it is.
  if (want === normalName(MAIN_SLOT) || role === 'text') return texts.filter((l) => roleOf(l.name) === null)
  return []
}

/** Whether any box the name stands for has words on it. */
const hasText = (layers: readonly Layer[], name: string): boolean =>
  boxesNamed(layers, name).some((l) => l.visible !== false && l.text.trim() !== '')

/** Whether a layer's conditions hold on a slide of these layers; one without any always shows. */
export const conditionsHold = (layer: Layer, layers: readonly Layer[]): boolean => {
  const when = layer.showWhen
  if (!when || when.conditions.length === 0) return true
  const results = when.conditions.map((c) => (c.test === 'has-text' ? hasText(layers, c.box) : !hasText(layers, c.box)))
  return when.match === 'any' ? results.some(Boolean) : results.every(Boolean)
}

/** The layers a slide shows on the screens: those whose conditions hold. */
export const shownLayers = (layers: readonly Layer[]): Layer[] => {
  if (!layers.some((l) => l.showWhen)) return layers as Layer[]
  return layers.filter((l) => conditionsHold(l, layers))
}
