/**
 * A theme's named text boxes, and how a slide's text boxes find theirs.
 *
 * A theme styles more than one kind of words: a sermon point has a title and
 * its text, a reading has the verse and its reference. ProPresenter matches a
 * slide's text boxes to its theme's by name, and a church that has used it for
 * years has named its boxes that way ("points-title", "points-text"). So a
 * theme here holds named boxes too — its main one, called Text, and any others
 * — and a slide's box takes the theme box whose name it shares.
 *
 * Names are matched with case, spaces, dashes and underscores ignored. A name
 * that matches none is read for what it says it is: "points-title" is a
 * title, "Lyrics" is text, "Verse ref" a reference; so a theme with Title and
 * Text boxes styles a ProPresenter slide named its own way without anybody
 * renaming its boxes slide by slide. Anything still unmatched takes the main
 * box, as every text box did before themes had more than one.
 *
 * Each theme box places one slide box: where several share it (two boxes
 * called Text), the first takes its place, opacity, turn and entrance, and
 * the rest only its style, so they are not stacked on top of each other.
 */
import type { Layer, TextLayer, Theme, ThemeTextSlot } from './types'

/** The names the app gives its own text boxes, and the ones the shipped themes style. */
export const TEXT_NAMES = { text: 'Text', title: 'Title', subtitle: 'Subtitle', reference: 'Reference' } as const
export type TextRole = keyof typeof TEXT_NAMES

/** A theme's main box: every theme has it, and a slide box that matches nothing takes it. */
export const MAIN_SLOT = TEXT_NAMES.text
/** The id the main box goes by among a theme's boxes (its others carry ids of their own). */
export const MAIN_SLOT_ID = 'main'

/** A name as matching reads it: case, spacing, dashes, dots and underscores ignored. */
export const normalName = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s_\-.]+/g, ' ')
    .trim()

/** What a name says a box is, checked in this order: a subtitle is not a title. */
const ROLE_WORDS: ReadonlyArray<readonly [TextRole, RegExp]> = [
  ['subtitle', /\b(sub ?titles?|sub ?headings?|tag ?line|strap ?line)\b/],
  ['title', /\b(titles?|headings?|header|headline)\b/],
  ['reference', /\b(ref|refs|reference|references|citation|attribution|source|credit)\b/],
  ['text', /\b(text|texts|body|lyrics?|words|content|main|verses?|scripture|points?|notes?|paragraph)\b/]
]

/** What a box's name says it is, or null when it says nothing (a line of a song, an old default name). */
export const roleOf = (name: string): TextRole | null => {
  const n = normalName(name)
  for (const [role, words] of ROLE_WORDS) if (words.test(n)) return role
  return null
}

/** Every box a theme styles, its main one first. */
export const themeSlots = (theme: Theme): ThemeTextSlot[] => [
  {
    id: MAIN_SLOT_ID,
    name: MAIN_SLOT,
    style: theme.textStyle,
    rect: theme.textRect ?? null,
    ...(typeof theme.textOpacity === 'number' ? { opacity: theme.textOpacity } : {}),
    ...(typeof theme.textRotation === 'number' ? { rotation: theme.textRotation } : {}),
    ...(theme.textEntrance ? { entrance: theme.textEntrance } : {}),
    sampleText: theme.sampleText
  },
  ...(theme.textSlots ?? [])
]

export interface SlotMatch {
  slot: ThemeTextSlot
  /** Whether this box is the one the theme box places (its rect, opacity, turn and entrance). */
  place: boolean
}

/** Which theme box each of the slide's text boxes takes, by layer id. */
export function matchSlots(layers: readonly Layer[], theme: Theme): Map<string, SlotMatch> {
  const slots = themeSlots(theme)
  const byName = new Map<string, number>()
  const byRole = new Map<TextRole, number>()
  slots.forEach((slot, i) => {
    const key = normalName(slot.name)
    if (!byName.has(key)) byName.set(key, i)
    const role = roleOf(slot.name)
    if (role && !byRole.has(role)) byRole.set(role, i)
  })
  const texts = layers.filter((l): l is TextLayer => l.kind === 'text')
  const chosen = new Map<string, { index: number; named: boolean }>()
  for (const layer of texts) {
    const exact = byName.get(normalName(layer.name))
    const role = exact === undefined ? roleOf(layer.name) : null
    const viaRole = role ? byRole.get(role) : undefined
    const index = exact ?? viaRole
    chosen.set(layer.id, index === undefined ? { index: 0, named: false } : { index, named: true })
  }
  // Each theme box places one slide box: the first that asked for it by name, else the first that fell to it.
  const placer = new Map<number, string>()
  for (const named of [true, false]) {
    for (const layer of texts) {
      const c = chosen.get(layer.id)!
      if (c.named === named && !placer.has(c.index)) placer.set(c.index, layer.id)
    }
  }
  const out = new Map<string, SlotMatch>()
  for (const layer of texts) {
    const c = chosen.get(layer.id)!
    out.set(layer.id, { slot: slots[c.index], place: placer.get(c.index) === layer.id })
  }
  return out
}

/** A slot's opacity, turn and entrance, each only when it sets one (absent leaves the slide's). */
export const slotWords = (slot: ThemeTextSlot): Partial<Pick<Layer, 'opacity' | 'rotation' | 'entrance'>> => ({
  ...(typeof slot.opacity === 'number' ? { opacity: slot.opacity } : {}),
  ...(typeof slot.rotation === 'number' ? { rotation: slot.rotation } : {}),
  ...(slot.entrance ? { entrance: slot.entrance } : {})
})

/** A slide's text box as its theme box makes it: the style always; the place and the rest on the one it places. */
export const styledBySlot = (layer: TextLayer, match: SlotMatch): TextLayer => ({
  ...layer,
  style: { ...match.slot.style },
  ...(match.place ? { ...(match.slot.rect ? { rect: { ...match.slot.rect } } : {}), ...slotWords(match.slot) } : {})
})

/** Every text box of `layers` restyled by `theme`'s boxes; anything else as it is. */
export const themeTextLayers = (layers: readonly Layer[], theme: Theme): Layer[] => {
  const match = matchSlots(layers, theme)
  return layers.map((l) => (l.kind === 'text' ? styledBySlot(l, match.get(l.id)!) : l))
}

/** The name a new text box gets where `taken` names are already used: Text, then Text 2, Text 3… */
export const freeName = (base: string, taken: readonly string[]): string => {
  const used = new Set(taken.map(normalName))
  if (!used.has(normalName(base))) return base
  for (let n = 2; ; n += 1) if (!used.has(normalName(`${base} ${n}`))) return `${base} ${n}`
}
