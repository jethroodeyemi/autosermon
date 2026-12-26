/**
 * Stage screens: what the people on the platform see.
 *
 * A stage screen faces the platform rather than the congregation. It paints a
 * stage layout — the words now and next, the notes, the clock, the timer, the
 * stage message — from the same program state every audience screen paints,
 * so nothing here decides what is up; it only reads it.
 *
 * Pure, so main (the next slide) and every window (the words) agree.
 */
import { tr, trx } from './i18n'
import { shownRef } from './book-name'
import type {
  Output,
  ProgramContent,
  Rect,
  ServiceItem,
  Slide,
  SlideCanvas,
  StageConditionSource,
  StageConditionTest,
  StageLayout,
  StageObject,
  StageObjectKind,
  StageShowWhen,
  TextStyle,
  TimerFormat,
  Verse
} from './types'
import { CANVAS, makeId, stageTextStyle } from './defaults'
import { resizeObjects } from './sizes'
import { secondsAlone } from './timers'

export type SlideContent = Extract<ProgramContent, { type: 'slide' }>

export const STAGE_OBJECT_KINDS: readonly StageObjectKind[] = [
  'current-slide',
  'next-slide',
  'current-text',
  'next-text',
  'notes',
  'clock',
  'timer',
  'message',
  'item',
  'group',
  'text',
  'output'
]

/** Each kind as the editor names it. */
export const STAGE_OBJECT_LABELS: Record<StageObjectKind, string> = {
  get 'current-slide'() { return tr('Current slide') },
  get 'next-slide'() { return tr('Next slide') },
  get 'current-text'() { return tr('Current slide text') },
  get 'next-text'() { return tr('Next slide text') },
  get notes() { return tr('Notes') },
  get clock() { return tr('Clock') },
  get timer() { return tr('Timer') },
  get message() { return tr('Stage message') },
  get item() { return tr('Presentation name') },
  get group() { return trx('slide', 'Group') },
  get text() { return tr('Text') },
  get output() { return tr('Output') }
}

/** Whether an output faces the platform. Absent is audience. */
export const isStageOutput = (output: Pick<Output, 'role'> | null | undefined): boolean => output?.role === 'stage'

/** Whether an output shows the switcher's picture (the Live page) in place of the slides. */
export const isLiveOutput = (output: Pick<Output, 'role'> | null | undefined): boolean => output?.role === 'live'

/** Whether an output paints the slides for the room, through a theme and a look. */
export const isAudienceOutput = (output: Pick<Output, 'role'> | null | undefined): boolean => !isStageOutput(output) && !isLiveOutput(output)

/**
 * The screen a stage screen's picture of the slide is taken from: the first
 * audience screen that is on, else the first audience screen, else none (the
 * program's own defaults).
 */
export const audienceOutputOf = (outputs: readonly Output[]): Output | null => {
  const audience = outputs.filter(isAudienceOutput)
  return audience.find((o) => o.enabled) ?? audience[0] ?? null
}

/**
 * The screen a Current or Next slide object is drawn as: the audience screen
 * it names, else the one audienceOutputOf picks.
 *
 * Each screen has its own theme and scripture look, so the picture is of one
 * of them; a livestream's lower third and the room's full screen are not the
 * same slide (8 Oct). A screen it names that is gone, or paints something
 * else, is not one to draw the slide as.
 */
export const pictureOutputOf = (outputs: readonly Output[], outputId: string | null | undefined): Output | null => {
  const named = outputId ? outputs.find((o) => o.id === outputId) : undefined
  return named && isAudienceOutput(named) ? named : audienceOutputOf(outputs)
}

/** The objects that draw the slide as a screen shows it, and take a screen to draw it as. */
export const isSlidePicture = (kind: StageObjectKind): boolean => kind === 'current-slide' || kind === 'next-slide'

/** The layout a stage screen paints: its own, else the first there is. */
export const stageLayoutFor = (
  layouts: readonly StageLayout[],
  output: Pick<Output, 'stageLayoutId'> | null | undefined
): StageLayout | null => {
  const id = output?.stageLayoutId
  return (id ? layouts.find((l) => l.id === id) : undefined) ?? layouts[0] ?? null
}

/** Playback order: the saved arrangement when there is one that resolves, else natural order. */
export const playbackOrder = (item: Pick<ServiceItem, 'slides' | 'arrangement'>): Slide[] => {
  if (!item.arrangement || item.arrangement.length === 0) return item.slides
  const byId = new Map(item.slides.map((slide) => [slide.id, slide]))
  const ordered = item.arrangement.map((id) => byId.get(id)).filter((slide): slide is Slide => slide !== undefined)
  return ordered.length > 0 ? ordered : item.slides
}

/**
 * The slide that comes after the one that is up, in the item's playback order.
 *
 * Found by the slide's own id, not by its index alone: callers number slides
 * two ways (the desk by the item's slides, the remote by the arrangement), and
 * an arrangement can repeat a slide — so the index is used only to tell which
 * repeat this is. Null at the end of the item, for anything that is not a
 * slide of this item, and for a slide the item no longer has.
 */
export const nextSlideOf = (
  item: Pick<ServiceItem, 'id' | 'slides' | 'arrangement'> | null | undefined,
  content: ProgramContent | null | undefined
): SlideContent | null => slideBeside(item, content, 1)

/**
 * Where the slide that is up sits in the item's playback order, or -1 when what
 * is up is not a slide of this item (or is a slide it no longer has).
 *
 * The desk numbers slides by the item's own list and the remote by the
 * arrangement, so the slide is found by its id; the index only breaks the tie
 * between two repeats of the same slide.
 */
export const slidePosition = (
  item: Pick<ServiceItem, 'id' | 'slides' | 'arrangement'> | null | undefined,
  content: ProgramContent | null | undefined
): number => {
  if (!item || !content || content.type !== 'slide' || content.itemId !== item.id) return -1
  const id = content.slide?.id
  if (!id) return -1
  const order = playbackOrder(item)
  return order[content.slideIndex]?.id === id ? content.slideIndex : order.findIndex((s) => s.id === id)
}

/**
 * The place `delta` slides from `from`, passing over disabled slides, or -1
 * off either end. From -1, one on is the first slide that is not disabled;
 * from the length, one back is the last.
 */
export const stepSlide = (slides: readonly Pick<Slide, 'disabled'>[], from: number, delta: number): number => {
  const way = delta < 0 ? -1 : 1
  let at = from
  for (let left = Math.abs(delta); left > 0; ) {
    at += way
    if (at < 0 || at >= slides.length) return -1
    if (!slides[at]!.disabled) left -= 1
  }
  return at
}

/** The slide `delta` places from the one that is up, in playback order, disabled slides passed over; null off either end. */
export const slideBeside = (
  item: Pick<ServiceItem, 'id' | 'slides' | 'arrangement'> | null | undefined,
  content: ProgramContent | null | undefined,
  delta: number
): SlideContent | null => {
  if (!item) return null
  const here = slidePosition(item, content)
  if (here < 0) return null
  const order = playbackOrder(item)
  const at = stepSlide(order, here, delta)
  const target = order[at]
  if (!target) return null
  const arranged = order !== item.slides
  return {
    type: 'slide',
    itemId: item.id,
    slideIndex: arranged ? at : item.slides.indexOf(target),
    slide: target
  }
}

export type ScriptureContent = Extract<ProgramContent, { type: 'scripture' }>

/** Where a passage's next verse is looked up: a verse, null for none, undefined while the translation is being read in. */
export type VerseAfter = (
  translation: string,
  at: { bookIndex: number; chapter: number; verse: number }
) => Verse | null | undefined

/**
 * The verse after a passage, for a stage screen: the one after its last
 * verse, in the same translation — Romans 8:5 after Romans 8:1-4, the next
 * chapter's first at a chapter's end, the next book's at a book's end,
 * nothing after Revelation 22:21. Licensed as the passage is. Null when there
 * is none or what is up is not scripture; undefined while the translation is
 * still being read in, so the caller can ask again rather than wait.
 */
export const nextScriptureOf = (
  content: ProgramContent | null | undefined,
  verseAfter: VerseAfter
): ScriptureContent | null | undefined => {
  if (content?.type !== 'scripture' || !content.verses?.length) return null
  const last = content.verses[content.verses.length - 1]!
  const next = verseAfter(content.translation, { bookIndex: last.bookIndex, chapter: last.chapter, verse: last.verse })
  if (next === undefined) return undefined
  if (!next) return null
  const verse = { ...next, translation: content.translation }
  return {
    type: 'scripture',
    verses: [verse],
    ref: next.ref,
    translation: content.translation,
    ...(content.licensed ? { licensed: true } : {})
  }
}

const lines = (text: string): string => text.replace(/\r\n?/g, '\n').trim()

/** The words of a slide: each visible text box, in order, one after another. */
export const slideWords = (slide: Pick<Slide, 'layers'> | null | undefined): string => {
  const parts: string[] = []
  for (const layer of slide?.layers ?? []) {
    if (layer.kind !== 'text' || layer.visible === false || typeof layer.text !== 'string') continue
    const text = lines(layer.text)
    if (text) parts.push(text)
  }
  return parts.join('\n')
}

/**
 * The words of whatever is up, as plain text: a slide's text boxes, a
 * passage's verses with its reference on a line of its own, a note, a message.
 */
export const contentWords = (content: ProgramContent | null | undefined): string => {
  if (!content) return ''
  switch (content.type) {
    case 'slide':
      return slideWords(content.slide)
    case 'scripture': {
      const verses = (content.verses ?? [])
        .map((v) => lines(v.text ?? ''))
        .filter(Boolean)
        .join(' ')
      const shown = shownRef(content.ref, content.verses)
      const reference = content.translation ? `${shown} (${content.translation})` : shown
      return [verses, reference].filter(Boolean).join('\n')
    }
    case 'note':
      return lines(content.note?.text ?? '')
    case 'message':
      return lines(content.text ?? '')
    default:
      return ''
  }
}

/** The notes on the slide that is up; nothing for anything else. */
export const contentNotes = (content: ProgramContent | null | undefined): string =>
  content?.type === 'slide' ? lines(content.slide?.notes ?? '') : ''

/** The group of the slide that is up: Verse 1, Chorus. */
export const contentGroup = (content: ProgramContent | null | undefined): string =>
  content?.type === 'slide' ? (content.slide?.group ?? '').trim() : ''

/** What is up, by name: the item a slide belongs to, or a passage's reference. */
export const contentItemName = (
  content: ProgramContent | null | undefined,
  nameOf: (id: string) => string | undefined
): string => {
  if (!content) return ''
  if (content.type === 'slide') return nameOf(content.itemId) ?? ''
  if (content.type === 'scripture') return shownRef(content.ref, content.verses)
  return ''
}

/** Where an object of each kind lands when it is added, and how it starts out. */
const START: Record<StageObjectKind, { rect: Rect; style?: Partial<TextStyle>; text?: string }> = {
  'current-slide': { rect: { x: 480, y: 270, w: 960, h: 540 } },
  'next-slide': { rect: { x: 480, y: 270, w: 960, h: 540 } },
  'current-text': { rect: { x: 160, y: 280, w: 1600, h: 520 } },
  'next-text': { rect: { x: 160, y: 380, w: 1600, h: 320 }, style: { color: '#f5c542', fontWeight: 500 } },
  notes: { rect: { x: 160, y: 380, w: 1600, h: 320 }, style: { align: 'left', verticalAlign: 'top', fontWeight: 400 } },
  clock: { rect: { x: 660, y: 420, w: 600, h: 240 }, style: { fontFamily: 'Geist Mono', fontWeight: 500 } },
  timer: { rect: { x: 660, y: 420, w: 600, h: 240 }, style: { fontFamily: 'Geist Mono', fontWeight: 500 } },
  message: { rect: { x: 160, y: 800, w: 1600, h: 220 }, style: { color: '#ff6b6b' } },
  item: { rect: { x: 360, y: 460, w: 1200, h: 160 }, style: { color: '#d4d4d4', fontWeight: 500 } },
  group: { rect: { x: 360, y: 460, w: 1200, h: 160 }, style: { color: '#d4d4d4', fontWeight: 500 } },
  text: { rect: { x: 360, y: 460, w: 1200, h: 160 }, get text() { return tr('Text') } },
  output: { rect: { x: 480, y: 270, w: 960, h: 540 } }
}

/** A new object of a kind, as the editor adds it to a layout of `page`'s size. */
export const newStageObject = (kind: StageObjectKind, page: SlideCanvas = CANVAS): StageObject => {
  const start = START[kind]
  const made: StageObject = {
    id: makeId(),
    kind,
    rect: { ...start.rect },
    style: stageTextStyle(start.style),
    ...(start.text === undefined ? {} : { text: start.text }),
    ...(kind === 'output' ? { outputId: null } : {}),
    visible: true
  }
  return resizeObjects([made], CANVAS, page).map((o) => ({ ...o, rect: whole(o.rect) }))[0]!
}

const whole = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })

/**
 * What an Output object paints.
 *
 * `host` is the screen the layout is being painted for, and `depth` how many
 * output objects deep it already is. An output never paints itself, and an
 * output object inside a layout already painted by one draws a labelled frame
 * instead of nesting again — so a multiview showing a stage screen showing a
 * multiview stops at one level rather than recursing. A Live screen is a
 * labelled frame too: its cameras are open only where they are shown.
 */
export type OutputObjectView =
  | { show: 'unset' }
  | { show: 'missing' }
  | { show: 'self'; output: Output }
  | { show: 'nested'; output: Output }
  | { show: 'audience'; output: Output }
  | { show: 'stage'; output: Output }

/** Output objects nest this deep and no deeper. */
export const OUTPUT_OBJECT_DEPTH = 1

export const outputObjectView = (
  outputId: string | null | undefined,
  outputs: readonly Output[],
  where: { host?: string | null; depth?: number } = {}
): OutputObjectView => {
  if (!outputId) return { show: 'unset' }
  const output = outputs.find((o) => o.id === outputId)
  if (!output) return { show: 'missing' }
  if (where.host && output.id === where.host) return { show: 'self', output }
  if ((where.depth ?? 0) >= OUTPUT_OBJECT_DEPTH || isLiveOutput(output)) return { show: 'nested', output }
  return isStageOutput(output) ? { show: 'stage', output } : { show: 'audience', output }
}

/**
 * Which pictures in a stage layout move when only `live` of them may: the
 * audience screens in it that are on, then the picture of the current slide,
 * then the stage screens that are on, each in the layout's own order.
 */
export const movingPictures = (
  objects: readonly StageObject[],
  outputs: readonly Output[],
  live: number,
  where: { host?: string | null; depth?: number } = {}
): Set<string> => {
  const rank = (obj: StageObject): number => {
    if (obj.kind === 'current-slide') return 1
    if (obj.kind !== 'output') return -1
    const view = outputObjectView(obj.outputId, outputs, where)
    if ((view.show !== 'audience' && view.show !== 'stage') || !view.output.enabled) return -1
    return view.show === 'audience' ? 0 : 2
  }
  return new Set(
    objects
      .map((obj) => ({ id: obj.id, rank: rank(obj) }))
      .filter((p) => p.rank >= 0)
      .sort((a, b) => a.rank - b.rank)
      .slice(0, Math.max(0, live))
      .map((p) => p.id)
  )
}

/** A layout with nothing on it yet. */
export const blankStageLayout = (name = tr('New layout')): StageLayout => {
  const now = Date.now()
  return { id: makeId(), name, background: '#000000', objects: [], createdAt: now, updatedAt: now }
}

/* ------------------------------------------------------- visibility */

/** What a condition can read, as the editor names it, and the tests that make sense for it. */
export const STAGE_CONDITION_SOURCES: Array<{ source: StageConditionSource; label: string; tests: StageConditionTest[] }> = [
  { source: 'current-text', get label() { return tr('Current slide text') }, tests: ['has-text', 'no-text'] },
  { source: 'next-text', get label() { return tr('Next slide text') }, tests: ['has-text', 'no-text'] },
  { source: 'notes', get label() { return tr('Notes') }, tests: ['has-text', 'no-text'] },
  { source: 'message', get label() { return tr('Stage message') }, tests: ['has-text', 'no-text'] },
  { source: 'group', get label() { return tr('Slide group') }, tests: ['has-text', 'no-text'] },
  { source: 'timer', get label() { return tr('Timer') }, tests: ['running', 'stopped'] }
]

export const STAGE_CONDITION_TESTS: Record<StageConditionTest, string> = {
  get 'has-text'() { return tr('Has text') },
  get 'no-text'() { return tr('Does not have text') },
  get running() { return tr('Is running') },
  get stopped() { return tr('Is not running') }
}

/** What the conditions are tested against, read from the program and the timer. */
export interface StageFacts {
  'current-text': string
  'next-text': string
  notes: string
  message: string
  group: string
  /** The Session timer, for a condition that names none. */
  timerRunning: boolean
  /** Whether a timer is running, by its id. */
  timerRuns?: (id: string) => boolean
}

/**
 * Whether an object with these conditions shows now: all of them, or any of
 * them, as the object says. No conditions is always.
 */
export const stageConditionsHold = (showWhen: StageShowWhen | null | undefined, facts: StageFacts): boolean => {
  const conditions = showWhen?.conditions ?? []
  if (conditions.length === 0) return true
  const holds = conditions.map((c) => {
    if (c.source === 'timer') {
      const running = c.timerId ? (facts.timerRuns?.(c.timerId) ?? false) : facts.timerRunning
      return c.test === 'running' ? running : c.test === 'stopped' ? !running : true
    }
    const has = (facts[c.source] ?? '').trim().length > 0
    return c.test === 'has-text' ? has : c.test === 'no-text' ? !has : true
  })
  return showWhen?.match === 'any' ? holds.some(Boolean) : holds.every(Boolean)
}

/* ------------------------------------------------------ clock, timer */

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n))

/**
 * The time of day for a Clock object: 12 or 24 hour, with or without
 * seconds. With neither said, this computer's own way of writing it.
 */
export const formatStageClock = (date: Date, opts: { hours?: 12 | 24; seconds?: boolean } = {}): string => {
  if (!opts.hours) {
    return date.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      ...(opts.seconds ? { second: '2-digit' } : {})
    })
  }
  const h = date.getHours()
  const tail = `:${pad2(date.getMinutes())}${opts.seconds ? `:${pad2(date.getSeconds())}` : ''}`
  if (opts.hours === 24) return `${pad2(h)}${tail}`
  return `${h % 12 === 0 ? 12 : h % 12}${tail} ${h < 12 ? 'AM' : 'PM'}`
}

/**
 * The time left for a Timer object. `ms` is the screens' own countdown (5:00,
 * and 1:05:00 past the hour); `hms` always shows the hours (0:05:00); `s` is
 * the seconds alone (300). Overrun time is negative.
 */
export const formatStageTimer = (seconds: number, format: TimerFormat = 'ms'): string => {
  if (format === 's') return secondsAlone(seconds)
  const value = Number.isFinite(seconds) ? seconds : 0
  const s = Math.abs(Math.trunc(value))
  const hms = `${Math.floor(s / 3600)}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`
  const body = format === 'hms' || s >= 3600 ? hms : `${Math.floor(s / 60)}:${pad2(s % 60)}`
  return value < 0 && s > 0 ? `-${body}` : body
}

/* -------------------------------------------------- editing objects */

/** Objects in a stable paint order: later paints over earlier. */
type Objects = readonly StageObject[]

/** Moves the chosen objects a step or all the way, keeping their order among themselves. */
export const restackObjects = (
  objects: Objects,
  ids: readonly string[],
  to: 'forward' | 'backward' | 'front' | 'back'
): StageObject[] => {
  const chosen = new Set(ids)
  const list = [...objects]
  if (to === 'front') return [...list.filter((o) => !chosen.has(o.id)), ...list.filter((o) => chosen.has(o.id))]
  if (to === 'back') return [...list.filter((o) => chosen.has(o.id)), ...list.filter((o) => !chosen.has(o.id))]
  if (to === 'forward') {
    for (let i = list.length - 2; i >= 0; i -= 1) {
      if (chosen.has(list[i]!.id) && !chosen.has(list[i + 1]!.id)) [list[i], list[i + 1]] = [list[i + 1]!, list[i]!]
    }
    return list
  }
  for (let i = 1; i < list.length; i += 1) {
    if (chosen.has(list[i]!.id) && !chosen.has(list[i - 1]!.id)) [list[i], list[i - 1]] = [list[i - 1]!, list[i]!]
  }
  return list
}

/** One object taken from paint position `from` and put at `to`. */
export const reorderObjects = (objects: Objects, from: number, to: number): StageObject[] => {
  const list = [...objects]
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return list
  const [moved] = list.splice(from, 1)
  list.splice(to, 0, moved!)
  return list
}

const keepOnCanvas = (r: Rect, page: SlideCanvas): Rect => ({
  ...r,
  x: Math.min(Math.max(0, r.x), Math.max(0, page.width - r.w)),
  y: Math.min(Math.max(0, r.y), Math.max(0, page.height - r.h))
})

/** The chosen objects moved by so many canvas units, each kept on the canvas. */
export const nudgeObjects = (objects: Objects, ids: readonly string[], dx: number, dy: number, page: SlideCanvas = CANVAS): StageObject[] => {
  const chosen = new Set(ids)
  return objects.map((o) =>
    chosen.has(o.id) ? { ...o, rect: keepOnCanvas({ ...o.rect, x: o.rect.x + dx, y: o.rect.y + dy }, page) } : o
  )
}

/** The chosen objects lined up against an edge or the centre of the canvas. */
export const alignObjects = (
  objects: Objects,
  ids: readonly string[],
  edge: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom',
  page: SlideCanvas = CANVAS
): StageObject[] => {
  const chosen = new Set(ids)
  return objects.map((o) => {
    if (!chosen.has(o.id)) return o
    const r = { ...o.rect }
    if (edge === 'left') r.x = 0
    else if (edge === 'center') r.x = Math.round((page.width - r.w) / 2)
    else if (edge === 'right') r.x = page.width - r.w
    else if (edge === 'top') r.y = 0
    else if (edge === 'middle') r.y = Math.round((page.height - r.h) / 2)
    else r.y = page.height - r.h
    return { ...o, rect: keepOnCanvas(r, page) }
  })
}

/**
 * Copies of objects, for paste and duplicate: new ids, moved down and right
 * by `offset` canvas units so they can be seen, and kept on the canvas.
 */
export const copyObjects = (objects: Objects, offset = 40, page: SlideCanvas = CANVAS): StageObject[] =>
  objects.map((o) => ({
    ...(JSON.parse(JSON.stringify(o)) as StageObject),
    id: makeId(),
    rect: keepOnCanvas({ ...o.rect, x: o.rect.x + offset, y: o.rect.y + offset }, page)
  }))
