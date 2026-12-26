/**
 * Slides and their layers: what the slide grid's menus and the slide editor
 * do — adding, rewording, restyling, rearranging and removing slides; adding
 * and changing text, pictures, video, shapes, timers, icons and HTML; the
 * slide's background, transition and notes; the actions a slide runs when it
 * goes live; and the Go to next timer, which moves a presentation on.
 *
 * Layer actions work on any slide: an item's, a prop's, a message theme's, or
 * the layers a theme stamps on every slide (see targets.ts).
 */
import { tr, trn } from '../../../../../shared/i18n'
import { makeId } from '@shared/defaults'
import { itemSize, sizeOf, withSize } from '@shared/sizes'
import { newSlideTheme, themeNewSlides } from '@shared/theming'
import { GO_TO_NEXT_MAX, goToNextLabel, goToNextSeconds, withGoToNext, withGoToNextLoop, withSlideGoToNext } from '@shared/go-to-next'
import { assetSrc } from '@shared/media'
import type { Layer, ServiceItem, Slide, SlideAction } from '@shared/types'
import { SLIDE_ACTION_SHAPES, buildBackground, buildLayer, buildSlide, buildSlideAction, buildTransition, layerSummary, primaryText, slideWords, withText } from '../build'
import { codeWord, andList, clone, editItem, fieldChanges, gist, indices, openItem, q, saveItem, stableJson } from '../helpers'
import * as R from '../resolve'
import { anyObject, anyValue, bool, id, int, list, nullable, num, object, oneOf, opt, str, objectOrText } from '../schema'
import { SLIDE_FIELDS, TARGET_FIELDS, layerOf, resolveTarget } from '../targets'
import { ActionError, type ActionSpec } from '../types'
import { withSlideBox } from '@shared/slide-box'

const LAYER_GUIDE = 'See describe for the layer shape; an image or video layer needs an assetId.'

/** A slide action by what it does, its id aside: the same action set again is not one lost. */
const actionKey = (action: SlideAction): string => {
  const { id: _id, ...rest } = action as SlideAction & { id?: string }
  return stableJson(rest)
}

/** Where a slide goes in an item: an index, or "end" (the last place). */
const placeAt = (item: ServiceItem, to: unknown): number => {
  if (typeof to === 'string' && /^\s*(?:end|last)\s*$/i.test(to)) return item.slides.length - 1
  return R.slideIndex(item, to)
}

/** A layer's settings side by side, its place and style among them, for naming what a change does to it. */
const layerFacts = (layer: Layer): Record<string, unknown> => {
  const { id: _id, text: _text, rect, style, ...rest } = layer as unknown as Record<string, unknown>
  return { ...rest, ...((rect as Record<string, unknown> | undefined) ?? {}), ...((style as Record<string, unknown> | undefined) ?? {}) }
}

/** "1, 2 and 5": the slides of a set of 0-based indexes. */
const slideNumbers = (which: Iterable<number>): string => andList([...new Set(which)].sort((x, y) => x - y).map((n) => String(n + 1)))

/** A slide action for a card: "the timer start action", "the clear (all) action". */
const describeSlideAction = (action: SlideAction): string => {
  const { id: _id, kind, ...rest } = action as SlideAction & { id?: string }
  const detail = Object.values(rest).filter((v) => typeof v === 'string' || typeof v === 'boolean').map(String).slice(0, 2).join(' ')
  return detail ? tr('the {kind} ({detail}) action', { kind: codeWord(kind), detail }) : tr('the {kind} action', { kind: codeWord(kind) })
}

export const slideActions: ActionSpec[] = [
  {
    name: 'add_slides',
    domain: 'slides',
    summary: 'Add slides to an item, at the end or at a position. New slides take the item’s theme.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    notes: 'Each slide is a description (see describe) or just its words. For a song, set group ("Verse 1", "Chorus").',
    args: object({
      itemId: id('Item'),
      slides: list(objectOrText('A slide description, or a string of words.'), 'The new slides, in order.', { minItems: 1 }),
      at: opt(int('0-based index to insert at; the end when left out.', { minimum: 0 }))
    }),
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const page = itemSize(before)
      const made = (a.slides as unknown[]).map((spec, i) => buildSlide(spec, env, `slides[${i}]`, page))
      const theme = newSlideTheme(before.themeId, env.ctx.settings().ui.defaultThemeId, (id) => env.ctx.services.library?.getTheme(id))
      const slides = before.slides.slice()
      const at = typeof a.at === 'number' ? Math.min(a.at, slides.length) : slides.length
      slides.splice(at, 0, ...themeNewSlides(made, theme))
      const saved = await saveItem(env, { ...before, slides }, before)
      return {
        summary: trn(made.length, 'Added {n} slide to {name}', 'Added {n} slides to {name}', { name: q(saved.name) }),
        data: { itemId: saved.id, at, count: made.length, total: saved.slides.length },
        link: editItem(saved.id, at)
      }
    }
  },
  {
    name: 'add_media_slides',
    domain: 'slides',
    summary: 'Add one slide per picture or video, each filling the screen as an image or video layer (background: true puts it in the slide’s background).',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    args: object({
      itemId: id('Item'),
      assetIds: list(id('Media file'), 'Pictures or videos, in order.', { minItems: 1 }),
      at: opt(int('0-based index to insert at.', { minimum: 0 })),
      background: opt(bool('true puts each in the slide’s background instead of a layer. Only when the operator asks for a background.'))
    }),
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const page = itemSize(before)
      const made: Slide[] = []
      for (const [i, ref] of (a.assetIds as unknown[]).entries()) {
        const asset = await R.media(env, ref)
        if (asset.kind === 'audio') throw new ActionError(`"${asset.name}" is audio; only pictures and videos make slides.`)
        /*
         * A layer unless a background was asked for: a picture put on a slide
         * is a picture on it, which the operator can move, size and stack, and
         * which a theme's background does not replace.
         */
        if (a.background !== true) {
          const video = asset.kind === 'video' ? { loop: true, autoplay: true, muted: true } : {}
          made.push({
            id: makeId(),
            kind: asset.kind,
            title: asset.name.replace(/\.[^.]+$/, ''),
            background: { type: 'none', value: '' },
            layers: [
              buildLayer(
                { kind: asset.kind, assetId: asset.id, position: 'full', fit: asset.fit ?? 'cover', ...(asset.crop ? { crop: asset.crop } : {}), ...video },
                env,
                undefined,
                `assetIds[${i}]`,
                page
              )
            ],
            transition: { kind: 'fade', duration: 220 }
          })
          continue
        }
        made.push({
          id: makeId(),
          kind: asset.kind,
          title: asset.name.replace(/\.[^.]+$/, ''),
          background: {
            type: asset.kind,
            value: assetSrc(asset),
            assetId: asset.id,
            fit: asset.fit ?? 'cover',
            ...(asset.crop ? { crop: asset.crop } : {}),
            ...(asset.kind === 'video' ? { loop: true, autoplay: true, muted: true } : {})
          },
          layers: [],
          transition: { kind: 'fade', duration: 220 }
        })
      }
      const slides = before.slides.slice()
      const at = typeof a.at === 'number' ? Math.min(a.at, slides.length) : slides.length
      slides.splice(at, 0, ...made.map((s) => withSize(s, page)))
      const saved = await saveItem(env, { ...before, slides }, before)
      return { summary: trn(made.length, 'Added {n} media slide to {name}', 'Added {n} media slides to {name}', { name: q(saved.name) }), data: { itemId: saved.id, at }, link: editItem(saved.id, at) }
    }
  },
  {
    name: 'update_slide',
    domain: 'slides',
    summary: 'Change a slide’s words, title, group, notes, background or transition.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem', 'props:save', 'messages:saveTheme'],
    notes:
      'text replaces the words of the slide’s first text box (one is added if it has none). background: a colour, a CSS gradient, "none", or {assetId, fit, dim, and for a video loop, autoplay, muted}; ' +
      'an object with only fit, dim, loop, autoplay or muted changes the background already there (muted false plays a video’s sound on the audience screens). ' +
      'transition: {kind: none|fade|slide|zoom, duration ms}.',
    args: object({
      ...SLIDE_FIELDS,
      text: opt(str('The slide’s words.')),
      title: opt(str('Label under the thumbnail.')),
      group: opt(str('Song section: Verse 1, Chorus…; empty to clear.')),
      notes: opt(str('Speaker notes.')),
      background: opt(objectOrText('Colour string, gradient, "none", or {assetId, fit, dim, loop, autoplay, muted}.')),
      transition: opt(objectOrText('{kind, duration}, or just the kind.'))
    }),
    // Its words are what the slide is; the rest is how it looks.
    async loses(a, env) {
      if (typeof a.text !== 'string') return []
      const target = await resolveTarget(a, env)
      const was = primaryText(target.slide)?.text ?? ''
      return was.trim() && was.trim() !== a.text.trim() ? [tr('Replace the words of {target}: “{before}” → “{after}”', { target: target.shown, before: gist(was), after: gist(a.text) })] : []
    },
    async run(a, env) {
      const target = await resolveTarget(a, env)
      let next = clone(target.slide)
      if (typeof a.text === 'string') next = withText(next, a.text)
      if (typeof a.title === 'string') next.title = a.title
      if (typeof a.group === 'string') {
        if (a.group.trim()) next.group = a.group.trim()
        else delete next.group
      }
      if (typeof a.notes === 'string') next.notes = a.notes
      if (a.background !== undefined) {
        const spec = a.background as unknown
        // Only how it plays or sits: those change the background that is there, its picture or video kept.
        const partial =
          !!spec && typeof spec === 'object' && !Array.isArray(spec) &&
          !['type', 'assetId', 'color', 'gradient', 'value'].some((k) => k in (spec as Record<string, unknown>))
        next.background = buildBackground(partial ? { ...next.background, ...(spec as Record<string, unknown>) } : spec, env)
      }
      if (a.transition !== undefined) next.transition = buildTransition(a.transition, 'transition')
      await target.save(next)
      return { summary: tr('Updated {name}', { name: target.label }), data: { words: slideWords(next) }, link: target.link }
    }
  },
  {
    name: 'delete_slides',
    domain: 'slides',
    summary: 'Remove slides from an item.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:saveItem'],
    args: object({ itemId: id('Item'), slides: list(int('0-based slide index.'), 'Which slides.', { minItems: 1 }) }),
    async describeCall(a, env) {
      const item = await R.item(env, a.itemId)
      const gone = indices(a.slides, item.slides.length, 'slide')
      return trn(gone.length, 'Remove slide {numbers} from {name}', 'Remove slides {numbers} from {name}', {
        numbers: gone.map((n) => n + 1).join(', '),
        name: q(item.name)
      })
    },
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const gone = new Set(indices(a.slides, before.slides.length, 'slide'))
      const goneIds = new Set(before.slides.filter((_, i) => gone.has(i)).map((s) => s.id))
      const next = { ...before, slides: before.slides.filter((_, i) => !gone.has(i)) }
      if (next.arrangement) next.arrangement = next.arrangement.filter((sid) => !goneIds.has(sid))
      const saved = await saveItem(env, next, before)
      return { summary: trn(gone.size, 'Removed {n} slide from {name}', 'Removed {n} slides from {name}', { name: q(saved.name) }), data: { itemId: saved.id, total: saved.slides.length }, link: editItem(saved.id) }
    }
  },
  {
    name: 'disable_slides',
    domain: 'slides',
    summary: 'Disable slides, or enable them again. Next, Previous and automatic following pass over a disabled slide; a click still puts it up.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    args: object({
      itemId: id('Item'),
      slides: list(int('0-based slide index.'), 'Which slides.', { minItems: 1 }),
      disabled: opt(bool('false enables them; true when left out.'))
    }),
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const which = new Set(indices(a.slides, before.slides.length, 'slide'))
      const off = a.disabled !== false
      const slides = before.slides.map((slide, i) => {
        if (!which.has(i)) return slide
        const { disabled: _was, ...rest } = slide
        return off ? { ...rest, disabled: true } : rest
      })
      const saved = await saveItem(env, { ...before, slides }, before)
      return {
        summary: off
          ? trn(which.size, 'Disabled slide {slides} of {name}', 'Disabled slides {slides} of {name}', { slides: slideNumbers(which), name: q(saved.name) })
          : trn(which.size, 'Enabled slide {slides} of {name}', 'Enabled slides {slides} of {name}', { slides: slideNumbers(which), name: q(saved.name) }),
        data: { itemId: saved.id, disabled: saved.slides.flatMap((slide, i) => (slide.disabled ? [i] : [])) },
        link: editItem(saved.id, Math.min(...which))
      }
    }
  },
  {
    name: 'set_go_to_next',
    domain: 'slides',
    summary: 'Set the Go to next timer: a presentation whose slides go on by themselves (a slideshow), or stay up until someone moves on.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    notes:
      'It runs from whichever slide is put up (show_slide), until something else goes up or the slide is cleared. A slide with a video that plays once lets it finish first, so 0 is as the video ends. ' +
      'Without slides, every slide gets the time, over any of its own.',
    args: object({
      itemId: id('Item'),
      seconds: opt(nullable(num('How long each slide stays up; null: until someone moves on.', { minimum: 0, maximum: GO_TO_NEXT_MAX }))),
      slides: opt(list(int('0-based slide index.'), 'Only these slides.', { minItems: 1 })),
      loop: opt(bool('Whether the last slide goes on to the first; true when a time is first set.'))
    }),
    async run(a, env) {
      if (a.seconds === undefined && a.loop === undefined) throw new ActionError('Give seconds (null to stay up), or loop.')
      if (a.slides !== undefined && a.seconds === undefined) throw new ActionError('slides says which slides get the seconds; give seconds too.')
      const before = await R.item(env, a.itemId)
      const seconds = a.seconds === null ? null : goToNextSeconds(a.seconds)
      const which = Array.isArray(a.slides) ? indices(a.slides, before.slides.length, 'slide') : null
      const timed = a.seconds === undefined ? before : which ? withSlideGoToNext(before, which, seconds) : withGoToNext(before, seconds)
      const saved = await saveItem(env, typeof a.loop === 'boolean' ? withGoToNextLoop(timed, a.loop) : timed, before)
      const what = which ? trn(new Set(which).size, 'Slide {slides} of {name}', 'Slides {slides} of {name}', { slides: slideNumbers(which), name: q(saved.name) }) : q(saved.name)
      return {
        summary:
          a.seconds === undefined
            ? saved.goToNext?.loop
              ? tr('{name} goes back to the first slide after the last', { name: q(saved.name) })
              : tr('{name} stops at the last slide', { name: q(saved.name) })
            : seconds === null
              ? trn(which?.length ?? 1, '{what} stays up until someone moves on', '{what} stay up until someone moves on', { what })
              : trn(which?.length ?? 1, '{what} goes on after {time}', '{what} go on after {time}', { what, time: goToNextLabel(seconds) }),
        data: { itemId: saved.id, goToNext: saved.goToNext ?? null },
        link: openItem(saved.id, which ? Math.min(...which) : 0)
      }
    }
  },
  {
    name: 'move_slide',
    domain: 'slides',
    summary: 'Move a slide to another position in its item.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    args: object({ itemId: id('Item'), from: int('0-based index now.'), to: anyValue('0-based index it should end up at, or "end".') }),
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const from = R.slideIndex(before, a.from)
      const to = placeAt(before, a.to)
      const slides = before.slides.slice()
      const [moved] = slides.splice(from, 1)
      slides.splice(to, 0, moved)
      const saved = await saveItem(env, { ...before, slides }, before)
      return { summary: tr('Moved slide {n} of {name} to position {to} of {total}', { n: from + 1, name: q(saved.name), to: to + 1, total: saved.slides.length }), data: { to, total: saved.slides.length }, link: editItem(saved.id, to) }
    }
  },
  {
    name: 'duplicate_slide',
    domain: 'slides',
    summary: 'Copy a slide, placing the copy right after it, or where `at` says ("end").',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    args: object({ itemId: id('Item'), slide: int('0-based slide index.'), at: opt(anyValue('Where the copy goes: an index in the item as it will be, or "end"; right after the original when left out.')) }),
    /*
     * The count comes back with it. "Copy slide 2 to the end" was a copy and
     * a move to index 5 — the end of the six slides the model had been
     * shown, one short of the seven there were once it had copied.
     */
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const index = R.slideIndex(before, a.slide)
      const copy = clone(before.slides[index])
      copy.id = makeId()
      copy.layers = copy.layers.map((l) => (l.id.startsWith('theme-layer:') ? l : { ...l, id: makeId() }))
      const slides = before.slides.slice()
      const at = a.at === undefined ? index + 1 : placeAt({ ...before, slides: [...slides, copy] }, a.at)
      slides.splice(at, 0, copy)
      const saved = await saveItem(env, { ...before, slides }, before)
      return { summary: tr('Copied slide {n} of {name} to position {to} of {total}', { n: index + 1, name: q(saved.name), to: at + 1, total: saved.slides.length }), data: { at, total: saved.slides.length }, link: editItem(saved.id, at) }
    }
  },
  {
    name: 'add_layer',
    domain: 'slides',
    summary: 'Add a layer (text, image, video, shape, timer, icon, HTML) to a slide, a theme, a prop or a message theme.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem', 'props:save', 'messages:saveTheme', 'library:saveTheme'],
    notes: `layer: ${LAYER_GUIDE} Place it with rect, or position (top-left … bottom-right, center, full) + size (small|medium|large|{w,h}) + margin. It goes on top unless at says otherwise.`,
    args: object({
      ...TARGET_FIELDS,
      layer: anyObject('The layer to add.'),
      at: opt(int('0-based stacking position; 0 is at the back. On top when left out.', { minimum: 0 }))
    }),
    async run(a, env) {
      const target = await resolveTarget(a, env)
      const layer = buildLayer(a.layer, env, undefined, 'layer', sizeOf(target.slide))
      const next = clone(target.slide)
      const at = typeof a.at === 'number' ? Math.min(a.at, next.layers.length) : next.layers.length
      next.layers.splice(at, 0, layer)
      // A theme has one slide box: this one now.
      if (layer.slideBox) next.layers = withSlideBox(next.layers, layer.id)
      await target.save(next)
      return { summary: tr('Added a {kind} layer {name} to {name2}', { kind: codeWord(layer.kind), name: q(layer.name), name2: target.label }), data: { layerId: layer.id, layer: layerSummary(layer) }, link: target.link }
    }
  },
  {
    name: 'update_layer',
    domain: 'slides',
    summary: 'Change a layer: its words, style, place and size, picture, fit, scrolling, fill, timer format…',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem', 'props:save', 'messages:saveTheme', 'library:saveTheme'],
    notes:
      'changes: only the fields to change. style is merged into the current style; scroll true/false or a partial scroll setting. ' +
      'position/size move and resize it (size alone keeps its top-left corner).',
    args: object({ ...TARGET_FIELDS, layerId: str('Layer id (or its name) from read.'), changes: anyObject('The fields to change.') }),
    /*
     * A layer's words replaced, anywhere; and any change at all to a layer of
     * a theme or a message theme, which every slide or message wearing
     * it shows.
     */
    async loses(a, env) {
      const target = await resolveTarget(a, env)
      const current = layerOf(target, a.layerId)
      const layer = buildLayer(a.changes, env, current, 'changes', sizeOf(target.slide))
      const out: string[] = []
      if (current.kind === 'text' && layer.kind === 'text' && current.text.trim() && current.text.trim() !== layer.text.trim()) {
        out.push(
          tr('Replace the words of {name} on {target}: “{before}” → “{after}”', {
            name: q(current.name),
            target: target.shown,
            before: gist(current.text),
            after: gist(layer.text)
          })
        )
      }
      if (a.themeId || a.messageThemeId) {
        const changes = fieldChanges(layerFacts(current), layerFacts(layer))
        if (changes.length) out.push(tr('Restyle {name} on {target}, which everything wearing it shows: {changes}', { name: q(current.name), target: target.shown, changes: changes.join(', ') }))
      }
      return out
    },
    async run(a, env) {
      const target = await resolveTarget(a, env)
      const current = layerOf(target, a.layerId)
      const layer = buildLayer(a.changes, env, current, 'changes', sizeOf(target.slide))
      const next = clone(target.slide)
      next.layers = next.layers.map((l) => (l.id === current.id ? layer : l))
      if (layer.slideBox) next.layers = withSlideBox(next.layers, layer.id)
      await target.save(next)
      return { summary: tr('Changed the layer {name} on {name2}', { name: q(layer.name), name2: target.label }), data: { layerId: layer.id, layer: layerSummary(layer) }, link: target.link }
    }
  },
  {
    name: 'remove_layer',
    domain: 'slides',
    summary: 'Remove a layer.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem', 'props:save', 'messages:saveTheme', 'library:saveTheme'],
    args: object({ ...TARGET_FIELDS, layerId: str('Layer id (or its name).') }),
    async loses(a, env) {
      const target = await resolveTarget(a, env)
      const layer = layerOf(target, a.layerId)
      const said = { kind: codeWord(layer.kind), name: q(layer.name), target: target.shown }
      return [
        layer.kind === 'text' && layer.text.trim()
          ? tr('Remove the {kind} layer {name} from {target}: “{text}”', { ...said, text: gist(layer.text) })
          : tr('Remove the {kind} layer {name} from {target}', said)
      ]
    },
    async run(a, env) {
      const target = await resolveTarget(a, env)
      const layer = layerOf(target, a.layerId)
      const next = clone(target.slide)
      next.layers = next.layers.filter((l) => l.id !== layer.id)
      await target.save(next)
      return { summary: tr('Removed the layer {name} from {name2}', { name: q(layer.name), name2: target.label }), link: target.link }
    }
  },
  {
    name: 'arrange_layer',
    domain: 'slides',
    summary: 'Bring a layer to the front, send it to the back, or move it one step.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem', 'props:save', 'messages:saveTheme', 'library:saveTheme'],
    args: object({ ...TARGET_FIELDS, layerId: str('Layer id (or its name).'), to: oneOf(['front', 'back', 'forward', 'backward'], 'Where it goes in the stack.') }),
    async run(a, env) {
      const target = await resolveTarget(a, env)
      const layer = layerOf(target, a.layerId)
      const layers = target.slide.layers.slice()
      const from = layers.findIndex((l) => l.id === layer.id)
      layers.splice(from, 1)
      const to = a.to === 'front' ? layers.length : a.to === 'back' ? 0 : a.to === 'forward' ? Math.min(layers.length, from + 1) : Math.max(0, from - 1)
      layers.splice(to, 0, layer)
      await target.save({ ...target.slide, layers })
      return { summary: (a.to === 'front'
          ? tr('Moved {name} to the front on {place}', { name: q(layer.name), place: target.label })
          : a.to === 'back'
            ? tr('Moved {name} to the back on {place}', { name: q(layer.name), place: target.label })
            : a.to === 'forward'
              ? tr('Moved {name} forward on {place}', { name: q(layer.name), place: target.label })
              : tr('Moved {name} backward on {place}', { name: q(layer.name), place: target.label })), link: target.link }
    }
  },
  {
    name: 'set_slide_actions',
    domain: 'slides',
    summary: 'Set what else happens when a slide goes live: clear a layer, show media, a prop or a message, drive the timer, switch stage screens, run a macro.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    notes: `actions replaces the list ([] clears it). Kinds: ${SLIDE_ACTION_SHAPES}`,
    args: object({ itemId: id('Item'), slide: int('0-based slide index.'), actions: list(anyObject('A slide action.'), 'The actions, in order.') }),
    // The list is replaced: an action the slide had and the new list lacks goes.
    async loses(a, env) {
      const item = await R.item(env, a.itemId)
      const index = R.slideIndex(item, a.slide)
      const had = item.slides[index].actions ?? []
      if (!had.length) return []
      const kept = new Set((a.actions as unknown[]).map((spec, i) => actionKey(buildSlideAction(spec, env, `actions[${i}]`))))
      const gone = had.filter((x) => !kept.has(actionKey(x)))
      return gone.length ? [tr('Take {actions} off {name} slide {number}', { actions: andList(gone.map(describeSlideAction)), name: q(item.name), number: index + 1 })] : []
    },
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const index = R.slideIndex(before, a.slide)
      const actions = (a.actions as unknown[]).map((spec, i) => buildSlideAction(spec, env, `actions[${i}]`))
      const slides = before.slides.slice()
      const next = { ...slides[index] }
      if (actions.length) next.actions = actions
      else delete next.actions
      slides[index] = next
      const saved = await saveItem(env, { ...before, slides }, before)
      return { summary: trn(actions.length, 'Set {n} action on {name} slide {slide}', 'Set {n} actions on {name} slide {slide}', { name: q(saved.name), slide: index + 1 }), data: { actions }, link: editItem(saved.id, index) }
    }
  },
  {
    name: 'add_slide_action',
    domain: 'slides',
    summary: 'Add one action to a slide’s list (see set_slide_actions for the kinds).',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    args: object({ itemId: id('Item'), slide: int('0-based slide index.'), action: anyObject('The slide action.') }),
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const index = R.slideIndex(before, a.slide)
      const action = buildSlideAction(a.action, env)
      const slides = before.slides.slice()
      slides[index] = { ...slides[index], actions: [...(slides[index].actions ?? []), action] }
      const saved = await saveItem(env, { ...before, slides }, before)
      return { summary: tr('Added an action to {name} slide {n}', { name: q(saved.name), n: index + 1 }), data: { actionId: action.id }, link: editItem(saved.id, index) }
    }
  },
  {
    name: 'remove_slide_action',
    domain: 'slides',
    summary: 'Remove one action from a slide.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    args: object({ itemId: id('Item'), slide: int('0-based slide index.'), actionId: str('The action id, from read.') }),
    async loses(a, env) {
      const item = await R.item(env, a.itemId)
      const index = R.slideIndex(item, a.slide)
      const action = (item.slides[index].actions ?? []).find((x) => x.id === a.actionId)
      return action ? [tr('Take {actions} off {name} slide {number}', { actions: describeSlideAction(action), name: q(item.name), number: index + 1 })] : []
    },
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const index = R.slideIndex(before, a.slide)
      const current = before.slides[index].actions ?? []
      if (!current.some((x) => x.id === a.actionId)) {
        throw new ActionError(`Slide ${index + 1} of ${q(before.name)} has no action ${String(a.actionId)}. Its actions: ${current.map((x) => `${x.kind} (${x.id})`).join(', ') || 'none'}.`)
      }
      const slides = before.slides.slice()
      const rest = current.filter((x) => x.id !== a.actionId)
      const next = { ...slides[index] }
      if (rest.length) next.actions = rest
      else delete next.actions
      slides[index] = next
      const saved = await saveItem(env, { ...before, slides }, before)
      return { summary: tr('Removed an action from {name} slide {n}', { name: q(saved.name), n: index + 1 }), link: editItem(saved.id, index) }
    }
  }
]
