/**
 * The slide a layer action works on: a slide of an item, a prop, a message
 * theme, or the layers a theme stamps onto every slide. Each is saved
 * through its own handler, with what it was remembered for undo.
 */
import { tr } from '../../../../shared/i18n'
import type { AssistantLink, Layer, Slide } from '@shared/types'
import { sizeOf, withSize } from '@shared/sizes'
import { clone, editItem, link, q, remember, saveItem } from './helpers'
import * as R from './resolve'
import { int, nullable, opt, str } from './schema'
import { ActionError, type ActionEnv } from './types'

export interface SlideTarget {
  /** “Amazing Grace” slide 3, the prop “Logo”. */
  label: string
  /** The same as `label`, as the operator's card names it. */
  shown: string
  slide: Slide
  save: (next: Slide) => Promise<void>
  link: AssistantLink
}

/** The fields an action takes to name its slide. */
export const TARGET_FIELDS = {
  itemId: opt(str('Item whose slide it is (with slide).')),
  slide: opt(int('0-based slide index in the item.', { minimum: 0 })),
  propId: opt(str('Prop (its one slide).')),
  messageThemeId: opt(str('Message theme (its one slide).')),
  themeId: opt(str('Theme: its layers go on every slide that wears it.'))
}

/** For actions that take a slide but not a theme. */
export const SLIDE_FIELDS = {
  itemId: TARGET_FIELDS.itemId,
  slide: TARGET_FIELDS.slide,
  propId: TARGET_FIELDS.propId,
  messageThemeId: TARGET_FIELDS.messageThemeId
}

export const nullableTheme = nullable(str('Theme id; null for none.'))

export const resolveTarget = async (args: Record<string, unknown>, env: ActionEnv): Promise<SlideTarget> => {
  const named = ['itemId', 'propId', 'messageThemeId', 'themeId'].filter((k) => typeof args[k] === 'string' && (args[k] as string).trim())
  if (named.length !== 1) {
    throw new ActionError('Name exactly one of itemId (with slide), propId, messageThemeId or themeId.')
  }
  if (args.itemId) {
    const item = await R.item(env, args.itemId)
    if (args.slide === undefined) throw new ActionError(`Say which slide of ${q(item.name)}: slide is its 0-based index.`)
    const index = R.slideIndex(item, args.slide)
    return {
      label: `${q(item.name)} slide ${index + 1}`,
      shown: tr('{item} slide {number}', { item: q(item.name), number: index + 1 }),
      slide: clone(item.slides[index]),
      async save(next) {
        const fresh = await R.item(env, item.id)
        const slides = fresh.slides.slice()
        slides[index] = next
        await saveItem(env, { ...fresh, slides }, fresh)
      },
      link: editItem(item.id, index)
    }
  }
  if (args.propId) {
    const prop = await R.prop(env, args.propId)
    return {
      label: `the prop ${q(prop.name)}`,
      shown: tr('the prop {name}', { name: q(prop.name) }),
      slide: clone(prop.slide),
      async save(next) {
        remember(env, 'prop', prop.id, prop)
        await env.ctx.invoke('props:save', { ...prop, slide: next, updatedAt: Date.now() })
      },
      link: link(tr('Open in editor'), { kind: 'prop', id: prop.id })
    }
  }
  if (args.messageThemeId) {
    const theme = await R.messageTheme(env, args.messageThemeId)
    return {
      label: `the message theme ${q(theme.name)}`,
      shown: tr('the message theme {name}', { name: q(theme.name) }),
      slide: clone(theme.slide),
      async save(next) {
        remember(env, 'messageTheme', theme.id, theme)
        // The words box must still be there; the first text box takes over when it is not.
        const textLayerId = next.layers.some((l) => l.id === theme.textLayerId) ? theme.textLayerId : null
        await env.ctx.invoke('messages:saveTheme', { ...theme, slide: next, textLayerId, updatedAt: Date.now() })
      },
      link: link(tr('Open in editor'), { kind: 'messageTheme', id: theme.id })
    }
  }
  const theme = await R.theme(env, args.themeId)
  return {
    label: `the theme ${q(theme.name)}`,
    shown: tr('the theme {name}', { name: q(theme.name) }),
    // A theme has no slide: its own layers stand in for one.
    slide: withSize<Slide>({ id: `${theme.id}-layers`, kind: 'text', background: clone(theme.background), layers: clone(theme.layers), transition: { kind: 'fade', duration: 220 } }, sizeOf(theme)),
    async save(next) {
      remember(env, 'theme', theme.id, theme)
      await env.ctx.invoke('library:saveTheme', { ...theme, layers: next.layers as Layer[], updatedAt: Date.now() })
    },
    link: link(tr('Open in editor'), { kind: 'theme', id: theme.id })
  }
}

/** A layer of the target's slide by id, else by a name only one layer has. */
export const layerOf = (target: SlideTarget, ref: unknown): Layer => {
  const key = typeof ref === 'string' ? ref.trim() : ''
  const byId = target.slide.layers.find((l) => l.id === key)
  if (byId) return byId
  const named = target.slide.layers.filter((l) => l.name.trim().toLowerCase() === key.toLowerCase())
  if (named.length === 1) return named[0]
  const listed = target.slide.layers.map((l) => `${l.name} (${l.id}, ${l.kind})`).join('; ')
  throw new ActionError(`${target.label} has no layer "${key}". Its layers: ${listed || 'none'}.`)
}
