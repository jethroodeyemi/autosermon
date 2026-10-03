/**
 * How a click picks layers, the way every desktop app does it.
 *
 * The editors added to the selection only with Shift, so on a Mac, where
 * Command-click is how anything is added to a selection, picking a second
 * layer dropped the first: a message theme's bar and its words could not be
 * selected together. Command (Ctrl elsewhere) adds or removes one layer;
 * Shift in the layer list takes every layer from the last one clicked to this
 * one, and on the canvas, where layers have no order to run along, adds or
 * removes one as Command does.
 */

export type PickHow = 'only' | 'toggle' | 'range'

/** What a click asks for: Command or Ctrl toggles, Shift runs a range, nothing picks one. */
export const pickHow = (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): PickHow =>
  e.metaKey || e.ctrlKey ? 'toggle' : e.shiftKey ? 'range' : 'only'

/**
 * The selection after clicking `id`.
 *
 * `order` is the layers in list order; `anchor` the layer last clicked without
 * Shift, where a range starts (the selection's last layer when there is none).
 */
export const pickLayers = (
  order: readonly string[],
  selection: readonly string[],
  anchor: string | null,
  id: string,
  how: PickHow
): string[] => {
  if (how === 'only') return [id]
  if (how === 'toggle') return selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id]
  const from = order.indexOf(anchor ?? selection[selection.length - 1] ?? id)
  const to = order.indexOf(id)
  if (from < 0 || to < 0) return [...selection.filter((x) => x !== id), id]
  const run = order.slice(Math.min(from, to), Math.max(from, to) + 1)
  return [...selection.filter((x) => !run.includes(x)), ...run]
}
