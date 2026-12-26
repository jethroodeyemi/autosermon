/**
 * How things look: themes and the categories they are filed in (Settings ›
 * Themes and the theme editor), the themes verses and AI notes are set in on
 * each screen with the boxes that take them (the look), and stage layouts
 * with their objects (the stage layout editor), plus the stage message and
 * the stage layout each stage screen is on.
 */
import { tr, trn } from '../../../../../shared/i18n'
import { CANVAS, DEFAULT_TEXT_RECT, defaultTextStyle, makeId, stageTextStyle } from '@shared/defaults'
import { copyName } from '@shared/copy-name'
import { resizeStageLayout, resizeTextRect, resizeTheme, sameSize, scaleStyle, sizeFactor, sizeOf, sizeText, withSize } from '@shared/sizes'
import { themedItem } from '@shared/theming'
import { MAIN_SLOT_ID, mainName, normalName, themeSlots } from '@shared/text-slots'
import { coerceLookMove, coerceMotion } from '@shared/motion'
import { LOOK_MOVE_GUIDE, MOTION_GUIDE } from '../guide'
import { NEXT_THEME_MAX_S, noteBoxesIn, verseBoxesIn } from '@shared/verse-slide'
import { notesThemeOf, scriptureThemeOf } from '@shared/scripture-themes'
import { cleanCategoryName, isFixedCategory } from '@shared/theme-categories'
import { lookScreenOf } from '@shared/looks'
import { STAGE_OBJECT_KINDS, isAudienceOutput, newStageObject } from '@shared/stage'
import type { LookScreen, NoteBoxes, Output, SlideCanvas, StageLayout, StageObject, StageObjectKind, Theme, ThemeCategory, ThemeTextSlot, VerseBoxes } from '@shared/types'
import { coerceStageLayout, coerceTheme } from '../../../formats'
import { buildBackground, buildLayer, buildSize, mergeStyle, placeRect, timerFor } from '../build'
import { paintedBox } from '@shared/box-fill'
import { codeWord, clone, fieldChanges, gist, link, openItem, q, remember, saveItem, stableJson } from '../helpers'
import * as R from '../resolve'
import { anyObject, bool, id, list, nullable, num, object, oneOf, opt, pageSize, str, objectOrText } from '../schema'
import { ActionError, type ActionEnv, type ActionOutcome, type ActionSpec } from '../types'
import { savedLook } from './output'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/* --------------------------------------------------------------- themes */

const saveTheme = async (env: ActionEnv, next: Theme, before: Theme | null): Promise<Theme> => {
  remember(env, 'theme', next.id, before)
  return env.ctx.invoke('library:saveTheme', { ...next, updatedAt: Date.now() })
}

/** Where a theme of that size puts the words: a rect, a place word, or null (where each slide has them). */
const textRectFrom = (a: Record<string, unknown>, current: Theme['textRect'], page: SlideCanvas): Theme['textRect'] => {
  if (a.textRect === null) return null
  if (a.textRect !== undefined || a.textPosition !== undefined || a.textSize !== undefined) {
    const fallback = current ?? resizeTextRect(DEFAULT_TEXT_RECT, CANVAS, page)
    return placeRect({ rect: a.textRect, position: a.textPosition, size: a.textSize }, 'text', fallback, undefined, page)
  }
  return current
}

const THEME_FIELDS = {
  size: pageSize('The size it is laid out for: that of the slides or the screen it is for,'),
  background: opt(objectOrText('A colour, a CSS gradient, "none" (the media shows through), or {assetId, fit, dim}.')),
  textStyle: opt(anyObject('Text style fields for the words (merged into the current style).')),
  textRect: opt(nullable(anyObject('Where the words go, {x,y,w,h} in pixels; null leaves them where each slide has them.'))),
  textPosition: opt(str('Instead of textRect: top, center, bottom, top-left… with textSize.')),
  textSize: opt(str('With textPosition: small, medium, large.')),
  sampleText: opt(str('Words shown on the theme’s preview.')),
  textOpacity: opt(nullable(num('The words’ opacity, 0 to 1; null leaves each slide’s own.'))),
  textRotation: opt(nullable(num('The words’ turn in degrees, clockwise; null leaves each slide’s own.'))),
  textEntrance: opt(nullable(oneOf(['fade', 'rise', 'zoom', 'none'], 'How the words come on as a slide appears; none or null leaves each slide’s own.'))),
  textMotion: opt(
    nullable(
      anyObject(
        `How the words move by themselves: ${MOTION_GUIDE} null leaves each slide’s own.`
      )
    )
  ),
  textName: opt(str('A new name for the theme’s main text box (Text until renamed).')),
  textHidden: opt(bool('Hide the main text box: slides’ words that take it are not shown.')),
  textLocked: opt(bool('Lock the main text box in the editor.')),
  textBoxes: opt(
    list(
      anyObject(
        'A named text box: {name, textStyle?, rect? or position + size?, opacity?, rotation?, entrance?, motion? (as textMotion), hidden?, locked?, sampleText?}. A slide’s text box of that name, or one whose name says it is the same kind (title, subtitle, reference), takes its style and place. Changes the box of that name, or adds it; rect null leaves each slide’s box where it is.'
      ),
      'The theme’s named text boxes beside its main one, Text (which textStyle, textRect and the text fields change).'
    )
  ),
  removeTextBoxes: opt(list(str('A text box’s name.'), 'Text boxes to take off the theme, its main one included.')),
  move: opt(nullable(anyObject(LOOK_MOVE_GUIDE))),
  active: opt(bool('Shown in the theme menus.')),
  thenThemeId: opt(
    nullable(
      id('For verses set in this theme (set_scripture_theme): the theme a reading moves to after thenAfter seconds — full screen, then beside the camera. null stays in this one.')
    )
  ),
  thenAfter: opt(num(`Seconds before the reading moves to thenThemeId, 0 to ${NEXT_THEME_MAX_S}; 8 when not given.`))
}

/** The theme a reading moves to, with these arguments (Theme.next). */
const withNext = async (a: Record<string, unknown>, env: ActionEnv, theme: Theme): Promise<Theme> => {
  if (a.thenThemeId === undefined && a.thenAfter === undefined) return theme
  const next = { ...theme }
  if (a.thenThemeId === null) {
    next.next = null
    return next
  }
  const themeId = a.thenThemeId !== undefined ? (await R.theme(env, a.thenThemeId, 'scripture')).id : theme.next?.themeId
  if (!themeId) throw new ActionError('thenAfter needs thenThemeId: the theme the reading moves to.')
  if (themeId === theme.id) throw new ActionError('thenThemeId must be another theme.')
  const after = typeof a.thenAfter === 'number' ? a.thenAfter : (theme.next?.after ?? 8)
  if (after < 0 || after > NEXT_THEME_MAX_S) throw new ActionError(`thenAfter goes from 0 to ${NEXT_THEME_MAX_S} seconds.`)
  next.next = { themeId, after }
  return next
}

/** The theme's named text boxes with these arguments: added or changed by name, or taken off. */
const withBoxes = (a: Record<string, unknown>, theme: Theme): Theme => {
  let slots: ThemeTextSlot[] = clone(theme.textSlots ?? [])
  let removed = theme.textRemoved === true
  const isMain = (name: string): boolean => !removed && normalName(name) === normalName(mainName(theme))
  if (Array.isArray(a.removeTextBoxes)) {
    for (const name of a.removeTextBoxes) {
      const key = normalName(String(name))
      if (isMain(String(name))) {
        removed = true
        continue
      }
      if (!slots.some((s) => normalName(s.name) === key)) throw new ActionError(`${q(theme.name)} has no text box called ${q(String(name))}.`)
      slots = slots.filter((s) => normalName(s.name) !== key)
    }
  }
  if (Array.isArray(a.textBoxes)) {
    a.textBoxes.forEach((spec, i) => {
      const path = `textBoxes[${i}]`
      if (!isRecord(spec) || typeof spec.name !== 'string' || !spec.name.trim()) throw new ActionError(`${path} needs a name.`)
      const name = spec.name.trim().slice(0, 60)
      if (isMain(name)) {
        throw new ActionError(`${name} is the theme’s main text box: change it with textStyle, textRect and the text fields.`)
      }
      const at = slots.findIndex((s) => normalName(s.name) === normalName(name))
      const current: ThemeTextSlot = at >= 0 ? slots[at] : { id: makeId(), name, style: { ...theme.textStyle }, rect: null, sampleText: name }
      const next: ThemeTextSlot = { ...current, name }
      if (spec.textStyle !== undefined) next.style = mergeStyle(current.style, spec.textStyle, `${path}.textStyle`)
      if (spec.rect === null) next.rect = null
      else if (spec.rect !== undefined || spec.position !== undefined || spec.size !== undefined) {
        const page = sizeOf(theme)
        const fallback = current.rect ?? resizeTextRect({ x: 96, y: 60, w: CANVAS.width - 192, h: 160 }, CANVAS, page)
        next.rect = placeRect({ rect: spec.rect, position: spec.position, size: spec.size }, 'text', fallback, undefined, page)
      }
      if (spec.opacity === null) delete next.opacity
      else if (typeof spec.opacity === 'number') {
        if (spec.opacity < 0 || spec.opacity > 1) throw new ActionError(`${path}.opacity goes from 0 to 1.`)
        next.opacity = spec.opacity
      }
      if (spec.rotation === null) delete next.rotation
      else if (typeof spec.rotation === 'number') next.rotation = spec.rotation
      if (spec.entrance === null || spec.entrance === 'none') delete next.entrance
      else if (spec.entrance === 'fade' || spec.entrance === 'rise' || spec.entrance === 'zoom') next.entrance = spec.entrance
      else if (spec.entrance !== undefined) throw new ActionError(`${path}.entrance must be fade, rise, zoom or none.`)
      if (spec.motion === null) delete next.motion
      else if (spec.motion !== undefined) {
        const motion = coerceMotion(spec.motion)
        if (!motion) throw new ActionError(`${path}.motion must be {in?, out?, change?, again?, loop?} with at least one, or null.`)
        next.motion = motion
      }
      if (typeof spec.sampleText === 'string') next.sampleText = spec.sampleText
      if (typeof spec.hidden === 'boolean') next.hidden = spec.hidden || undefined
      if (typeof spec.locked === 'boolean') next.locked = spec.locked || undefined
      if (at >= 0) slots[at] = next
      else slots.push(next)
    })
  }
  const out: Theme = { ...theme, textSlots: slots }
  if (slots.length === 0) delete out.textSlots
  if (removed) out.textRemoved = true
  return out
}

/** The words' opacity, turn and entrance with these arguments: null (or none) takes one away, so each slide keeps its own. */
const withWords = (a: Record<string, unknown>, theme: Theme): Theme => {
  const next = { ...theme }
  if (typeof a.textName === 'string' && a.textName.trim()) {
    const name = a.textName.trim().slice(0, 60)
    if ((theme.textSlots ?? []).some((s) => normalName(s.name) === normalName(name))) throw new ActionError(`${q(theme.name)} already has a text box called ${q(name)}.`)
    next.textName = name
  }
  if (typeof a.textHidden === 'boolean') next.textHidden = a.textHidden || undefined
  if (typeof a.textLocked === 'boolean') next.textLocked = a.textLocked || undefined
  if (a.textOpacity === null) delete next.textOpacity
  else if (typeof a.textOpacity === 'number') {
    if (a.textOpacity < 0 || a.textOpacity > 1) throw new ActionError('textOpacity goes from 0 to 1.')
    next.textOpacity = a.textOpacity
  }
  if (a.textRotation === null) delete next.textRotation
  else if (typeof a.textRotation === 'number') next.textRotation = a.textRotation
  if (a.textEntrance === null || a.textEntrance === 'none') delete next.textEntrance
  else if (a.textEntrance === 'fade' || a.textEntrance === 'rise' || a.textEntrance === 'zoom') next.textEntrance = a.textEntrance
  if (a.textMotion === null) delete next.textMotion
  else if (a.textMotion !== undefined) {
    const motion = coerceMotion(a.textMotion)
    if (!motion) throw new ActionError('textMotion must be {in?, out?, change?, again?, loop?} with at least one, or null.')
    next.textMotion = motion
  }
  // How the layers it shares with the look before it move into their places here (shared/motion.ts).
  if (a.move === null) delete next.move
  else if (a.move !== undefined) {
    const move = coerceLookMove(a.move)
    if (!move) throw new ActionError('move must be {duration (ms), ease, curve?} or null.')
    next.move = move
  }
  return next
}

/** The category a theme is filed in with these arguments: undefined leaves it, null files it back in System or My themes. */
const categoryArg = async (a: Record<string, unknown>, env: ActionEnv): Promise<string | null | undefined> =>
  a.categoryId === undefined ? undefined : a.categoryId === null ? null : (await R.themeCategory(env, a.categoryId)).id

/** A theme filed in that category. */
const filed = (theme: Theme, categoryId: string | null | undefined): Theme => {
  if (categoryId === undefined) return theme
  const next = { ...theme }
  if (categoryId) next.categoryId = categoryId
  else delete next.categoryId
  return next
}

const themesLink = (): ReturnType<typeof link> => link(tr('Themes'), { kind: 'settings', page: 'themes' })

/** A theme with update_theme's changes. */
const themeAfter = (a: Record<string, unknown>, env: ActionEnv, before: Theme): Theme => {
  const next = clone(a.size === undefined ? before : resizeTheme(before, buildSize(a.size)))
  if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
  if (a.background !== undefined) next.background = buildBackground(a.background, env)
  if (a.textStyle !== undefined) next.textStyle = mergeStyle(next.textStyle, a.textStyle, 'textStyle')
  next.textRect = textRectFrom(a, next.textRect ?? null, sizeOf(next))
  if (typeof a.sampleText === 'string') next.sampleText = a.sampleText
  if (typeof a.active === 'boolean') next.active = a.active
  return withBoxes(a, withWords(a, next))
}

/* ------------------------------------------------- verses and AI notes */

/*
 * Verses and AI notes are set in themes (shared/scripture-themes.ts). A
 * screen, a saved look's screen or the default (Settings › Outputs) names the
 * theme, and which of its text boxes take the verse and its reference, or the
 * note and its label, as ProPresenter's Verse and Reference do.
 */
interface VersePart {
  target: 'scripture' | 'notes'
  /** The words, and the line beside them, as the mapping names them. */
  words: 'verse' | 'note'
  beside: 'reference' | 'label'
  /** The arguments that name their boxes. */
  wordsArg: 'verseBox' | 'noteBox'
  besideArg: 'referenceBox' | 'labelBox'
  what: string
  themeOf: typeof scriptureThemeOf
}

const PARTS: Record<'scripture' | 'notes', VersePart> = {
  scripture: { target: 'scripture', words: 'verse', beside: 'reference', wordsArg: 'verseBox', besideArg: 'referenceBox', get what() { return tr('Verses') }, themeOf: scriptureThemeOf },
  notes: { target: 'notes', words: 'note', beside: 'label', wordsArg: 'noteBox', besideArg: 'labelBox', get what() { return tr('AI notes') }, themeOf: notesThemeOf }
}

type Boxes = Record<string, string | null>

/** The theme and mapping a screen (or a look's screen) has for verses or notes. */
const partOf = (part: VersePart, screen: Pick<Output, 'scriptureLayoutId' | 'notesLayoutId' | 'scriptureBoxes' | 'notesBoxes'>): { own: string | null; boxes: unknown } =>
  part.target === 'scripture' ? { own: screen.scriptureLayoutId, boxes: screen.scriptureBoxes } : { own: screen.notesLayoutId, boxes: screen.notesBoxes }

/** The same with a new theme and mapping. */
const withPart = <T extends Partial<Pick<Output, 'scriptureLayoutId' | 'notesLayoutId' | 'scriptureBoxes' | 'notesBoxes'>>>(part: VersePart, screen: T, own: string | null, boxes: Boxes | null): T =>
  part.target === 'scripture'
    ? { ...screen, scriptureLayoutId: own, scriptureBoxes: boxes as VerseBoxes | null }
    : { ...screen, notesLayoutId: own, notesBoxes: boxes as NoteBoxes | null }

/** One of a theme's text boxes by name (Text is its main one), or an error that lists them. */
const boxIn = (theme: Theme, name: unknown, arg: string): string => {
  const slots = themeSlots(theme)
  const key = typeof name === 'string' ? name.trim() : ''
  const found = slots.find((s) => s.id === key) ?? slots.find((s) => normalName(s.name) === normalName(key))
  if (!found) throw new ActionError(`${q(theme.name)} has no text box called ${q(key)} (${arg}). Its boxes: ${slots.map((s) => s.name).join(', ')}.`)
  return found.id
}

/**
 * The mapping with these arguments, for `theme`. A box the theme does not
 * have is let go: a new theme's boxes are its own (a copy's keep their ids).
 * Nothing mapped is null, the boxes named for each.
 */
const boxesAfter = (part: VersePart, theme: Theme, current: unknown, a: Record<string, unknown>): Boxes | null => {
  const ids = new Set(themeSlots(theme).map((s) => s.id))
  const was = isRecord(current) ? current : {}
  const out: Boxes = {}
  const words = was[part.words]
  if (typeof words === 'string' && words !== MAIN_SLOT_ID && ids.has(words)) out[part.words] = words
  const beside = was[part.beside]
  if (beside === null) out[part.beside] = null
  else if (typeof beside === 'string' && ids.has(beside)) out[part.beside] = beside
  if (a[part.wordsArg] !== undefined) {
    const id = boxIn(theme, a[part.wordsArg], part.wordsArg)
    if (id === MAIN_SLOT_ID) delete out[part.words]
    else out[part.words] = id
  }
  if (a[part.besideArg] === null) out[part.beside] = null
  else if (a[part.besideArg] !== undefined) out[part.beside] = boxIn(theme, a[part.besideArg], part.besideArg)
  if (out[part.beside] && out[part.beside] === (out[part.words] ?? MAIN_SLOT_ID)) {
    throw new ActionError(`${part.wordsArg} and ${part.besideArg} need two different boxes.`)
  }
  return Object.keys(out).length ? out : null
}

/** Where the words and the line beside them go, by box name. */
const mapped = (part: VersePart, theme: Theme, boxes: Boxes | null): Record<string, string | null> => {
  if (part.target === 'scripture') {
    const { verse, reference } = verseBoxesIn(theme, boxes as VerseBoxes | null)
    return { verseBox: verse.name, referenceBox: reference === null ? null : (reference?.name ?? 'under the verse') }
  }
  const { note, label } = noteBoxesIn(theme, boxes as NoteBoxes | null)
  return { noteBox: note.name, labelBox: label?.name ?? null }
}

/** The mapping in words: "the verse in Text, the reference in Reference". */
const mappedWords = (part: VersePart, boxes: Record<string, string | null>): string => {
  const words = boxes[part.wordsArg]
  const beside = boxes[part.besideArg]
  const main = part.words === 'verse' ? tr('the verse in {box}', { box: String(words) }) : tr('the note in {box}', { box: String(words) })
  if (part.beside === 'label') return `${main}, ${beside === null ? tr('no label') : tr('the label in {box}', { box: String(beside) })}`
  return `${main}, ${beside === null ? tr('no reference') : beside === 'under the verse' ? tr('the reference under it') : tr('the reference in {box}', { box: String(beside) })}`
}

const themeWords = (theme: Theme, own: string | null | undefined): string => (own ? q(theme.name) : tr('{name} (the default)', { name: q(theme.name) }))

/** set_scripture_theme and set_notes_theme: the default, a screen, or a screen in a saved look. */
const setPartTheme = async (part: VersePart, a: Record<string, unknown>, env: ActionEnv): Promise<ActionOutcome> => {
  const display = env.ctx.settings().display
  const fallback = part.target === 'scripture' ? display.scriptureLayoutId : display.notesLayoutId
  const all = await R.themes(env)
  const chosen = a.themeId === undefined ? undefined : a.themeId === null ? null : (await R.verseTheme(env, a.themeId, part.target)).id
  const mapsBoxes = a[part.wordsArg] !== undefined || a[part.besideArg] !== undefined
  const editor = (theme: Theme) => link(tr('Open in editor'), { kind: 'theme', id: theme.id })

  if (a.outputId === undefined || a.outputId === null) {
    if (a.lookId !== undefined) throw new ActionError('Give outputId: the screen to change in that look.')
    if (mapsBoxes) throw new ActionError('Boxes are chosen per screen: give outputId (and lookId for a saved look).')
    if (chosen === undefined) throw new ActionError('Give themeId: the theme for every screen without its own.')
    const key = part.target === 'scripture' ? 'scriptureLayoutId' : 'notesLayoutId'
    remember(env, 'settings', `display.${key}`, { display: { [key]: fallback } })
    await env.ctx.invoke('settings:patch', { display: { [key]: chosen } })
    const theme = part.themeOf(all, chosen)
    return { summary: tr('{what} are now set in {name} on every screen without a theme of its own', { what: part.what, name: q(theme.name) }), data: { themeId: theme.id }, link: editor(theme) }
  }

  const output = await R.output(env, a.outputId)
  if (!isAudienceOutput(output)) throw new ActionError(`${q(output.name)} is a ${output.role} screen: it shows ${output.role === 'stage' ? 'a stage layout' : 'the switcher'}, not verses in a theme.`)
  if (chosen === undefined && !mapsBoxes) throw new ActionError(`Nothing to change: give themeId, ${part.wordsArg} or ${part.besideArg}.`)

  if (a.lookId !== undefined) {
    const look = await savedLook(env, a.lookId)
    const screen: LookScreen = look.screens[output.id] ?? lookScreenOf(output)
    const current = partOf(part, screen)
    const own = chosen === undefined ? current.own : chosen
    const theme = part.themeOf(all, own, fallback)
    const boxes = boxesAfter(part, theme, current.boxes, a)
    remember(env, 'looks', 'looks', await env.ctx.invoke('program:looks'))
    const saved = await env.ctx.invoke('program:saveLook', { ...look, screens: { ...look.screens, [output.id]: withPart(part, screen, own, boxes) } })
    const where = mapped(part, theme, boxes)
    return {
      summary: tr('{what} on {screen} in the look {look} are set in {theme}: {boxes}', { what: part.what, screen: q(output.name), look: q(saved.name), theme: themeWords(theme, own), boxes: mappedWords(part, where) }),
      data: { lookId: saved.id, outputId: output.id, themeId: theme.id, ...where },
      link: editor(theme)
    }
  }

  const current = partOf(part, output)
  const own = chosen === undefined ? current.own : chosen
  const theme = part.themeOf(all, own, fallback)
  const boxes = boxesAfter(part, theme, current.boxes, a)
  // Absent boxes are written as null, so the undo clears the ones this sets.
  remember(env, 'output', output.id, { ...output, scriptureBoxes: output.scriptureBoxes ?? null, notesBoxes: output.notesBoxes ?? null })
  const patch = withPart(part, {} as Partial<Output>, own, boxes)
  const saved = await env.ctx.invoke('program:updateOutput', output.id, patch)
  const where = mapped(part, theme, boxes)
  return {
    summary: tr('{what} on {screen} are set in {theme}: {boxes}', { what: part.what, screen: q(saved.name), theme: themeWords(theme, own), boxes: mappedWords(part, where) }),
    data: { outputId: saved.id, themeId: theme.id, ...where },
    link: editor(theme)
  }
}

const VERSE_TARGET = {
  outputId: opt(nullable(id('Audience screen (null or left out: the default for every screen without its own, Settings › Outputs)'))),
  lookId: opt(id('Saved look to change that screen in, instead of the screen as it is now'))
}

/* --------------------------------------------------------------- stage */

const saveStage = async (env: ActionEnv, next: StageLayout, before: StageLayout | null): Promise<StageLayout> => {
  const clean = coerceStageLayout({ ...next, updatedAt: Date.now() })
  if (!clean) throw new ActionError('That stage layout could not be saved.')
  remember(env, 'stageLayout', next.id, before)
  return env.ctx.invoke('library:saveStageLayout', clean)
}

const STAGE_KEYS = ['kind', 'rect', 'position', 'size', 'margin', 'style', 'text', 'outputId', 'caption', 'visible', 'rotation', 'opacity', 'border', 'boxShadow', 'radius', 'showWhen', 'clock', 'timer', 'flash', 'id']

/** A stage object from a description, or an existing one with changes, on a layout of that size. */
const buildStageObject = (spec: unknown, env: ActionEnv, existing: StageObject | null, path: string, page: SlideCanvas): StageObject => {
  if (!isRecord(spec)) throw new ActionError(`${path} must be an object.`)
  const unknown = Object.keys(spec).filter((k) => !STAGE_KEYS.includes(k))
  if (unknown.length) throw new ActionError(`${path} has ${unknown.join(', ')}; a stage object takes: ${STAGE_KEYS.filter((k) => k !== 'id').join(', ')}.`)
  const kind = (existing?.kind ?? spec.kind) as StageObjectKind
  if (!existing && !STAGE_OBJECT_KINDS.includes(kind)) throw new ActionError(`${path}.kind must be one of ${STAGE_OBJECT_KINDS.join(', ')}.`)
  const base = existing ? clone(existing) : newStageObject(kind, page)
  const next: StageObject = { ...base }
  if (spec.rect !== undefined || spec.position !== undefined || spec.size !== undefined) {
    next.rect = placeRect({ rect: spec.rect, position: spec.position, size: spec.size, margin: spec.margin }, 'text', base.rect, undefined, page)
  }
  if (spec.style !== undefined) next.style = paintedBox(mergeStyle(base.style ?? stageTextStyle(), spec.style, `${path}.style`), isRecord(spec.style) ? spec.style : {})
  for (const key of ['text', 'outputId', 'caption', 'visible', 'rotation', 'opacity', 'border', 'boxShadow', 'radius', 'showWhen', 'clock', 'timer', 'flash'] as const) {
    if (spec[key] !== undefined) (next as unknown as Record<string, unknown>)[key] = spec[key]
  }
  // A timer, by id or name; a box changed without naming one goes on showing the one it has.
  if (isRecord(spec.timer)) {
    const { timerId: named, ...rest } = spec.timer
    const timerId = named === undefined ? base.timer?.timerId : named === null ? null : timerFor(env, named, `${path}.timer.timerId`)
    const { timerId: _was, ...own } = base.timer ?? {}
    next.timer = { ...own, ...rest, ...(timerId ? { timerId } : {}) }
  }
  if (next.showWhen && spec.showWhen !== undefined) {
    next.showWhen = {
      ...next.showWhen,
      conditions: (next.showWhen.conditions ?? []).map((c, i) =>
        c.timerId ? { ...c, timerId: timerFor(env, c.timerId, `${path}.showWhen.conditions[${i}].timerId`) } : c
      )
    }
  }
  return next
}

const outputsUsing = async (env: ActionEnv, layoutId: string): Promise<string[]> =>
  (await R.outputs(env)).filter((o) => o.role === 'stage' && (o.stageLayoutId ?? null) === layoutId).map((o) => o.name)

/* ------------------------------------------------------------- actions */

export const lookActions: ActionSpec[] = [
  /* ---- themes ---- */
  {
    name: 'create_theme',
    domain: 'themes',
    summary: 'Make a theme: background, text style, where the words sit, named text boxes (a title, a reference…), and layers stamped on every slide.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveTheme'],
    notes:
      'layers: layer descriptions (a logo, a bar). A theme reaches an item through apply_theme, a screen’s slides through update_output themeId, and its verses or AI notes through set_scripture_theme or set_notes_theme (a Reference or Title text box takes the reference or the label). ' +
      'categoryId files it (My themes when left out).',
    args: object({
      name: str('Theme name.'),
      categoryId: opt(id('Theme category to file it in')),
      ...THEME_FIELDS,
      layers: opt(list(anyObject('A layer description.'), 'Layers stamped on every slide.'))
    }),
    async run(a, env) {
      const categoryId = await categoryArg(a, env)
      const now = Date.now()
      const page = a.size === undefined ? CANVAS : buildSize(a.size)
      const base: Theme = {
        id: makeId(),
        name: String(a.name).trim() || 'New theme',
        system: false,
        active: a.active !== false,
        background: a.background !== undefined ? buildBackground(a.background, env) : { type: 'none', value: '' },
        textStyle: mergeStyle(scaleStyle(defaultTextStyle(), sizeFactor(CANVAS, page)), a.textStyle, 'textStyle'),
        textRect: null,
        layers: ((a.layers as unknown[] | undefined) ?? []).map((spec, i) => buildLayer(spec, env, undefined, `layers[${i}]`, page)),
        sampleText: typeof a.sampleText === 'string' ? a.sampleText : 'Amazing grace, how sweet the sound',
        createdAt: now,
        updatedAt: now
      }
      base.textRect = textRectFrom(a, null, page)
      const clean = coerceTheme(filed(await withNext(a, env, withBoxes(a, withWords(a, withSize(base, page)))), categoryId))
      if (!clean) throw new ActionError('That theme could not be made.')
      const saved = await saveTheme(env, clean, null)
      return { summary: tr('Made the theme {name}', { name: q(saved.name) }), data: { themeId: saved.id }, link: link(tr('Open in editor'), { kind: 'theme', id: saved.id }) }
    }
  },
  {
    name: 'update_theme',
    domain: 'themes',
    summary: 'Change a theme’s name, category, size, background, text style, text position, named text boxes or visibility in menus.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveTheme'],
    notes: 'Items that already wear it keep their slides until it is applied again (apply_theme); screens that use it, for slides, verses or AI notes, change at once.',
    args: object({
      themeId: id('Theme'),
      name: opt(str('New name.')),
      categoryId: opt(nullable(id('Theme category to file it in (null: back to System or My themes)'))),
      ...THEME_FIELDS
    }),
    // Its name, category and whether menus offer it are labels; its background, words and their place are the theme.
    async loses(a, env) {
      const was = await R.theme(env, a.themeId)
      const next = themeAfter(a, env, was)
      // Against the theme as it would be at the new size: a size is one change, not one to every box.
      const before = resizeTheme(was, sizeOf(next))
      const changes = [
        ...(sameSize(sizeOf(was), sizeOf(next)) ? [] : [tr('size {before} → {after}', { before: sizeText(sizeOf(was)), after: sizeText(sizeOf(next)) })]),
        ...fieldChanges({ background: before.background, textRect: before.textRect ?? null }, { background: next.background, textRect: next.textRect ?? null }),
        ...fieldChanges(before.textStyle as unknown as Record<string, unknown>, next.textStyle as unknown as Record<string, unknown>),
        ...(next.textRemoved && !before.textRemoved ? [tr('the text box {name} removed', { name: mainName(before) })] : []),
        ...(next.textHidden && !before.textHidden ? [tr('the text box {name} hidden', { name: mainName(before) })] : []),
        ...(stableJson(before.textSlots ?? []) !== stableJson(next.textSlots ?? [])
          ? [
              tr('text boxes {before} → {after}', {
                before: (before.textSlots ?? []).map((s) => s.name).join(', ') || tr('none'),
                after: (next.textSlots ?? []).map((s) => s.name).join(', ') || tr('none')
              })
            ]
          : [])
      ]
      return changes.length ? [
            tr('Restyle the theme {name} (screens wearing it change at once, items when it is applied again): {changes}', {
              name: q(before.name),
              changes: changes.join(', ')
            })
          ] : []
    },
    async run(a, env) {
      const before = await R.theme(env, a.themeId)
      const next = filed(await withNext(a, env, themeAfter(a, env, before)), await categoryArg(a, env))
      const saved = await saveTheme(env, next, before)
      return { summary: tr('Updated the theme {name}', { name: q(saved.name) }), data: { themeId: saved.id }, link: link(tr('Open in editor'), { kind: 'theme', id: saved.id }) }
    }
  },
  {
    name: 'duplicate_theme',
    domain: 'themes',
    summary: 'Copy a theme to make one of your own from it, in the same category unless told.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveTheme'],
    args: object({ themeId: id('Theme'), name: opt(str('Name of the copy.')), categoryId: opt(id('Theme category for the copy')) }),
    async run(a, env) {
      const source = await R.theme(env, a.themeId)
      const categoryId = await categoryArg(a, env)
      const now = Date.now()
      const copy: Theme = filed(
        { ...clone(source), id: makeId(), name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : copyName(source.name, (await R.themes(env)).map((t) => t.name)), system: false, createdAt: now, updatedAt: now },
        categoryId
      )
      const saved = await saveTheme(env, copy, null)
      return { summary: tr('Copied {name} as {name2}', { name: q(source.name), name2: q(saved.name) }), data: { themeId: saved.id }, link: link(tr('Open in editor'), { kind: 'theme', id: saved.id }) }
    }
  },
  {
    name: 'delete_theme',
    domain: 'themes',
    summary: 'Delete a theme, a built-in one too (it stays deleted). Items wearing it keep their slides; screens that set verses or AI notes in it take the default.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deleteTheme'],
    args: object({ themeId: id('Theme') }),
    async describeCall(a, env) {
      const theme = await R.theme(env, a.themeId)
      return tr('Delete the theme {name} (in {category})', { name: q(theme.name), category: R.categoryName(theme, await R.themeCategories(env)) })
    },
    async run(a, env) {
      const theme = await R.theme(env, a.themeId)
      remember(env, 'theme', theme.id, theme)
      // A default it was (new items', verses', AI notes') goes with it: the undo puts that back too.
      const { display, ui } = env.ctx.settings()
      if (ui.defaultThemeId === theme.id) remember(env, 'settings', 'ui.defaultThemeId', { ui: { defaultThemeId: theme.id } })
      if (display.scriptureLayoutId === theme.id) remember(env, 'settings', 'display.scriptureLayoutId', { display: { scriptureLayoutId: theme.id } })
      if (display.notesLayoutId === theme.id) remember(env, 'settings', 'display.notesLayoutId', { display: { notesLayoutId: theme.id } })
      await env.ctx.invoke('library:deleteTheme', theme.id)
      return { summary: tr('Deleted the theme {name}', { name: q(theme.name) }) }
    }
  },
  {
    name: 'apply_theme',
    domain: 'themes',
    summary: 'Put a theme on an item: every slide takes its background, text style, text position and layers.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    store: ['applyTheme'],
    args: object({ itemId: id('Item'), themeId: id('Theme') }),
    // Every slide's own look is replaced by the theme's; one already in it loses nothing.
    async loses(a, env) {
      const item = await R.item(env, a.itemId)
      const theme = await R.theme(env, a.themeId, 'slides')
      const restyled = themedItem(item, theme).slides.filter((s, i) => stableJson(s) !== stableJson(item.slides[i])).length
      return restyled ? [
            tr('Restyle {count} of the {total} slides of {name} in {theme}: their own backgrounds, text styles and theme layers are replaced', {
              count: restyled,
              total: item.slides.length,
              name: q(item.name),
              theme: q(theme.name)
            })
          ] : []
    },
    async run(a, env) {
      const item = await R.item(env, a.itemId)
      const theme = await R.theme(env, a.themeId, 'slides')
      const saved = await saveItem(env, themedItem(item, theme), item)
      return { summary: tr('Put {name} on {name2}', { name: q(theme.name), name2: q(saved.name) }), data: { itemId: saved.id, themeId: theme.id }, link: openItem(saved.id) }
    }
  },
  {
    name: 'set_default_theme',
    domain: 'themes',
    summary: 'Choose the theme new items start in (null: none).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ themeId: nullable(id('Theme')) }),
    async run(a, env) {
      const theme = a.themeId ? await R.theme(env, a.themeId, 'slides') : null
      remember(env, 'settings', 'ui.defaultThemeId', { ui: { defaultThemeId: env.ctx.settings().ui.defaultThemeId } })
      await env.ctx.invoke('settings:patch', { ui: { defaultThemeId: theme?.id ?? null } })
      return { summary: theme ? tr('New items now start in {name}', { name: q(theme.name) }) : tr('New items now start with no theme') }
    }
  },

  /* ---- theme categories ---- */
  {
    name: 'create_theme_category',
    domain: 'themes',
    summary: 'Make a category to file themes in: every theme menu lists the categories, then the themes in each.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveThemeCategory'],
    notes: 'File a theme in it with update_theme categoryId. A name already taken gets a number ("Christmas 2").',
    args: object({ name: str('Category name.') }),
    async run(a, env) {
      const name = cleanCategoryName(a.name)
      if (!name) throw new ActionError('Give the category a name.')
      const now = Date.now()
      const saved = await env.ctx.invoke('library:saveThemeCategory', { id: makeId(), name, createdAt: now, updatedAt: now })
      remember(env, 'themeCategory', saved.id, null)
      return { summary: tr('Made the theme category {name}', { name: q(saved.name) }), data: { categoryId: saved.id }, link: themesLink() }
    }
  },
  {
    name: 'rename_theme_category',
    domain: 'themes',
    summary: 'Rename a theme category, System and My themes too.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveThemeCategory'],
    args: object({ categoryId: id('Theme category'), name: str('New name.') }),
    async run(a, env) {
      const before = await R.themeCategory(env, a.categoryId)
      const name = cleanCategoryName(a.name)
      if (!name) throw new ActionError('Give the category a name.')
      remember(env, 'themeCategory', before.id, before)
      const next: ThemeCategory = { ...before, name }
      const saved = await env.ctx.invoke('library:saveThemeCategory', next)
      return { summary: tr('Renamed the theme category {name} to {name2}', { name: q(before.name), name2: q(saved.name) }), data: { categoryId: saved.id }, link: themesLink() }
    }
  },
  {
    name: 'delete_theme_category',
    domain: 'themes',
    summary: 'Delete a theme category. Its themes are kept and go back to System (the ones that ship) or My themes.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deleteThemeCategory'],
    args: object({ categoryId: id('Theme category') }),
    async describeCall(a, env) {
      const category = await R.themeCategory(env, a.categoryId)
      const held = (await R.themes(env)).filter((t) => t.categoryId === category.id).length
      if (!held) return tr('Delete the theme category {name}', { name: q(category.name) })
      return trn(
        held,
        'Delete the theme category {name} (its theme goes back to System or My themes)',
        'Delete the theme category {name} (its {n} themes go back to System or My themes)',
        { name: q(category.name) }
      )
    },
    async run(a, env) {
      const category = await R.themeCategory(env, a.categoryId)
      if (isFixedCategory(category.id)) throw new ActionError(`${q(category.name)} stays: every theme falls back to System or My themes. Rename it instead.`)
      // Its themes are filed back where they started; the undo files them here again.
      for (const theme of (await R.themes(env)).filter((t) => t.categoryId === category.id)) remember(env, 'theme', theme.id, theme)
      remember(env, 'themeCategory', category.id, category)
      await env.ctx.invoke('library:deleteThemeCategory', category.id)
      return { summary: tr('Deleted the theme category {name}', { name: q(category.name) }), link: themesLink() }
    }
  },

  /* ---- verses and AI notes ---- */
  {
    name: 'set_scripture_theme',
    domain: 'layouts',
    summary: 'Choose the theme verses are set in on a screen (or a saved look’s screen, or the default), and which of its text boxes take the verse and the reference.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch', 'program:updateOutput', 'program:saveLook'],
    notes:
      'Any theme works; make or restyle one with create_theme or update_theme (textBoxes: a Reference box). The themes filed in Scripture are the ones made for verses. ' +
      'Verse numbers and the translation name are the same on every screen: settings bible.general.verseNumbers and bible.general.showTranslation (set_setting).',
    args: object({
      ...VERSE_TARGET,
      themeId: opt(nullable(id('Theme verses are set in (on a screen, null: the default; for the default, null: Full screen as it ships)'))),
      verseBox: opt(str('The theme’s text box the verse goes in, by name; Text (its main box) unless given.')),
      referenceBox: opt(nullable(str('The text box the reference goes in, by name; null shows none. Unless given: the box called Reference, else under the verse.')))
    }),
    run: (a, env) => setPartTheme(PARTS.scripture, a, env)
  },
  {
    name: 'set_notes_theme',
    domain: 'layouts',
    summary: 'Choose the theme AI notes are set in on a screen (or a saved look’s screen, or the default), and which of its text boxes take the note and its label.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch', 'program:updateOutput', 'program:saveLook'],
    notes: 'Any theme works; make or restyle one with create_theme or update_theme (textBoxes: a Title box for the label). The themes filed in AI notes are the ones made for notes.',
    args: object({
      ...VERSE_TARGET,
      themeId: opt(nullable(id('Theme AI notes are set in (on a screen, null: the default; for the default, null: Lower third as it ships)'))),
      noteBox: opt(str('The theme’s text box the note goes in, by name; Text (its main box) unless given.')),
      labelBox: opt(nullable(str('The text box the note’s label ("Key point") goes in, by name; null shows none. Unless given: the box called Title, else none.')))
    }),
    run: (a, env) => setPartTheme(PARTS.notes, a, env)
  },

  /* ---- stage layouts ---- */
  {
    name: 'create_stage_layout',
    domain: 'stage',
    summary: 'Make a stage layout: what a stage screen shows (current and next slide or words, notes, clock, timer, stage message, text, another screen).',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveStageLayout'],
    notes: 'objects: stage object descriptions (see describe). from copies a layout first.',
    args: object({ name: str('Name.'), from: opt(id('Stage layout to copy')), size: pageSize('The size it is laid out for: that of its screen,'), background: opt(str('CSS colour behind everything.')), objects: opt(list(anyObject('A stage object.'), 'Objects, back to front.')) }),
    async run(a, env) {
      const from = a.from ? await R.stageLayout(env, a.from) : null
      const now = Date.now()
      const start: StageLayout = from
        ? { ...clone(from), id: makeId(), objects: from.objects.map((o) => ({ ...clone(o), id: makeId() })), createdAt: now, updatedAt: now }
        : { id: makeId(), name: '', background: '#000000', objects: [], createdAt: now, updatedAt: now }
      const layout = a.size === undefined ? start : resizeStageLayout(start, buildSize(a.size))
      delete layout.system
      layout.name = String(a.name).trim() || 'New layout'
      if (typeof a.background === 'string') layout.background = a.background
      ;((a.objects as unknown[] | undefined) ?? []).forEach((spec, i) => layout.objects.push(buildStageObject(spec, env, null, `objects[${i}]`, sizeOf(layout))))
      const saved = await saveStage(env, layout, null)
      return { summary: tr('Made the stage layout {name}', { name: q(saved.name) }), data: { layoutId: saved.id, objects: saved.objects.map((o) => ({ id: o.id, kind: o.kind })) }, link: link(tr('Open in editor'), { kind: 'stageLayout', id: saved.id }) }
    }
  },
  {
    name: 'update_stage_layout',
    domain: 'stage',
    summary: 'Rename a stage layout, or change its size or its background colour.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveStageLayout'],
    args: object({ layoutId: id('Stage layout'), name: opt(str('New name.')), size: pageSize('The size it is laid out for: that of its screen,'), background: opt(str('CSS colour.')) }),
    async loses(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const size = a.size === undefined ? sizeOf(before) : buildSize(a.size)
      return [
        ...(sameSize(size, sizeOf(before)) ? [] : [tr('Change the size of the stage layout {name} from {before} to {after}', { name: q(before.name), before: sizeText(sizeOf(before)), after: sizeText(size) })]),
        ...(typeof a.background === 'string' && a.background !== before.background
          ? [tr('Change the background of the stage layout {name} from {before} to {after}', { name: q(before.name), before: before.background, after: a.background })]
          : [])
      ]
    },
    async run(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const next = clone(a.size === undefined ? before : resizeStageLayout(before, buildSize(a.size)))
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      if (typeof a.background === 'string') next.background = a.background
      const saved = await saveStage(env, next, before)
      return { summary: tr('Updated the stage layout {name}', { name: q(saved.name) }), link: link(tr('Open in editor'), { kind: 'stageLayout', id: saved.id }) }
    }
  },
  {
    name: 'add_stage_object',
    domain: 'stage',
    summary: 'Add an object to a stage layout.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveStageLayout'],
    args: object({ layoutId: id('Stage layout'), object: anyObject('The stage object.') }),
    async run(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const made = buildStageObject(a.object, env, null, 'object', sizeOf(before))
      const saved = await saveStage(env, { ...clone(before), objects: [...before.objects, made] }, before)
      const users = await outputsUsing(env, saved.id)
      return {
        summary: tr('Added a {kind} object to {name}', { kind: codeWord(made.kind), name: q(saved.name) }),
        data: { objectId: made.id, rect: made.rect, usedBy: users },
        link: link(tr('Open in editor'), { kind: 'stageLayout', id: saved.id })
      }
    }
  },
  {
    name: 'update_stage_object',
    domain: 'stage',
    summary: 'Change a stage object: place, size, style, words, clock or timer format, visibility conditions…',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveStageLayout'],
    args: object({ layoutId: id('Stage layout'), objectId: str('Object id from read.'), changes: anyObject('The fields to change.') }),
    async loses(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const current = before.objects.find((o) => o.id === a.objectId)
      if (!current) return []
      const changed = buildStageObject(a.changes, env, current, 'changes', sizeOf(before))
      const flat = (o: StageObject): Record<string, unknown> => {
        const { style, rect, ...rest } = o as unknown as Record<string, unknown>
        return { ...rest, ...(rect as Record<string, unknown>), ...((style as Record<string, unknown> | undefined) ?? {}) }
      }
      const changes = fieldChanges(flat(current), flat(changed))
      return changes.length ? [tr('Change the {kind} object of the stage layout {name}: {changes}', { kind: codeWord(current.kind), name: q(before.name), changes: changes.join(', ') })] : []
    },
    async run(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const current = before.objects.find((o) => o.id === a.objectId)
      if (!current) throw new ActionError(`${q(before.name)} has no object ${String(a.objectId)}. Its objects: ${before.objects.map((o) => `${o.kind} (${o.id})`).join(', ')}.`)
      const changed = buildStageObject(a.changes, env, current, 'changes', sizeOf(before))
      const saved = await saveStage(env, { ...clone(before), objects: before.objects.map((o) => (o.id === current.id ? changed : o)) }, before)
      return { summary: tr('Changed the {kind} object on {name}', { kind: codeWord(changed.kind), name: q(saved.name) }), link: link(tr('Open in editor'), { kind: 'stageLayout', id: saved.id }) }
    }
  },
  {
    name: 'remove_stage_object',
    domain: 'stage',
    summary: 'Remove an object from a stage layout.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveStageLayout'],
    args: object({ layoutId: id('Stage layout'), objectId: str('Object id.') }),
    async loses(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const current = before.objects.find((o) => o.id === a.objectId)
      if (!current) return []
      const said = { kind: codeWord(current.kind), name: q(before.name) }
      return [
        current.text
          ? tr('Remove the {kind} object “{text}” from the stage layout {name}', { ...said, text: gist(current.text) })
          : tr('Remove the {kind} object from the stage layout {name}', said)
      ]
    },
    async run(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const current = before.objects.find((o) => o.id === a.objectId)
      if (!current) throw new ActionError(`${q(before.name)} has no object ${String(a.objectId)}.`)
      const saved = await saveStage(env, { ...clone(before), objects: before.objects.filter((o) => o.id !== current.id) }, before)
      return { summary: tr('Removed the {kind} object from {name}', { kind: codeWord(current.kind), name: q(saved.name) }) }
    }
  },
  {
    name: 'duplicate_stage_layout',
    domain: 'stage',
    summary: 'Copy a stage layout ("… copy").',
    risk: 'change',
    runs: 'main',
    ipc: ['library:duplicateStageLayout'],
    args: object({ layoutId: id('Stage layout') }),
    async run(a, env) {
      const source = await R.stageLayout(env, a.layoutId)
      const copy = await env.ctx.invoke('library:duplicateStageLayout', source.id)
      remember(env, 'stageLayout', copy.id, null)
      return { summary: tr('Copied {name} as {name2}', { name: q(source.name), name2: q(copy.name) }), data: { layoutId: copy.id }, link: link(tr('Open in editor'), { kind: 'stageLayout', id: copy.id }) }
    }
  },
  {
    name: 'delete_stage_layout',
    domain: 'stage',
    summary: 'Delete a stage layout, a shipped one too (one always stays); its screens take the first layout.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deleteStageLayout'],
    args: object({ layoutId: id('Stage layout') }),
    async describeCall(a, env) {
      return tr('Delete the stage layout {name}', { name: q((await R.stageLayout(env, a.layoutId)).name) })
    },
    async run(a, env) {
      const layout = await R.stageLayout(env, a.layoutId)
      if ((await R.stageLayouts(env)).length <= 1) throw new ActionError(`${q(layout.name)} is the only stage layout: a stage screen needs one. Make another first.`)
      remember(env, 'stageLayout', layout.id, layout)
      await env.ctx.invoke('library:deleteStageLayout', layout.id)
      return { summary: tr('Deleted the stage layout {name}', { name: q(layout.name) }) }
    }
  },
  {
    name: 'set_stage_layout',
    domain: 'stage',
    summary: 'Switch a stage screen (or every stage screen) to a stage layout.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:stageLayout'],
    args: object({ layoutId: id('Stage layout'), outputId: opt(nullable(id('Stage screen; null or left out: every stage screen'))) }),
    async run(a, env) {
      const layout = await R.stageLayout(env, a.layoutId)
      const target = a.outputId ? await R.output(env, a.outputId) : null
      if (target && target.role !== 'stage') throw new ActionError(`${q(target.name)} is not a stage screen. Make it one first (update_output role "stage").`)
      const before = await R.outputs(env)
      for (const o of before.filter((o) => o.role === 'stage' && (!target || o.id === target.id))) remember(env, 'output', o.id, o)
      await env.ctx.invoke('program:stageLayout', target?.id ?? null, layout.id)
      return { summary: target ? tr('{screen} now shows {layout}', { screen: q(target.name), layout: q(layout.name) }) : tr('Every stage screen now shows {layout}', { layout: q(layout.name) }), link: link(tr('Open in editor'), { kind: 'stageLayout', id: layout.id, outputId: target?.id ?? null }) }
    }
  },
  {
    name: 'show_stage_message',
    domain: 'stage',
    summary: 'Show words to the people on the platform, on every stage screen’s message box.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:stageMessage'],
    args: object({ text: str('The words.', { maxLength: 500 }) }),
    async run(a, env) {
      const text = String(a.text).trim()
      if (!text) throw new ActionError('text is empty; use clear_stage_message to take the message down.')
      await env.ctx.invoke('program:stageMessage', text)
      const layouts = await R.stageLayouts(env)
      const stage = (await R.outputs(env)).filter((o) => o.role === 'stage')
      const withBox = stage.filter((o) => layouts.find((l) => l.id === (o.stageLayoutId ?? layouts[0]?.id))?.objects.some((x) => x.kind === 'message'))
      return {
        summary: tr('Showed {text} on the stage screens', { text: q(text) }),
        data: { stageScreens: stage.map((o) => o.name), showingIt: withBox.map((o) => o.name), ...(stage.length === 0 ? { note: 'There are no stage screens yet.' } : {}) }
      }
    }
  },
  {
    name: 'clear_stage_message',
    domain: 'stage',
    summary: 'Take the stage message down.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:stageMessage'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('program:stageMessage', null)
      return { summary: tr('Took the stage message down') }
    }
  }
]
