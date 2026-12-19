/**
 * How things look: slide themes (Settings › Themes › Slides and the theme
 * editor), the scripture and AI notes looks (the layout editor), and stage
 * layouts with their objects (the stage layout editor), plus the stage
 * message and the stage layout each stage screen is on.
 */
import { CANVAS, defaultTextStyle, makeId, stageTextStyle } from '@shared/defaults'
import { themedItem } from '@shared/theming'
import { MAIN_SLOT, normalName } from '@shared/text-slots'
import { coerceLookMove, coerceMotion } from '@shared/motion'
import { LOOK_MOVE_GUIDE, MOTION_GUIDE } from '../guide'
import { NEXT_THEME_MAX_S } from '@shared/verse-slide'
import { STAGE_OBJECT_KINDS, newStageObject } from '@shared/stage'
import type { DisplayLayout, LayoutRegion, LayoutRegionKind, StageLayout, StageObject, StageObjectKind, Theme, ThemeTextSlot } from '@shared/types'
import { coerceLayout, coerceStageLayout, coerceTheme } from '../../../formats'
import { buildBackground, buildLayer, mergeStyle, placeRect } from '../build'
import { paintedBox } from '@shared/box-fill'
import { clone, fieldChanges, gist, link, openItem, q, remember, saveItem, stableJson } from '../helpers'
import * as R from '../resolve'
import { anyObject, bool, id, list, nullable, num, object, oneOf, opt, str, objectOrText } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/* --------------------------------------------------------------- themes */

const saveTheme = async (env: ActionEnv, next: Theme, before: Theme | null): Promise<Theme> => {
  remember(env, 'theme', next.id, before)
  return env.ctx.invoke('library:saveTheme', { ...next, updatedAt: Date.now() })
}

/** Where a theme puts the words: a rect, a place word, or null (where each slide has them). */
const textRectFrom = (a: Record<string, unknown>, current: Theme['textRect']): Theme['textRect'] => {
  if (a.textRect === null) return null
  if (a.textRect !== undefined || a.textPosition !== undefined || a.textSize !== undefined) {
    const fallback = current ?? { x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216 }
    return placeRect({ rect: a.textRect, position: a.textPosition, size: a.textSize }, 'text', fallback)
  }
  return current
}

const THEME_FIELDS = {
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
  textBoxes: opt(
    list(
      anyObject(
        'A named text box: {name, textStyle?, rect? or position + size?, opacity?, rotation?, entrance?, motion? (as textMotion), sampleText?}. A slide’s text box of that name, or one whose name says it is the same kind (title, subtitle, reference), takes its style and place. Changes the box of that name, or adds it; rect null leaves each slide’s box where it is.'
      ),
      'The theme’s named text boxes beside its main one, Text (which textStyle, textRect and the text fields change).'
    )
  ),
  removeTextBoxes: opt(list(str('A named text box.'), 'Named text boxes to take off the theme.')),
  move: opt(nullable(anyObject(LOOK_MOVE_GUIDE))),
  active: opt(bool('Shown in the theme menus.')),
  thenThemeId: opt(
    nullable(
      id('For verses set in this theme (a screen’s scriptureLayoutId): the slide theme a reading moves to after thenAfter seconds — full screen, then beside the camera. null stays in this one.')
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
  const themeId = a.thenThemeId !== undefined ? (await R.theme(env, a.thenThemeId)).id : theme.next?.themeId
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
  if (Array.isArray(a.removeTextBoxes)) {
    for (const name of a.removeTextBoxes) {
      const key = normalName(String(name))
      if (!slots.some((s) => normalName(s.name) === key)) throw new ActionError(`${q(theme.name)} has no text box called ${q(String(name))}.`)
      slots = slots.filter((s) => normalName(s.name) !== key)
    }
  }
  if (Array.isArray(a.textBoxes)) {
    a.textBoxes.forEach((spec, i) => {
      const path = `textBoxes[${i}]`
      if (!isRecord(spec) || typeof spec.name !== 'string' || !spec.name.trim()) throw new ActionError(`${path} needs a name.`)
      const name = spec.name.trim().slice(0, 60)
      if (normalName(name) === normalName(MAIN_SLOT)) {
        throw new ActionError('Text is the theme’s main text box: change it with textStyle, textRect and the text fields.')
      }
      const at = slots.findIndex((s) => normalName(s.name) === normalName(name))
      const current: ThemeTextSlot = at >= 0 ? slots[at] : { id: makeId(), name, style: { ...theme.textStyle }, rect: null, sampleText: name }
      const next: ThemeTextSlot = { ...current, name }
      if (spec.textStyle !== undefined) next.style = mergeStyle(current.style, spec.textStyle, `${path}.textStyle`)
      if (spec.rect === null) next.rect = null
      else if (spec.rect !== undefined || spec.position !== undefined || spec.size !== undefined) {
        const fallback = current.rect ?? { x: 96, y: 60, w: CANVAS.width - 192, h: 160 }
        next.rect = placeRect({ rect: spec.rect, position: spec.position, size: spec.size }, 'text', fallback)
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
      if (at >= 0) slots[at] = next
      else slots.push(next)
    })
  }
  const out: Theme = { ...theme, textSlots: slots }
  if (slots.length === 0) delete out.textSlots
  return out
}

/** The words' opacity, turn and entrance with these arguments: null (or none) takes one away, so each slide keeps its own. */
const withWords = (a: Record<string, unknown>, theme: Theme): Theme => {
  const next = { ...theme }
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

/** A theme with update_theme's changes. */
const themeAfter = (a: Record<string, unknown>, env: ActionEnv, before: Theme): Theme => {
  const next = clone(before)
  if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
  if (a.background !== undefined) next.background = buildBackground(a.background, env)
  if (a.textStyle !== undefined) next.textStyle = mergeStyle(before.textStyle, a.textStyle, 'textStyle')
  next.textRect = textRectFrom(a, before.textRect ?? null)
  if (typeof a.sampleText === 'string') next.sampleText = a.sampleText
  if (typeof a.active === 'boolean') next.active = a.active
  return withBoxes(a, withWords(a, next))
}

/* -------------------------------------------------------------- layouts */

const REGION_KINDS: LayoutRegionKind[] = ['scripture', 'reference', 'note', 'timer', 'message']

const saveLayout = async (env: ActionEnv, next: DisplayLayout, before: DisplayLayout | null): Promise<DisplayLayout> => {
  remember(env, 'layout', next.id, before)
  const clean = coerceLayout(next)
  if (!clean) throw new ActionError('That look could not be saved.')
  return env.ctx.invoke('library:saveLayout', clean)
}

/** A region rect in percent of the screen, from {x,y,w,h} or words. */
const regionRect = (spec: unknown, current: LayoutRegion['rect'], path: string): LayoutRegion['rect'] => {
  if (!isRecord(spec)) throw new ActionError(`${path} must be {x, y, w, h} in percent of the screen (0–100).`)
  const out = { ...current }
  for (const key of ['x', 'y', 'w', 'h'] as const) {
    if (spec[key] === undefined) continue
    const n = Number(spec[key])
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new ActionError(`${path}.${key} must be a percentage, 0–100.`)
    out[key] = n
  }
  if (out.x + out.w > 100.01 || out.y + out.h > 100.01) throw new ActionError(`${path} runs off the screen: x+w and y+h must stay within 100.`)
  return out
}

const applyRegion = (layout: DisplayLayout, spec: Record<string, unknown>, path: string): DisplayLayout => {
  const kind = spec.kind as LayoutRegionKind
  if (!REGION_KINDS.includes(kind)) throw new ActionError(`${path}.kind must be one of ${REGION_KINDS.join(', ')}.`)
  const at = layout.regions.findIndex((r) => r.kind === kind)
  const current: LayoutRegion = at >= 0 ? layout.regions[at] : { kind, rect: { x: 6, y: 30, w: 88, h: 40 }, style: defaultTextStyle(), visible: true }
  const next: LayoutRegion = {
    ...current,
    rect: spec.rect !== undefined ? regionRect(spec.rect, current.rect, `${path}.rect`) : current.rect,
    // A look's box is painted as its colour says (paintedBox), so the opacity goes into the colour.
    style: spec.style !== undefined ? paintedBox(mergeStyle(current.style, spec.style, `${path}.style`), isRecord(spec.style) ? spec.style : {}) : current.style,
    visible: typeof spec.visible === 'boolean' ? spec.visible : current.visible
  }
  const regions = layout.regions.slice()
  if (at >= 0) regions[at] = next
  else regions.push(next)
  return { ...layout, regions }
}

const LAYOUT_OPTIONS = ['showTranslationName', 'showVerseNumber', 'verseNumberStyle', 'fadeOnChange', 'showNoteType'] as const

/** A look with update_layout's changes. */
const layoutAfter = (a: Record<string, unknown>, env: ActionEnv, before: DisplayLayout): DisplayLayout => {
  const next = clone(before)
  if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
  if (a.background !== undefined) next.background = buildBackground(a.background, env)
  for (const key of LAYOUT_OPTIONS) {
    if (a[key] !== undefined) (next as unknown as Record<string, unknown>)[key] = a[key]
  }
  next.preset = 'custom'
  return next
}

/** One part of a look as a card reads it: where it is, how it reads, whether it shows. */
const regionFacts = (r: LayoutRegion | undefined): Record<string, unknown> =>
  r ? { ...r.rect, ...(r.style as unknown as Record<string, unknown>), visible: r.visible } : {}

/* --------------------------------------------------------------- stage */

const saveStage = async (env: ActionEnv, next: StageLayout, before: StageLayout | null): Promise<StageLayout> => {
  const clean = coerceStageLayout({ ...next, updatedAt: Date.now() })
  if (!clean) throw new ActionError('That stage layout could not be saved.')
  remember(env, 'stageLayout', next.id, before)
  return env.ctx.invoke('library:saveStageLayout', clean)
}

const STAGE_KEYS = ['kind', 'rect', 'position', 'size', 'margin', 'style', 'text', 'outputId', 'caption', 'visible', 'rotation', 'opacity', 'border', 'boxShadow', 'radius', 'showWhen', 'clock', 'timer', 'flash', 'id']

/** A stage object from a description, or an existing one with changes. */
const buildStageObject = (spec: unknown, existing: StageObject | null, path: string): StageObject => {
  if (!isRecord(spec)) throw new ActionError(`${path} must be an object.`)
  const unknown = Object.keys(spec).filter((k) => !STAGE_KEYS.includes(k))
  if (unknown.length) throw new ActionError(`${path} has ${unknown.join(', ')}; a stage object takes: ${STAGE_KEYS.filter((k) => k !== 'id').join(', ')}.`)
  const kind = (existing?.kind ?? spec.kind) as StageObjectKind
  if (!existing && !STAGE_OBJECT_KINDS.includes(kind)) throw new ActionError(`${path}.kind must be one of ${STAGE_OBJECT_KINDS.join(', ')}.`)
  const base = existing ? clone(existing) : newStageObject(kind)
  const next: StageObject = { ...base }
  if (spec.rect !== undefined || spec.position !== undefined || spec.size !== undefined) {
    next.rect = placeRect({ rect: spec.rect, position: spec.position, size: spec.size, margin: spec.margin }, 'text', base.rect)
  }
  if (spec.style !== undefined) next.style = paintedBox(mergeStyle(base.style ?? stageTextStyle(), spec.style, `${path}.style`), isRecord(spec.style) ? spec.style : {})
  for (const key of ['text', 'outputId', 'caption', 'visible', 'rotation', 'opacity', 'border', 'boxShadow', 'radius', 'showWhen', 'clock', 'timer', 'flash'] as const) {
    if (spec[key] !== undefined) (next as unknown as Record<string, unknown>)[key] = spec[key]
  }
  return next
}

const outputsUsing = async (env: ActionEnv, layoutId: string): Promise<string[]> =>
  (await R.outputs(env)).filter((o) => o.role === 'stage' && (o.stageLayoutId ?? null) === layoutId).map((o) => o.name)

/* ------------------------------------------------------------- actions */

export const lookActions: ActionSpec[] = [
  /* ---- slide themes ---- */
  {
    name: 'create_theme',
    domain: 'themes',
    summary: 'Make a slide theme: background, text style, where the words sit, named text boxes (a title…), and layers stamped on every slide.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveTheme'],
    notes: 'layers: layer descriptions (a logo, a bar). A theme reaches an item through apply_theme, and a screen through update_output themeId.',
    args: object({ name: str('Theme name.'), ...THEME_FIELDS, layers: opt(list(anyObject('A layer description.'), 'Layers stamped on every slide.')) }),
    async run(a, env) {
      const now = Date.now()
      const base: Theme = {
        id: makeId(),
        name: String(a.name).trim() || 'New theme',
        system: false,
        active: a.active !== false,
        background: a.background !== undefined ? buildBackground(a.background, env) : { type: 'none', value: '' },
        textStyle: mergeStyle(defaultTextStyle(), a.textStyle, 'textStyle'),
        textRect: null,
        layers: ((a.layers as unknown[] | undefined) ?? []).map((spec, i) => buildLayer(spec, env, undefined, `layers[${i}]`)),
        sampleText: typeof a.sampleText === 'string' ? a.sampleText : 'Amazing grace, how sweet the sound',
        createdAt: now,
        updatedAt: now
      }
      base.textRect = textRectFrom(a, null)
      const clean = coerceTheme(await withNext(a, env, withBoxes(a, withWords(a, base))))
      if (!clean) throw new ActionError('That theme could not be made.')
      const saved = await saveTheme(env, clean, null)
      return { summary: `Made the theme ${q(saved.name)}`, data: { themeId: saved.id }, link: link('Open in editor', { kind: 'theme', id: saved.id }) }
    }
  },
  {
    name: 'update_theme',
    domain: 'themes',
    summary: 'Change a slide theme’s name, background, text style, text position, named text boxes or visibility in menus.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveTheme'],
    notes: 'Items that already wear it keep their slides until it is applied again (apply_theme); screens that use it change at once.',
    args: object({ themeId: id('Theme'), name: opt(str('New name.')), ...THEME_FIELDS }),
    // Its name and whether menus offer it are labels; its background, words and their place are the theme.
    async loses(a, env) {
      const before = await R.theme(env, a.themeId)
      const next = themeAfter(a, env, before)
      const changes = [
        ...fieldChanges({ background: before.background, textRect: before.textRect ?? null }, { background: next.background, textRect: next.textRect ?? null }),
        ...fieldChanges(before.textStyle as unknown as Record<string, unknown>, next.textStyle as unknown as Record<string, unknown>),
        ...(stableJson(before.textSlots ?? []) !== stableJson(next.textSlots ?? [])
          ? [`text boxes ${(before.textSlots ?? []).map((s) => s.name).join(', ') || 'none'} → ${(next.textSlots ?? []).map((s) => s.name).join(', ') || 'none'}`]
          : [])
      ]
      return changes.length ? [`Restyle the slide theme ${q(before.name)} (screens wearing it change at once, items when it is applied again): ${changes.join(', ')}`] : []
    },
    async run(a, env) {
      const before = await R.theme(env, a.themeId)
      const next = await withNext(a, env, themeAfter(a, env, before))
      const saved = await saveTheme(env, next, before)
      return { summary: `Updated the theme ${q(saved.name)}`, data: { themeId: saved.id }, link: link('Open in editor', { kind: 'theme', id: saved.id }) }
    }
  },
  {
    name: 'duplicate_theme',
    domain: 'themes',
    summary: 'Copy a slide theme to make one of your own from it.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveTheme'],
    args: object({ themeId: id('Theme'), name: opt(str('Name of the copy.')) }),
    async run(a, env) {
      const source = await R.theme(env, a.themeId)
      const now = Date.now()
      const copy: Theme = { ...clone(source), id: makeId(), name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : `${source.name} copy`, system: false, createdAt: now, updatedAt: now }
      const saved = await saveTheme(env, copy, null)
      return { summary: `Copied ${q(source.name)} as ${q(saved.name)}`, data: { themeId: saved.id }, link: link('Open in editor', { kind: 'theme', id: saved.id }) }
    }
  },
  {
    name: 'delete_theme',
    domain: 'themes',
    summary: 'Delete a slide theme, a built-in one too (it stays deleted). Items wearing it keep their slides.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deleteTheme'],
    args: object({ themeId: id('Theme') }),
    async describeCall(a, env) {
      return `Delete the slide theme ${q((await R.theme(env, a.themeId)).name)}`
    },
    async run(a, env) {
      const theme = await R.theme(env, a.themeId)
      remember(env, 'theme', theme.id, theme)
      await env.ctx.invoke('library:deleteTheme', theme.id)
      return { summary: `Deleted the theme ${q(theme.name)}` }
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
      const theme = await R.theme(env, a.themeId)
      const restyled = themedItem(item, theme).slides.filter((s, i) => stableJson(s) !== stableJson(item.slides[i])).length
      return restyled ? [`Restyle ${restyled} of the ${item.slides.length} slides of ${q(item.name)} in ${q(theme.name)}: their own backgrounds, text styles and theme layers are replaced`] : []
    },
    async run(a, env) {
      const item = await R.item(env, a.itemId)
      const theme = await R.theme(env, a.themeId)
      const saved = await saveItem(env, themedItem(item, theme), item)
      return { summary: `Put ${q(theme.name)} on ${q(saved.name)}`, data: { itemId: saved.id, themeId: theme.id }, link: openItem(saved.id) }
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
      const theme = a.themeId ? await R.theme(env, a.themeId) : null
      remember(env, 'settings', 'ui.defaultThemeId', { ui: { defaultThemeId: env.ctx.settings().ui.defaultThemeId } })
      await env.ctx.invoke('settings:patch', { ui: { defaultThemeId: theme?.id ?? null } })
      return { summary: theme ? `New items now start in ${q(theme.name)}` : 'New items now start with no theme' }
    }
  },

  /* ---- scripture and AI notes looks ---- */
  {
    name: 'create_layout',
    domain: 'layouts',
    summary: 'Make a scripture or AI notes look: where the verse, reference, note, timer and message sit, and how they read.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveLayout'],
    notes: 'regions: [{kind: scripture|reference|note|timer|message, rect: {x,y,w,h} in PERCENT of the screen, style, visible}]. from copies an existing look first.',
    args: object({
      name: str('Name.'),
      target: oneOf(['scripture', 'notes'], 'What it shows.'),
      from: opt(id('Look to copy')),
      background: opt(objectOrText('A colour, gradient, "none", or {assetId}.')),
      regions: opt(list(anyObject('A region.'), 'Regions.')),
      showTranslationName: opt(bool('Show the translation with the reference.')),
      showVerseNumber: opt(bool('Show verse numbers.')),
      verseNumberStyle: opt(oneOf(['superscript', 'inline', 'hidden'], 'How verse numbers show.')),
      fadeOnChange: opt(bool('Fade between verses.')),
      showNoteType: opt(bool('Label notes with their type.'))
    }),
    async run(a, env) {
      const from = a.from ? await R.layout(env, a.from) : null
      let layout: DisplayLayout = from
        ? { ...clone(from), id: makeId() }
        : { id: makeId(), name: '', target: a.target as DisplayLayout['target'], preset: 'custom', background: { type: 'none', value: '' }, regions: [], showTranslationName: true, showVerseNumber: true, verseNumberStyle: 'superscript', fadeOnChange: true, showNoteType: false }
      layout.name = String(a.name).trim() || 'New look'
      layout.target = a.target as DisplayLayout['target']
      layout.preset = 'custom'
      if (a.background !== undefined) layout.background = buildBackground(a.background, env)
      for (const key of ['showTranslationName', 'showVerseNumber', 'verseNumberStyle', 'fadeOnChange', 'showNoteType'] as const) {
        if (a[key] !== undefined) (layout as unknown as Record<string, unknown>)[key] = a[key]
      }
      ;((a.regions as unknown[] | undefined) ?? []).forEach((spec, i) => {
        if (!isRecord(spec)) throw new ActionError(`regions[${i}] must be an object.`)
        layout = applyRegion(layout, spec, `regions[${i}]`)
      })
      const saved = await saveLayout(env, layout, null)
      return { summary: `Made the ${saved.target} look ${q(saved.name)}`, data: { layoutId: saved.id }, link: link('Open', { kind: 'layout', id: saved.id }) }
    }
  },
  {
    name: 'update_layout',
    domain: 'layouts',
    summary: 'Change a scripture or AI notes look: its name, background, verse numbers, translation name, fades.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveLayout'],
    notes: 'Every screen using it changes. To move or restyle the verse or the reference, use update_layout_region.',
    args: object({
      layoutId: id('Look'),
      name: opt(str('New name.')),
      background: opt(objectOrText('A colour, gradient, "none", or {assetId}.')),
      showTranslationName: opt(bool('Show the translation.')),
      showVerseNumber: opt(bool('Show verse numbers.')),
      verseNumberStyle: opt(oneOf(['superscript', 'inline', 'hidden'], 'How verse numbers show.')),
      fadeOnChange: opt(bool('Fade between verses.')),
      showNoteType: opt(bool('Label notes with their type.'))
    }),
    async loses(a, env) {
      const before = await R.layout(env, a.layoutId)
      const next = layoutAfter(a, env, before)
      const changes = fieldChanges(before as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>, ['background', ...LAYOUT_OPTIONS])
      return changes.length ? [`Change the look ${q(before.name)} on every screen using it: ${changes.join(', ')}`] : []
    },
    async run(a, env) {
      const before = await R.layout(env, a.layoutId)
      const next = layoutAfter(a, env, before)
      const saved = await saveLayout(env, next, before)
      return { summary: `Updated the look ${q(saved.name)}`, data: { layoutId: saved.id }, link: link('Open', { kind: 'layout', id: saved.id }) }
    }
  },
  {
    name: 'update_layout_region',
    domain: 'layouts',
    summary: 'Move, resize, restyle, show or hide one part of a look: the verse text, the reference, the note, the timer or the message.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveLayout'],
    notes: 'rect is in PERCENT of the screen, 0–100 (y 75 is three quarters down). Only the given fields change. Read the look first to see where it is now.',
    args: object({
      layoutId: id('Look'),
      kind: oneOf(REGION_KINDS, 'Which part.'),
      rect: opt(anyObject('{x, y, w, h} in percent; any of them.')),
      style: opt(anyObject('Text style fields to change.')),
      visible: opt(bool('Shown or hidden.'))
    }),
    async loses(a, env) {
      const before = await R.layout(env, a.layoutId)
      const was = before.regions.find((r) => r.kind === a.kind)
      // A part the look did not have is added, not changed.
      if (!was) return []
      const next = applyRegion({ ...clone(before), preset: 'custom' }, a, 'args').regions.find((r) => r.kind === a.kind)
      const changes = fieldChanges(regionFacts(was), regionFacts(next))
      return changes.length ? [`Change the ${String(a.kind)} of the look ${q(before.name)} on every screen using it: ${changes.join(', ')}`] : []
    },
    async run(a, env) {
      const before = await R.layout(env, a.layoutId)
      const next = applyRegion({ ...clone(before), preset: 'custom' }, a, 'args')
      const saved = await saveLayout(env, next, before)
      const region = saved.regions.find((r) => r.kind === a.kind)
      return { summary: `Changed the ${String(a.kind)} of ${q(saved.name)}`, data: { layoutId: saved.id, region: region ? { rect: region.rect, fontSize: region.style.fontSize, visible: region.visible } : null } }
    }
  },
  {
    name: 'duplicate_layout',
    domain: 'layouts',
    summary: 'Copy a scripture or AI notes look.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveLayout'],
    args: object({ layoutId: id('Look'), name: opt(str('Name of the copy.')) }),
    async run(a, env) {
      const source = await R.layout(env, a.layoutId)
      const copy: DisplayLayout = { ...clone(source), id: makeId(), name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : `${source.name} copy` }
      const saved = await saveLayout(env, copy, null)
      return { summary: `Copied ${q(source.name)} as ${q(saved.name)}`, data: { layoutId: saved.id } }
    }
  },
  {
    name: 'delete_layout',
    domain: 'layouts',
    summary: 'Delete a scripture or AI notes look, a built-in one too (the last of each kind stays); screens on it move to another.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deleteLayout'],
    args: object({ layoutId: id('Look') }),
    async describeCall(a, env) {
      return `Delete the look ${q((await R.layout(env, a.layoutId)).name)}`
    },
    async run(a, env) {
      const layout = await R.layout(env, a.layoutId)
      if ((await R.layouts(env)).filter((l) => l.target === layout.target).length <= 1) {
        throw new ActionError(`${q(layout.name)} is the only ${layout.target === 'scripture' ? 'scripture' : 'AI notes'} look: the screens need one. Make another first.`)
      }
      remember(env, 'layout', layout.id, layout)
      await env.ctx.invoke('library:deleteLayout', layout.id)
      return { summary: `Deleted the look ${q(layout.name)}` }
    }
  },
  {
    name: 'set_default_layout',
    domain: 'layouts',
    summary: 'Choose the scripture or AI notes look every screen uses unless it names its own.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ layoutId: id('Look') }),
    async run(a, env) {
      const layout = await R.layout(env, a.layoutId)
      const key = layout.target === 'notes' ? 'notesLayoutId' : 'scriptureLayoutId'
      const display = env.ctx.settings().display
      remember(env, 'settings', `display.${key}`, { display: { [key]: display[key] } })
      await env.ctx.invoke('settings:patch', { display: { [key]: layout.id } })
      return { summary: `${layout.target === 'notes' ? 'AI notes' : 'Scripture'} now shows in ${q(layout.name)}` }
    }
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
    args: object({ name: str('Name.'), from: opt(id('Stage layout to copy')), background: opt(str('CSS colour behind everything.')), objects: opt(list(anyObject('A stage object.'), 'Objects, back to front.')) }),
    async run(a, env) {
      const from = a.from ? await R.stageLayout(env, a.from) : null
      const now = Date.now()
      const layout: StageLayout = from
        ? { ...clone(from), id: makeId(), objects: from.objects.map((o) => ({ ...clone(o), id: makeId() })), createdAt: now, updatedAt: now }
        : { id: makeId(), name: '', background: '#000000', objects: [], createdAt: now, updatedAt: now }
      delete layout.system
      layout.name = String(a.name).trim() || 'New layout'
      if (typeof a.background === 'string') layout.background = a.background
      ;((a.objects as unknown[] | undefined) ?? []).forEach((spec, i) => layout.objects.push(buildStageObject(spec, null, `objects[${i}]`)))
      const saved = await saveStage(env, layout, null)
      return { summary: `Made the stage layout ${q(saved.name)}`, data: { layoutId: saved.id, objects: saved.objects.map((o) => ({ id: o.id, kind: o.kind })) }, link: link('Open in editor', { kind: 'stageLayout', id: saved.id }) }
    }
  },
  {
    name: 'update_stage_layout',
    domain: 'stage',
    summary: 'Rename a stage layout or change its background colour.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveStageLayout'],
    args: object({ layoutId: id('Stage layout'), name: opt(str('New name.')), background: opt(str('CSS colour.')) }),
    async loses(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      return typeof a.background === 'string' && a.background !== before.background
        ? [`Change the background of the stage layout ${q(before.name)} from ${before.background} to ${a.background}`]
        : []
    },
    async run(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const next = clone(before)
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      if (typeof a.background === 'string') next.background = a.background
      const saved = await saveStage(env, next, before)
      return { summary: `Updated the stage layout ${q(saved.name)}`, link: link('Open in editor', { kind: 'stageLayout', id: saved.id }) }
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
      const made = buildStageObject(a.object, null, 'object')
      const saved = await saveStage(env, { ...clone(before), objects: [...before.objects, made] }, before)
      const users = await outputsUsing(env, saved.id)
      return {
        summary: `Added a ${made.kind} object to ${q(saved.name)}`,
        data: { objectId: made.id, rect: made.rect, usedBy: users },
        link: link('Open in editor', { kind: 'stageLayout', id: saved.id })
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
      const changed = buildStageObject(a.changes, current, 'changes')
      const flat = (o: StageObject): Record<string, unknown> => {
        const { style, rect, ...rest } = o as unknown as Record<string, unknown>
        return { ...rest, ...(rect as Record<string, unknown>), ...((style as Record<string, unknown> | undefined) ?? {}) }
      }
      const changes = fieldChanges(flat(current), flat(changed))
      return changes.length ? [`Change the ${current.kind} object of the stage layout ${q(before.name)}: ${changes.join(', ')}`] : []
    },
    async run(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const current = before.objects.find((o) => o.id === a.objectId)
      if (!current) throw new ActionError(`${q(before.name)} has no object ${String(a.objectId)}. Its objects: ${before.objects.map((o) => `${o.kind} (${o.id})`).join(', ')}.`)
      const changed = buildStageObject(a.changes, current, 'changes')
      const saved = await saveStage(env, { ...clone(before), objects: before.objects.map((o) => (o.id === current.id ? changed : o)) }, before)
      return { summary: `Changed the ${changed.kind} object on ${q(saved.name)}`, link: link('Open in editor', { kind: 'stageLayout', id: saved.id }) }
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
      return current ? [`Remove the ${current.kind} object${current.text ? ` “${gist(current.text)}”` : ''} from the stage layout ${q(before.name)}`] : []
    },
    async run(a, env) {
      const before = await R.stageLayout(env, a.layoutId)
      const current = before.objects.find((o) => o.id === a.objectId)
      if (!current) throw new ActionError(`${q(before.name)} has no object ${String(a.objectId)}.`)
      const saved = await saveStage(env, { ...clone(before), objects: before.objects.filter((o) => o.id !== current.id) }, before)
      return { summary: `Removed the ${current.kind} object from ${q(saved.name)}` }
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
      return { summary: `Copied ${q(source.name)} as ${q(copy.name)}`, data: { layoutId: copy.id }, link: link('Open in editor', { kind: 'stageLayout', id: copy.id }) }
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
      return `Delete the stage layout ${q((await R.stageLayout(env, a.layoutId)).name)}`
    },
    async run(a, env) {
      const layout = await R.stageLayout(env, a.layoutId)
      if ((await R.stageLayouts(env)).length <= 1) throw new ActionError(`${q(layout.name)} is the only stage layout: a stage screen needs one. Make another first.`)
      remember(env, 'stageLayout', layout.id, layout)
      await env.ctx.invoke('library:deleteStageLayout', layout.id)
      return { summary: `Deleted the stage layout ${q(layout.name)}` }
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
      if (target && target.role !== 'stage') throw new ActionError(`${q(target.name)} is an audience screen. Make it a stage screen first (update_output role "stage").`)
      const before = await R.outputs(env)
      for (const o of before.filter((o) => o.role === 'stage' && (!target || o.id === target.id))) remember(env, 'output', o.id, o)
      await env.ctx.invoke('program:stageLayout', target?.id ?? null, layout.id)
      return { summary: `${target ? q(target.name) : 'Every stage screen'} now shows ${q(layout.name)}`, link: link('Open in editor', { kind: 'stageLayout', id: layout.id, outputId: target?.id ?? null }) }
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
        summary: `Showed ${q(text)} on the stage screens`,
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
      return { summary: 'Took the stage message down' }
    }
  }
]
