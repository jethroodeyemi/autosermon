/**
 * Props (what sits above the slides until it is taken down) and messages
 * (words put up over everything for a while, in a message theme): the Props
 * and Messages tabs, their editors, and showing and hiding them.
 */
import { tr, trx } from '../../../../../shared/i18n'
import { copyName } from '@shared/copy-name'
import { makeId } from '@shared/defaults'
import { resizeSlide, sameSize, sizeOf, sizeText } from '@shared/sizes'
import { messageFields, missingFields, DISMISS_MAX_SECONDS } from '@shared/messages'
import type { Message, MessageTheme, Prop, Slide } from '@shared/types'
import { coerceMessage, coerceMessageTheme, coerceProp } from '../../../formats'
import { buildBackground, buildLayer, buildSize, layerSummary, primaryText } from '../build'
import { clone, fieldChanges, gist, link, q, remember } from '../helpers'
import * as R from '../resolve'
import { anyObject, anyValue, bool, id, list, object, opt, pageSize, str, objectOrText } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

const emptySlide = (): Slide => ({ id: makeId(), kind: 'text', background: { type: 'none', value: '' }, layers: [], transition: { kind: 'fade', duration: 600 } })

/** A slide at the size a call asks for, or at its own. */
const atSize = (slide: Slide, size: unknown): Slide => (size === undefined ? slide : resizeSlide(slide, buildSize(size)))

const saveProp = async (env: ActionEnv, next: Prop, before: Prop | null): Promise<Prop> => {
  const clean = coerceProp({ ...next, updatedAt: Date.now() })
  if (!clean) throw new ActionError('That prop could not be saved.')
  remember(env, 'prop', clean.id, before)
  return env.ctx.invoke('props:save', clean)
}

const saveMessage = async (env: ActionEnv, next: Message, before: Message | null): Promise<Message> => {
  const clean = coerceMessage({ ...next, updatedAt: Date.now() })
  if (!clean) throw new ActionError('That message could not be saved.')
  remember(env, 'message', clean.id, before)
  return env.ctx.invoke('messages:save', clean)
}

const saveMessageTheme = async (env: ActionEnv, next: MessageTheme, before: MessageTheme | null): Promise<MessageTheme> => {
  const clean = coerceMessageTheme({ ...next, updatedAt: Date.now() })
  if (!clean) throw new ActionError('That message theme could not be saved.')
  remember(env, 'messageTheme', clean.id, before)
  return env.ctx.invoke('messages:saveTheme', clean)
}

/** 'manual', a number of seconds, or words for either. */
const dismissFrom = (v: unknown): Message['dismiss'] => {
  if (v === undefined || v === null || v === 'manual' || v === 0) return 'manual'
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n) || n <= 0) throw new ActionError('dismiss must be "manual" (stays up until taken down) or a number of seconds.')
  return Math.min(DISMISS_MAX_SECONDS, Math.round(n))
}

const propLink = (id: string) => link(tr('Open in editor'), { kind: 'prop', id })

export const overlayActions: ActionSpec[] = [
  /* ---- props ---- */
  {
    name: 'create_prop',
    domain: 'props',
    summary: 'Make a prop: a logo in a corner, a lower third, a ticker, a countdown — layers on a see-through slide.',
    risk: 'change',
    runs: 'main',
    ipc: ['props:save'],
    notes:
      'layers: layer descriptions (see describe). A logo is {kind:"image", assetId, position:"top-right", size:"small"}. ' +
      'A ticker is a text layer with scroll:true in a bar (a shape layer behind it). background stays "none" so the slide shows through.',
    args: object({
      name: str('Prop name.'),
      layers: list(anyObject('A layer description.'), 'Its layers, back to front.', { minItems: 1 }),
      size: pageSize('The size it is laid out for: that of the screens it is for,'),
      background: opt(objectOrText('Usually left out (no fill).')),
      from: opt(id('Prop to start from (copies its layers first)'))
    }),
    async run(a, env) {
      const from = a.from ? await R.prop(env, a.from) : null
      const slide = atSize(from ? { ...clone(from.slide), id: makeId(), layers: from.slide.layers.map((l) => ({ ...clone(l), id: makeId() })) } : emptySlide(), a.size)
      ;(a.layers as unknown[]).forEach((spec, i) => slide.layers.push(buildLayer(spec, env, undefined, `layers[${i}]`, sizeOf(slide))))
      if (a.background !== undefined) slide.background = buildBackground(a.background, env)
      const now = Date.now()
      const saved = await saveProp(env, { id: makeId(), name: String(a.name).trim() || 'New prop', slide, createdAt: now, updatedAt: now }, null)
      return {
        summary: tr('Made the prop {name}', { name: q(saved.name) }),
        data: { propId: saved.id, layers: saved.slide.layers.map(layerSummary) },
        link: propLink(saved.id)
      }
    }
  },
  {
    name: 'update_prop',
    domain: 'props',
    summary: 'Rename a prop, or change its size or background. Its layers change with add_layer / update_layer / remove_layer (propId).',
    risk: 'change',
    runs: 'main',
    ipc: ['props:save'],
    notes: 'A prop that is up on the screens shows the saved version at once.',
    args: object({ propId: id('Prop'), name: opt(str('New name.')), size: pageSize('The size it is laid out for: that of the screens it is for,'), background: opt(objectOrText('A colour, gradient, "none", or {assetId}.')) }),
    async run(a, env) {
      const before = await R.prop(env, a.propId)
      const next = clone(before)
      next.slide = atSize(next.slide, a.size)
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      if (a.background !== undefined) next.slide.background = buildBackground(a.background, env)
      const saved = await saveProp(env, next, before)
      return { summary: tr('Updated the prop {name}', { name: q(saved.name) }), data: { propId: saved.id }, link: propLink(saved.id) }
    }
  },
  {
    name: 'duplicate_prop',
    domain: 'props',
    summary: 'Copy a prop.',
    risk: 'change',
    runs: 'main',
    ipc: ['props:save'],
    args: object({ propId: id('Prop'), name: opt(str('Name of the copy.')) }),
    async run(a, env) {
      const source = await R.prop(env, a.propId)
      const now = Date.now()
      const copy: Prop = {
        id: makeId(),
        name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : copyName(source.name, (await R.props(env)).map((p) => p.name)),
        slide: { ...clone(source.slide), id: makeId(), layers: source.slide.layers.map((l) => ({ ...clone(l), id: makeId() })) },
        createdAt: now,
        updatedAt: now
      }
      const saved = await saveProp(env, copy, null)
      return { summary: tr('Copied {name} as {name2}', { name: q(source.name), name2: q(saved.name) }), data: { propId: saved.id }, link: propLink(saved.id) }
    }
  },
  {
    name: 'delete_prop',
    domain: 'props',
    summary: 'Delete a prop (taken off the screens first).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['props:delete'],
    args: object({ propId: id('Prop') }),
    async describeCall(a, env) {
      return tr('Delete the prop {name}', { name: q((await R.prop(env, a.propId)).name) })
    },
    async run(a, env) {
      const prop = await R.prop(env, a.propId)
      remember(env, 'prop', prop.id, prop)
      await env.ctx.invoke('props:delete', prop.id)
      return { summary: tr('Deleted the prop {name}', { name: q(prop.name) }) }
    }
  },
  {
    name: 'show_prop',
    domain: 'props',
    summary: 'Put a prop up on the screens (it stays until hidden or cleared).',
    risk: 'live',
    runs: 'main',
    ipc: ['program:showProp'],
    args: object({ propId: id('Prop') }),
    async run(a, env) {
      const prop = await R.prop(env, a.propId)
      await env.ctx.invoke('program:showProp', prop.id)
      return { summary: tr('Put {name} up', { name: q(prop.name) }) }
    }
  },
  {
    name: 'hide_prop',
    domain: 'props',
    summary: 'Take a prop off the screens.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:hideProp'],
    args: object({ propId: id('Prop') }),
    async run(a, env) {
      const prop = await R.prop(env, a.propId)
      await env.ctx.invoke('program:hideProp', prop.id)
      return { summary: tr('Took {name} down', { name: q(prop.name) }) }
    }
  },
  {
    name: 'toggle_prop',
    domain: 'props',
    summary: 'Show a prop, or hide it if it is up.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:toggleProp'],
    args: object({ propId: id('Prop') }),
    async run(a, env) {
      const prop = await R.prop(env, a.propId)
      const up = await env.ctx.invoke('program:toggleProp', prop.id)
      return { summary: up ? tr('Put {name} up', { name: q(prop.name) }) : tr('Took {name} down', { name: q(prop.name) }), data: { up } }
    }
  },

  /* ---- messages ---- */
  {
    name: 'create_message',
    domain: 'messages',
    summary: 'Make a message: words put over everything, in a message theme, with fill-ins typed each time ({Child}) and live {Timer} / {Timer: a timer’s name} / {Clock}.',
    risk: 'change',
    runs: 'main',
    ipc: ['messages:save'],
    notes: 'A fill-in is a name in braces: "Parent of {Child}, please come to the nursery". dismiss: "manual" or seconds. phonePage lists it on the /messages phone page.',
    args: object({
      name: str('Message name.'),
      text: str('The words, with any {Fill-ins}.', { maxLength: 2000 }),
      themeId: opt(id('Message theme (default: the first)')),
      dismiss: opt(anyValue('"manual", or seconds until it takes itself down.')),
      phonePage: opt(bool('Offer it on the /messages phone page.'))
    }),
    async run(a, env) {
      const theme = a.themeId ? await R.messageTheme(env, a.themeId) : null
      const now = Date.now()
      const saved = await saveMessage(
        env,
        {
          id: makeId(),
          name: String(a.name).trim() || 'New message',
          text: String(a.text),
          themeId: theme?.id ?? null,
          dismiss: dismissFrom(a.dismiss),
          values: {},
          ...(a.phonePage === true ? { phonePage: true } : {}),
          createdAt: now,
          updatedAt: now
        },
        null
      )
      return {
        summary: tr('Made the message {name}', { name: q(saved.name) }),
        data: { messageId: saved.id, fields: messageFields(saved.text), themeId: saved.themeId },
        link: link(trx('verb', 'Open'), { kind: 'screen', screen: 'service' })
      }
    }
  },
  {
    name: 'update_message',
    domain: 'messages',
    summary: 'Change a message’s name, words, theme, dismissal or phone-page listing.',
    risk: 'change',
    runs: 'main',
    ipc: ['messages:save'],
    args: object({
      messageId: id('Message'),
      name: opt(str('New name.')),
      text: opt(str('New words.', { maxLength: 2000 })),
      themeId: opt(id('Message theme')),
      dismiss: opt(anyValue('"manual" or seconds.')),
      phonePage: opt(bool('On the phone page.'))
    }),
    async loses(a, env) {
      if (typeof a.text !== 'string') return []
      const before = await R.message(env, a.messageId)
      return before.text.trim() && before.text.trim() !== a.text.trim() ? [tr('Replace the words of the message {name}: “{before}” → “{after}”', { name: q(before.name), before: gist(before.text), after: gist(a.text) })] : []
    },
    async run(a, env) {
      const before = await R.message(env, a.messageId)
      const next = clone(before)
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      if (typeof a.text === 'string') next.text = a.text
      if (a.themeId) next.themeId = (await R.messageTheme(env, a.themeId)).id
      if (a.dismiss !== undefined) next.dismiss = dismissFrom(a.dismiss)
      if (typeof a.phonePage === 'boolean') {
        if (a.phonePage) next.phonePage = true
        else delete next.phonePage
      }
      const saved = await saveMessage(env, next, before)
      return { summary: tr('Updated the message {name}', { name: q(saved.name) }), data: { messageId: saved.id, fields: messageFields(saved.text) } }
    }
  },
  {
    name: 'delete_message',
    domain: 'messages',
    summary: 'Delete a message (taken off the screens first).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['messages:delete'],
    args: object({ messageId: id('Message') }),
    async describeCall(a, env) {
      return tr('Delete the message {name}', { name: q((await R.message(env, a.messageId)).name) })
    },
    async run(a, env) {
      const message = await R.message(env, a.messageId)
      remember(env, 'message', message.id, message)
      await env.ctx.invoke('messages:delete', message.id)
      return { summary: tr('Deleted the message {name}', { name: q(message.name) }) }
    }
  },
  {
    name: 'show_message',
    domain: 'messages',
    summary: 'Put a message up, with a value for each of its fill-ins.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:showMessage'],
    args: object({ messageId: id('Message'), values: opt(anyObject('{FillIn: value} for each fill-in, e.g. {"Child": "Sam"}.')) }),
    async run(a, env) {
      const message = await R.message(env, a.messageId)
      const values: Record<string, string> = {}
      for (const [k, v] of Object.entries((a.values as Record<string, unknown> | undefined) ?? {})) values[k] = String(v)
      const merged = { ...message.values, ...values }
      const missing = missingFields(message.text, merged)
      if (missing.length) throw new ActionError(`${q(message.name)} needs a value for ${missing.map((m) => `{${m}}`).join(', ')}. Ask the operator.`)
      await env.ctx.invoke('program:showMessage', message.id, merged)
      return { summary: tr('Put the message {name} up', { name: q(message.name) }) }
    }
  },
  {
    name: 'hide_message',
    domain: 'messages',
    summary: 'Take a message down.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:hideMessage'],
    args: object({ messageId: id('Message') }),
    async run(a, env) {
      const message = await R.message(env, a.messageId)
      await env.ctx.invoke('program:hideMessage', message.id)
      return { summary: tr('Took the message {name} down', { name: q(message.name) }) }
    }
  },
  {
    name: 'toggle_message',
    domain: 'messages',
    summary: 'Show a message, or take it down if it is up.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:toggleMessage'],
    args: object({ messageId: id('Message'), values: opt(anyObject('{FillIn: value}.')) }),
    async run(a, env) {
      const message = await R.message(env, a.messageId)
      const values: Record<string, string> = { ...message.values }
      for (const [k, v] of Object.entries((a.values as Record<string, unknown> | undefined) ?? {})) values[k] = String(v)
      const up = await env.ctx.invoke('program:toggleMessage', message.id, values)
      return { summary: up ? tr('Put the message {name} up', { name: q(message.name) }) : tr('Took the message {name} down', { name: q(message.name) }), data: { up } }
    }
  },
  {
    name: 'create_message_theme',
    domain: 'messages',
    summary: 'Make a message theme: the look a message’s words go into (a ticker, a banner, a corner notice).',
    risk: 'change',
    runs: 'main',
    ipc: ['messages:saveTheme'],
    notes: 'from copies an existing theme first (the simplest start). layers: layer descriptions; textLayerId names the text box the words go in (default: the first text layer).',
    args: object({
      name: str('Theme name.'),
      from: opt(id('Message theme to copy')),
      size: pageSize('The size it is laid out for: that of the screens it is for,'),
      layers: opt(list(anyObject('A layer description.'), 'Its layers.')),
      textLayerId: opt(str('The text layer the words go in.'))
    }),
    async run(a, env) {
      const from = a.from ? await R.messageTheme(env, a.from) : null
      const idMap = new Map<string, string>()
      const start = from
        ? { ...clone(from.slide), id: makeId(), layers: from.slide.layers.map((l) => { const fresh = makeId(); idMap.set(l.id, fresh); return { ...clone(l), id: fresh } }) }
        : emptySlide()
      const slide = atSize(start, a.size)
      ;((a.layers as unknown[] | undefined) ?? []).forEach((spec, i) => slide.layers.push(buildLayer(spec, env, undefined, `layers[${i}]`, sizeOf(slide))))
      if (!slide.layers.some((l) => l.kind === 'text')) throw new ActionError('A message theme needs a text layer for the words.')
      let textLayerId: string | null = from?.textLayerId ? idMap.get(from.textLayerId) ?? null : null
      if (typeof a.textLayerId === 'string') {
        if (!slide.layers.some((l) => l.id === a.textLayerId && l.kind === 'text')) throw new ActionError(`textLayerId ${a.textLayerId} is not a text layer of this theme.`)
        textLayerId = a.textLayerId
      }
      const now = Date.now()
      const saved = await saveMessageTheme(env, { id: makeId(), name: String(a.name).trim() || 'New message theme', slide, textLayerId: textLayerId ?? primaryText(slide)?.id ?? null, createdAt: now, updatedAt: now }, null)
      return { summary: tr('Made the message theme {name}', { name: q(saved.name) }), data: { messageThemeId: saved.id, textLayerId: saved.textLayerId }, link: link(tr('Open in editor'), { kind: 'messageTheme', id: saved.id }) }
    }
  },
  {
    name: 'update_message_theme',
    domain: 'messages',
    summary: 'Rename a message theme, change its size, its background, or which text box takes the words. Layers change with the layer actions (messageThemeId).',
    risk: 'change',
    runs: 'main',
    ipc: ['messages:saveTheme'],
    args: object({ messageThemeId: id('Message theme'), name: opt(str('New name.')), size: pageSize('The size it is laid out for: that of the screens it is for,'), background: opt(objectOrText('A colour, gradient, "none".')), textLayerId: opt(str('Text layer the words go in.')) }),
    // Every message in it shows the change.
    async loses(a, env) {
      const before = await R.messageTheme(env, a.messageThemeId)
      const after = {
        background: a.background !== undefined ? buildBackground(a.background, env) : before.slide.background,
        textLayerId: typeof a.textLayerId === 'string' ? a.textLayerId : before.textLayerId
      }
      const size = a.size === undefined ? sizeOf(before.slide) : buildSize(a.size)
      const changes = [
        ...(sameSize(size, sizeOf(before.slide)) ? [] : [tr('size {before} → {after}', { before: sizeText(sizeOf(before.slide)), after: sizeText(size) })]),
        ...fieldChanges({ background: before.slide.background, textLayerId: before.textLayerId }, after)
      ]
      return changes.length ? [tr('Restyle the message theme {name}, which every message in it shows: {changes}', { name: q(before.name), changes: changes.join(', ') })] : []
    },
    async run(a, env) {
      const before = await R.messageTheme(env, a.messageThemeId)
      const next = clone(before)
      next.slide = atSize(next.slide, a.size)
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      if (a.background !== undefined) next.slide.background = buildBackground(a.background, env)
      if (typeof a.textLayerId === 'string') {
        if (!next.slide.layers.some((l) => l.id === a.textLayerId && l.kind === 'text')) throw new ActionError(`${a.textLayerId} is not a text layer of ${q(before.name)}.`)
        next.textLayerId = a.textLayerId
      }
      const saved = await saveMessageTheme(env, next, before)
      return { summary: tr('Updated the message theme {name}', { name: q(saved.name) }), link: link(tr('Open in editor'), { kind: 'messageTheme', id: saved.id }) }
    }
  },
  {
    name: 'delete_message_theme',
    domain: 'messages',
    summary: 'Delete a message theme; its messages show in the first theme left.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['messages:deleteTheme'],
    args: object({ messageThemeId: id('Message theme') }),
    async describeCall(a, env) {
      return tr('Delete the message theme {name}', { name: q((await R.messageTheme(env, a.messageThemeId)).name) })
    },
    async run(a, env) {
      const theme = await R.messageTheme(env, a.messageThemeId)
      remember(env, 'messageTheme', theme.id, theme)
      await env.ctx.invoke('messages:deleteTheme', theme.id)
      return { summary: tr('Deleted the message theme {name}', { name: q(theme.name) }) }
    }
  }
]
