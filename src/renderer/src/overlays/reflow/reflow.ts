/**
 * The reflow editor's document, and what it does to it.
 *
 * Reflow is ProPresenter's way of fixing a presentation's words without
 * opening each slide: every slide's text in one list, typed into in place,
 * broken into two slides where the caret is, and joined to the slide before
 * with Backspace at the start of its words. What it changes is the slides'
 * main text boxes, the slides themselves where they are split or joined, and
 * the song's order (ServiceItem.arrangement), which names slides by id and so
 * has to keep up: a slide split in two plays both halves wherever it played,
 * and a slide joined into the one before plays as part of it. A slide the
 * song also plays somewhere else is not joined, since its words would go too.
 *
 * A slide's main text box is its first, as everywhere else in the app
 * (shared/theming.ts primaryTextId). A slide without one shows an empty field;
 * words typed there go into a copy of the nearest slide's box, so they come
 * up where and as the item's other words do.
 *
 * Pure, so the rules are tested without React (tests/unit/reflow.test.ts).
 */
import type { Id, Slide, TextLayer } from '@shared/types'
import { textSlide } from '@shared/defaults'
import { copiedLayerId } from '@shared/theming'
import { withActions } from '@shared/slide-actions'

/** What reflowing changes: the slides, and the song's order that names them. */
export interface Flow {
  slides: Slide[]
  /** Slide ids in playback order; null or absent plays the slides in order. */
  arrangement?: Id[] | null
}

/** A slide's main text box: its first. */
export const mainBox = (slide: Slide): TextLayer | null =>
  slide.layers.find((l): l is TextLayer => l.kind === 'text') ?? null

/** Line breaks as a text field gives them back: a file imported from Windows may hold \r\n. */
export const plain = (text: string): string => text.replace(/\r\n?/g, '\n')

/** A slide's words, as its field shows them. */
export const wordsOf = (slide: Slide): string => plain(mainBox(slide)?.text ?? '')

/**
 * The text box a slide without one takes when words are typed into it: the
 * nearest slide's own, looking back first, else the app's own (shared/defaults
 * textSlide), so new words come up where and as the item's others do.
 */
export const boxModel = (slides: readonly Slide[], index: number): TextLayer => {
  for (let i = index - 1; i >= 0; i--) {
    const box = slides[i] && mainBox(slides[i])
    if (box) return box
  }
  for (let i = index + 1; i < slides.length; i++) {
    const box = slides[i] && mainBox(slides[i])
    if (box) return box
  }
  return textSlide('').layers[0] as TextLayer
}

/**
 * A slide with `text` in its main text box. A slide without one is left as it
 * is while there are no words, and takes a copy of `model` once there are:
 * its place and style, not its words, highlights, link or scrolling.
 */
export const withWords = (slide: Slide, text: string, model: () => TextLayer, makeId: () => string): Slide => {
  const box = mainBox(slide)
  if (box) {
    if (box.text === text) return slide
    return { ...slide, layers: slide.layers.map((l) => (l.id === box.id ? { ...box, text } : l)) }
  }
  if (!text) return slide
  const { scroll: _scroll, ...look } = model()
  const made: TextLayer = { ...look, id: makeId(), text, highlights: [], linkedKey: null }
  // Over the slide's picture and anything else on it, as words are.
  return { ...slide, layers: [...slide.layers, made] }
}

/**
 * Slide `index` with these words. A box linked across the deck (TextLayer
 * linkedKey) takes them on every slide, as the slide editor does: the boxes
 * are one box shown on each slide.
 */
export function setWords<D extends Flow>(doc: D, index: number, text: string, makeId: () => string): D {
  const slide = doc.slides[index]
  if (!slide) return doc
  const next = withWords(slide, text, () => boxModel(doc.slides, index), makeId)
  if (next === slide) return doc
  const slides = doc.slides.slice()
  slides[index] = next
  const key = mainBox(slide)?.linkedKey
  if (key) {
    for (let i = 0; i < slides.length; i++) {
      if (i === index) continue
      const linked = slides[i].layers.some((l) => l.kind === 'text' && l.linkedKey === key && l.text !== text)
      if (!linked) continue
      slides[i] = {
        ...slides[i],
        layers: slides[i].layers.map((l) => (l.kind === 'text' && l.linkedKey === key ? { ...l, text } : l))
      }
    }
  }
  return { ...doc, slides }
}

/**
 * Where words break in two at the caret. The line break the caret sits
 * beside goes with the break, so a slide split at the end of a line or the
 * start of the next has no empty line at the end of one part or the start of
 * the other.
 */
export const breakAt = (text: string, caret: number): [string, string] => {
  const at = Math.max(0, Math.min(Math.round(caret), text.length))
  let before = text.slice(0, at)
  let after = text.slice(at)
  if (before.endsWith('\n')) before = before.slice(0, -1)
  if (after.startsWith('\n')) after = after.slice(1)
  return [before, after]
}

/** The song's order with `made` playing right after `from`, wherever `from` plays. */
export const orderAfterSplit = (arrangement: Id[] | null | undefined, from: Id, made: Id): Id[] | null | undefined =>
  arrangement ? arrangement.flatMap((id) => (id === from ? [id, made] : [id])) : arrangement

/**
 * Whether `gone` can be joined into `into` and the song still play the same
 * words in the same order: wherever the song plays `gone`, it plays it right
 * after `into`. Played anywhere else (a chorus sung again after the second
 * verse), its words would either drop out there or bring `into`'s with them.
 */
export const joinKeepsOrder = (arrangement: Id[] | null | undefined, into: Id, gone: Id): boolean =>
  !arrangement || arrangement.every((id, i) => id !== gone || arrangement[i - 1] === into)

/** The song's order once `gone` is joined into `into` (joinKeepsOrder): its words play as part of `into` now. */
export const orderAfterJoin = (arrangement: Id[] | null | undefined, gone: Id): Id[] | null | undefined =>
  arrangement ? arrangement.filter((id) => id !== gone) : arrangement

/** The arrangement field as the document had it: absent stays absent. */
const withOrder = <D extends Flow>(doc: D, slides: Slide[], arrangement: Id[] | null | undefined): D =>
  'arrangement' in doc || arrangement ? { ...doc, slides, arrangement } : { ...doc, slides }

/**
 * Slide `index` broken in two at `caret` of its words (`text`, when the field
 * holds something else: its words with a selection taken out). The second
 * part has the same background, layers and look, and the words after the
 * caret; its title, notes and actions stay with the first, a slide shown in
 * two goes being still one cue. It plays right after the first in the song's
 * order. Returns the document unchanged when there is no such slide.
 */
export function splitAt<D extends Flow>(
  doc: D,
  index: number,
  caret: number,
  makeId: () => string,
  text?: string
): D {
  const slide = doc.slides[index]
  if (!slide) return doc
  const [before, after] = breakAt(text ?? wordsOf(slide), caret)
  const box = mainBox(slide)
  const first: Slide = box
    ? { ...slide, layers: slide.layers.map((l) => (l.id === box.id ? { ...box, text: before } : l)) }
    : slide
  const { title: _title, notes: _notes, actions: _actions, ...look } = slide
  const second = withActions(
    {
      ...look,
      id: makeId(),
      layers: slide.layers.map((l) =>
        // Its own box now, with words of its own: no longer one linked across the deck.
        l.id === box?.id ? { ...box, id: makeId(), text: after, linkedKey: null } : { ...l, id: copiedLayerId(l, makeId) }
      )
    },
    []
  )
  const slides = doc.slides.slice()
  slides.splice(index, 1, first, second)
  return withOrder(doc, slides, orderAfterSplit(doc.arrangement, slide.id, second.id))
}

/**
 * Slide `index` joined onto the slide before it: its words after the
 * other's on a line of their own, in that slide's box and look (a slide
 * without a box takes this one's). Its actions run after the other's and its
 * notes follow, so nothing it did is lost. `caret` is where the two meet in
 * the joined words. Null when there is no slide before it, or when the song
 * plays it somewhere other than right after that slide (joinKeepsOrder).
 */
export function joinUp<D extends Flow>(doc: D, index: number, makeId: () => string): { doc: D; caret: number } | null {
  const prev = doc.slides[index - 1]
  const cur = doc.slides[index]
  if (index < 1 || !prev || !cur) return null
  if (!joinKeepsOrder(doc.arrangement, prev.id, cur.id)) return null
  const a = wordsOf(prev)
  const b = wordsOf(cur)
  const both = a !== '' && b !== ''
  const text = both ? `${a}\n${b}` : a || b
  let joined = withWords(prev, text, () => mainBox(cur) ?? boxModel(doc.slides, index - 1), makeId)
  if (cur.actions?.length) joined = withActions(joined, [...(prev.actions ?? []), ...cur.actions])
  if (cur.notes) joined = { ...joined, notes: prev.notes ? `${prev.notes}\n\n${cur.notes}` : cur.notes }
  const slides = doc.slides.slice()
  slides.splice(index - 1, 2, joined)
  return { doc: withOrder(doc, slides, orderAfterJoin(doc.arrangement, cur.id)), caret: a.length + (both ? 1 : 0) }
}

/** Slide `index` in a group, or in none (null or blank). */
export function setGroup<D extends Flow>(doc: D, index: number, group: string | null): D {
  const slide = doc.slides[index]
  if (!slide) return doc
  const name = group?.trim() || undefined
  if ((slide.group || undefined) === name) return doc
  const slides = doc.slides.slice()
  if (name) slides[index] = { ...slide, group: name }
  else {
    const { group: _gone, ...rest } = slide
    slides[index] = rest
  }
  return { ...doc, slides }
}

/** The groups an item's slides are in, each once, in the order they first come. */
export const groupsIn = (slides: readonly Slide[]): string[] => {
  const seen = new Set<string>()
  for (const s of slides) if (s.group && !seen.has(s.group)) seen.add(s.group)
  return [...seen]
}

/** Whether slide `index` starts a run of slides in its group: where the group's name goes down the side. */
export const startsRun = (slides: readonly Slide[], index: number): boolean => {
  const group = slides[index]?.group
  return Boolean(group) && slides[index - 1]?.group !== group
}
