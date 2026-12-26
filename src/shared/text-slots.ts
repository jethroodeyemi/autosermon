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
import { CANVAS } from './defaults'
import { scaleStyle, sizeFactor, sizeOf } from './sizes'
import type { Layer, SlideBoxFit, TextLayer, Theme, ThemeTextSlot } from './types'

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

/**
 * What a name says a box is, checked in this order: a subtitle is not a title.
 * Then the same in the app's other languages, those that start or end in a
 * letter outside a to z with no word edges: the browser display's script has
 * these too, and an old television's browser knows no others.
 */
const ROLE_WORDS: ReadonlyArray<readonly [TextRole, RegExp]> = [
  ['subtitle', /\b(sub ?titles?|sub ?headings?|tag ?line|strap ?line|sub ?t[íi]tulos?|sous ?titres?|untertitel|sottotitol[oi]|ondertitels?|subtitlu|sub ?judul|kichwa kidogo)\b|podtytu|подзаголов|부제|副标题|副標題|サブタイトル|副題|phụ đề/],
  ['title', /\b(titles?|headings?|header|headline|t[íi]tulos?|encabezado|titres?|titel|titol[oi]|titlu|judul|pamagat|kichwa)\b|überschrift|tytuł|nagłów|заголов|제목|标题|標題|タイトル|見出し|tiêu đề/],
  ['reference', /\b(ref|refs|reference|references|citation|attribution|source|credit|refer[eê]ncias?|cita|fuente|fonte|r[ée]f[ée]rences?|referenz|quelle|riferimento|referentie|bron|referin[țţt][ăa]?|referensi|rujukan|sanggunian|marejeo)\b|odnośnik|źródło|ссылк|источник|출처|참조|出处|出處|引用|参照|出典|tham chiếu/],
  ['text', /\b(text|texts|body|lyrics?|words|content|main|verses?|scripture|points?|notes?|paragraph|textos?|letra|vers[íi]culos?|textes?|paroles|versets?|liedtext|testo|testi|versett[oi]|tekst|verzen|versetul|werset|teks|ayat|teksto|talata|maandishi|mstari)\b|текст|слова|стих|텍스트|본문|가사|구절|文本|正文|歌词|歌詞|经文|經文|テキスト|本文|văn bản|lời|câu gốc/]
]

/** The same words as patterns, for a page that cannot import them (the browser display's script). */
export const ROLE_PATTERNS: ReadonlyArray<readonly [TextRole, string]> = ROLE_WORDS.map(([role, re]) => [role, re.source] as const)

/** What a box's name says it is, or null when it says nothing (a line of a song, an old default name). */
export const roleOf = (name: string): TextRole | null => {
  const n = normalName(name)
  for (const [role, words] of ROLE_WORDS) if (words.test(n)) return role
  return null
}

/** The main box's name: Text, unless it has been renamed. */
export const mainName = (theme: Pick<Theme, 'textName'>): string => theme.textName?.trim() || MAIN_SLOT

/** A theme's main box, deleted or not. */
export const mainSlot = (theme: Theme): ThemeTextSlot => ({
  id: MAIN_SLOT_ID,
  name: mainName(theme),
  style: theme.textStyle,
  rect: theme.textRect ?? null,
  ...(typeof theme.textOpacity === 'number' ? { opacity: theme.textOpacity } : {}),
  ...(typeof theme.textRotation === 'number' ? { rotation: theme.textRotation } : {}),
  ...(theme.textEntrance ? { entrance: theme.textEntrance } : {}),
  ...(theme.textMotion ? { motion: theme.textMotion } : {}),
  ...(theme.textHidden ? { hidden: true } : {}),
  ...(theme.textLocked ? { locked: true } : {}),
  sampleText: theme.sampleText
})

/** Every box a theme styles, its main one first; none when all have been deleted. */
export const themeSlots = (theme: Theme): ThemeTextSlot[] => [
  ...(theme.textRemoved ? [] : [mainSlot(theme)]),
  ...(theme.textSlots ?? [])
]

export interface SlotMatch {
  slot: ThemeTextSlot
  /** Whether this box is the one the theme box places (its rect, opacity, turn and entrance). */
  place: boolean
}

/** Which theme box each of the slide's text boxes takes, by layer id; a theme with no boxes leaves them all as they are. */
export function matchSlots(layers: readonly Layer[], theme: Theme): Map<string, SlotMatch> {
  const slots = themeSlots(theme)
  if (slots.length === 0) return new Map()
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

/** A slot's opacity, turn, entrance and motion, each only when it sets one (absent leaves the slide's). */
export const slotWords = (slot: ThemeTextSlot): Partial<Pick<Layer, 'opacity' | 'rotation' | 'entrance' | 'motion'>> => ({
  ...(typeof slot.opacity === 'number' ? { opacity: slot.opacity } : {}),
  ...(typeof slot.rotation === 'number' ? { rotation: slot.rotation } : {}),
  ...(slot.entrance ? { entrance: slot.entrance } : {}),
  ...(slot.motion ? { motion: slot.motion } : {})
})

/** A slide's text box as its theme box makes it: the style always; the place and the rest on the one it places. */
export const styledBySlot = (layer: TextLayer, match: SlotMatch): TextLayer => ({
  ...shownBySlot(layer, match.slot.hidden === true),
  style: { ...match.slot.style },
  ...(match.place ? { ...(match.slot.rect ? { rect: { ...match.slot.rect } } : {}), ...slotWords(match.slot) } : {})
})

/** Hidden where its theme box is, and shown again by a theme that shows it; one hidden by hand stays hidden. */
const shownBySlot = (layer: TextLayer, hidden: boolean): TextLayer => {
  if (hidden) return layer.visible ? { ...layer, visible: false, themeHidden: true } : layer
  if (!layer.themeHidden) return layer
  const { themeHidden: _was, ...rest } = layer
  return { ...rest, visible: true }
}

/** What a theme's pieces go by in its stack (Theme.stack). */
export const stackKey = {
  text: (slotId: string): string => `text:${slotId}`,
  layer: (layerId: string): string => `layer:${layerId}`
}

/**
 * The theme's stack as it stands now: a key for every box and layer it has,
 * back to front. Without one of its own, the theme's layers lie under its
 * boxes. A box added since the stack was written goes in with the other
 * boxes; a layer added since goes at the back, where a theme's layers lie.
 */
export const themeStack = (theme: Theme): string[] => {
  const boxes = themeSlots(theme).map((s) => stackKey.text(s.id))
  const layers = theme.layers.map((l) => stackKey.layer(l.id))
  if (!theme.stack?.length) return [...layers, ...boxes]
  const known = new Set([...boxes, ...layers])
  const out = theme.stack.filter((k, i) => known.has(k) && theme.stack!.indexOf(k) === i)
  const lastBox = out.reduce((at, k, i) => (k.startsWith('text:') ? i : at), -1)
  out.splice(lastBox + 1, 0, ...boxes.filter((k) => !out.includes(k)))
  out.unshift(...layers.filter((k) => !out.includes(k)))
  return out
}

/** Whether a stack is the one a theme has without one: every layer under every box. */
export const isPlainStack = (stack: readonly string[]): boolean => {
  const firstBox = stack.findIndex((k) => k.startsWith('text:'))
  return firstBox < 0 || stack.slice(firstBox).every((k) => k.startsWith('text:'))
}

/**
 * A slide's own layers with a theme's, back to front.
 *
 * A theme is the look a slide's content is placed on, as ProPresenter has it:
 * its accent bars, logos and banners lie on its background, under the slide's
 * words and pictures. They went over them, so a banner a title was meant to
 * sit on covered the title, and a slide's own full-screen picture had the
 * theme's accent bar and logo drawn across it. A layer the theme's editor puts
 * in front of its text boxes (a logo bug meant to stay on top) stays there
 * (Theme.stack): each of the slide's text boxes goes where the theme box it
 * takes sits, and the slide's other layers (its pictures) at the bottom of its
 * content, just under the first of them.
 *
 * `themeLayers` are the theme's layers as they are to be drawn (stamped with
 * their own ids where a slide keeps them), in the theme's own order.
 *
 * With `box` (the theme's slide box, shared/slide-box.ts), the slide's own
 * layers the theme does not place, its pictures and the text boxes it leaves
 * where they are, are set in it. `asMade`, for a slide with a look of its own
 * (Slide.ownLook), its text boxes are left as its pictures are. Words the
 * theme styles there are sized as on a slide of their own slide's size.
 */
export const themedLayers = (
  own: readonly Layer[],
  themeLayers: readonly Layer[],
  theme: Theme,
  box: SlideBoxFit | null = null,
  asMade = false
): Layer[] => {
  const match = asMade ? new Map<string, SlotMatch>() : matchSlots(own, theme)
  const inBox = box ? sizeFactor(sizeOf(theme), box.page ?? CANVAS) : 1
  const styled = own.map((l): Layer => {
    const m = match.get(l.id)
    if (l.kind !== 'text' || !m) return box ? { ...l, inBox: box } : l
    const next = styledBySlot(l, m)
    return box && !(m.place && m.slot.rect) ? { ...next, style: scaleStyle(next.style, inBox), inBox: box } : next
  })
  const stack = themeStack(theme)
  if (isPlainStack(stack)) return [...themeLayers, ...styled]
  const groups = new Map<string, Layer[]>()
  const pictures: Layer[] = []
  styled.forEach((l, i) => {
    const m = match.get(own[i]!.id)
    if (!m) {
      pictures.push(l)
      return
    }
    const key = stackKey.text(m.slot.id)
    groups.set(key, [...(groups.get(key) ?? []), l])
  })
  const byKey = new Map(theme.layers.map((l, i) => [stackKey.layer(l.id), themeLayers[i]]))
  const out: Layer[] = []
  let placedPictures = false
  for (const key of stack) {
    if (key.startsWith('text:')) {
      if (!placedPictures) {
        out.push(...pictures)
        placedPictures = true
      }
      out.push(...(groups.get(key) ?? []))
    } else {
      const layer = byKey.get(key)
      if (layer) out.push(layer)
    }
  }
  if (!placedPictures) out.push(...pictures)
  return out
}

/** Every text box of `layers` restyled by `theme`'s boxes; anything else as it is. */
export const themeTextLayers = (layers: readonly Layer[], theme: Theme): Layer[] => {
  const match = matchSlots(layers, theme)
  return layers.map((l) => {
    const m = match.get(l.id)
    return l.kind === 'text' && m ? styledBySlot(l, m) : l
  })
}

/** The name a new text box gets where `taken` names are already used: Text, then Text 2, Text 3… */
export const freeName = (base: string, taken: readonly string[]): string => {
  const used = new Set(taken.map(normalName))
  if (!used.has(normalName(base))) return base
  for (let n = 2; ; n += 1) if (!used.has(normalName(`${base} ${n}`))) return `${base} ${n}`
}
