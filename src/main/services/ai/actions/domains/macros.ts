/**
 * Macros (a set of actions run together at one click, as on a slide) and the
 * collections the Macros tab sorts them into.
 */
import { tr, trn } from '../../../../../shared/i18n'
import { MACRO_COLORS, MACRO_ICONS, copyOfMacro, isMacroIcon, macroColor, newMacro, nextMacroName, withMacroAdded, withMacroAt, withMacroMoved } from '@shared/macros'
import { actionKey, describeSlideAction, type ActionNames } from '@shared/slide-actions'
import { copyName } from '@shared/copy-name'
import { makeId } from '@shared/defaults'
import type { Macro, MacroCollection, SlideAction } from '@shared/types'
import { SLIDE_ACTION_SHAPES, actionNamesFor, buildSlideAction } from '../build'
import { andList, q, remember } from '../helpers'
import * as R from '../resolve'
import { anyObject, bool, id, int, list, object, oneOf, opt, str } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

/** A colour by its menu name ("Red") or as #rrggbb. */
const colorFrom = (v: unknown): string => {
  const named = MACRO_COLORS.find((c) => c.name.toLowerCase() === String(v).trim().toLowerCase())
  const hex = named?.hex ?? macroColor(v)
  if (!hex) throw new ActionError(`color must be one of ${MACRO_COLORS.map((c) => c.name).join(', ')}, or #rrggbb.`)
  return hex
}

const iconFrom = (v: unknown): string => {
  if (!isMacroIcon(v)) throw new ActionError(`icon must be one of ${MACRO_ICONS.join(', ')}.`)
  return v
}

/** The actions from their descriptions; a macro never runs itself. */
const actionsFrom = (specs: unknown[], env: ActionEnv, self: Macro['id'] | null, path = 'actions'): SlideAction[] =>
  specs.map((spec, i) => {
    const action = buildSlideAction(spec, env, `${path}[${i}]`)
    if (action.kind === 'macro' && action.macroId === self) throw new ActionError(`${path}[${i}]: a macro cannot run itself.`)
    return action
  })

const saveMacro = async (env: ActionEnv, next: Macro, before: Macro | null, collectionId?: string): Promise<Macro> => {
  remember(env, 'macro', next.id, before)
  return env.ctx.invoke('macros:save', { ...next, updatedAt: Date.now() }, collectionId)
}

/** Saves every collection, remembering them for undo first. */
const saveCollections = async (env: ActionEnv, next: MacroCollection[]): Promise<MacroCollection[]> => {
  remember(env, 'macroCollections', 'macroCollections', await R.macroCollections(env))
  return env.ctx.invoke('macros:saveCollections', next)
}

const summaryOf = (m: Macro, names: ActionNames) => ({
  macroId: m.id,
  name: m.name,
  actions: m.actions.map((x) => describeSlideAction(x, names)),
  ...(m.startup ? { startup: true } : {})
})

export const macroActions: ActionSpec[] = [
  {
    name: 'create_macro',
    domain: 'macros',
    summary: 'Make a macro: actions run together at one click on its tile (clear, a look, a prop, media, the timer, the switcher, recording…).',
    risk: 'change',
    runs: 'main',
    ipc: ['macros:save'],
    notes: `actions: slide actions. Kinds: ${SLIDE_ACTION_SHAPES} color: ${MACRO_COLORS.map((c) => c.name).join(', ')} or #rrggbb. icon: ${MACRO_ICONS.join(', ')}. startup: runs as the app starts.`,
    args: object({
      name: opt(str('Its name (default "Macro", "Macro 2"…).')),
      actions: opt(list(anyObject('A slide action.'), 'What it does, in order.')),
      color: opt(str('Tile colour.')),
      icon: opt(str('Tile icon.')),
      startup: opt(bool('Run it as the app starts.')),
      collectionId: opt(id('Macro collection to put it in (default: the first)'))
    }),
    async run(a, env) {
      const all = await R.macros(env)
      const collection = a.collectionId ? await R.macroCollection(env, a.collectionId) : null
      const name = typeof a.name === 'string' && a.name.trim() ? a.name.trim() : nextMacroName(all)
      const macro = newMacro(name)
      if (Array.isArray(a.actions)) macro.actions = actionsFrom(a.actions, env, macro.id)
      if (a.color !== undefined) macro.color = colorFrom(a.color)
      if (a.icon !== undefined) macro.icon = iconFrom(a.icon)
      if (typeof a.startup === 'boolean') macro.startup = a.startup
      const saved = await saveMacro(env, macro, null, collection?.id)
      return { summary: tr('Made the macro {name}', { name: q(saved.name) }), data: summaryOf(saved, await actionNamesFor(env)) }
    }
  },
  {
    name: 'update_macro',
    domain: 'macros',
    summary: 'Rename a macro, change its colour, icon or startup, replace its actions or add to them.',
    risk: 'change',
    runs: 'main',
    ipc: ['macros:save'],
    notes: 'actions replaces the list ([] empties it); add puts actions at the end (or before position at, 1 = first). Kinds as create_macro.',
    args: object({
      macroId: id('Macro'),
      name: opt(str('New name.')),
      color: opt(str('Tile colour.')),
      icon: opt(str('Tile icon.')),
      startup: opt(bool('Run it as the app starts.')),
      actions: opt(list(anyObject('A slide action.'), 'Its new actions, in order.')),
      add: opt(list(anyObject('A slide action.'), 'Actions to add.')),
      at: opt(int('Where add goes: 1 = first (default: the end).')),
      remove: opt(list(int('A position, 1 = first.'), 'Actions to take out, by position.'))
    }),
    // A replaced list, or positions taken out: the actions that go.
    async loses(a, env) {
      const macro = await R.macro(env, a.macroId)
      const gone = goneFrom(macro, a, env)
      const names = await actionNamesFor(env)
      return gone.length ? [tr('Take {actions} out of {name}', { actions: andList(gone.map((x) => describeSlideAction(x, names))), name: q(macro.name) })] : []
    },
    async run(a, env) {
      const before = await R.macro(env, a.macroId)
      const next: Macro = { ...before, actions: [...before.actions] }
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      if (a.color !== undefined) next.color = colorFrom(a.color)
      if (a.icon !== undefined) next.icon = iconFrom(a.icon)
      if (typeof a.startup === 'boolean') next.startup = a.startup
      if (Array.isArray(a.actions)) next.actions = actionsFrom(a.actions, env, before.id)
      if (Array.isArray(a.remove)) {
        const out = new Set(positions(a.remove, before.actions.length))
        next.actions = next.actions.filter((_, i) => !out.has(i))
      }
      if (Array.isArray(a.add)) {
        const added = actionsFrom(a.add, env, before.id, 'add')
        const at = typeof a.at === 'number' ? Math.max(0, Math.min(next.actions.length, Math.round(a.at) - 1)) : next.actions.length
        next.actions.splice(at, 0, ...added)
      }
      const saved = await saveMacro(env, next, before)
      return { summary: tr('Updated the macro {name}', { name: q(saved.name) }), data: summaryOf(saved, await actionNamesFor(env)) }
    }
  },
  {
    name: 'duplicate_macro',
    domain: 'macros',
    summary: 'Copy a macro, into the collections it is in.',
    risk: 'change',
    runs: 'main',
    ipc: ['macros:save', 'macros:saveCollections'],
    args: object({ macroId: id('Macro'), name: opt(str('Name of the copy.')) }),
    async run(a, env) {
      const source = await R.macro(env, a.macroId)
      const name = typeof a.name === 'string' && a.name.trim() ? a.name.trim() : copyName(source.name, (await R.macros(env)).map((m) => m.name))
      const copy = copyOfMacro(source, name)
      const collections = await R.macroCollections(env)
      const holding = collections.filter((c) => c.macroIds.includes(source.id))
      const saved = await saveMacro(env, copy, null, holding[0]?.id)
      // In each collection the original is in, just after it, as Duplicate puts it.
      if (holding.length) {
        let next = (await R.macroCollections(env)).map((c) => ({ ...c, macroIds: c.macroIds.filter((id) => id !== saved.id) }))
        for (const c of holding) next = withMacroAt(next, c.id, saved.id, c.macroIds.indexOf(source.id) + 1)
        await env.ctx.invoke('macros:saveCollections', next)
      }
      return { summary: tr('Copied {name} as {name2}', { name: q(source.name), name2: q(saved.name) }), data: summaryOf(saved, await actionNamesFor(env)) }
    }
  },
  {
    name: 'delete_macro',
    domain: 'macros',
    summary: 'Delete a macro, out of every collection. Slides and macros that run it skip it.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['macros:delete'],
    args: object({ macroId: id('Macro') }),
    async describeCall(a, env) {
      return tr('Delete the macro {name}', { name: q((await R.macro(env, a.macroId)).name) })
    },
    async run(a, env) {
      const macro = await R.macro(env, a.macroId)
      // Undo puts the macro back first, then where it was in each collection.
      remember(env, 'macroCollections', 'macroCollections', await R.macroCollections(env))
      remember(env, 'macro', macro.id, macro, true)
      await env.ctx.invoke('macros:delete', macro.id)
      return { summary: tr('Deleted the macro {name}', { name: q(macro.name) }) }
    }
  },
  {
    name: 'run_macro',
    domain: 'macros',
    summary: 'Run a macro now, as a click on its tile does.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:triggerMacro'],
    args: object({ macroId: id('Macro') }),
    async run(a, env) {
      const macro = await R.macro(env, a.macroId)
      const ran = await env.ctx.invoke('program:triggerMacro', macro.id)
      return { summary: trn(ran, 'Ran {name} ({n} action)', 'Ran {name} ({n} actions)', { name: q(macro.name) }), data: { macroId: macro.id, actions: ran } }
    }
  },
  {
    name: 'macro_collection',
    domain: 'macros',
    summary: 'Make, rename or delete a macro collection. Deleting one keeps its macros in the others.',
    risk: 'change',
    riskFor: (a) => (a.op === 'delete' ? 'destructive' : 'change'),
    runs: 'main',
    ipc: ['macros:saveCollections'],
    notes: 'There is always one collection; a macro left in none goes into the first.',
    args: object({
      op: oneOf(['create', 'rename', 'delete'], 'What to do.'),
      collectionId: opt(id('Macro collection (rename, delete)')),
      name: opt(str('Its name (create, rename).'))
    }),
    async describeCall(a, env) {
      if (a.op !== 'delete') return a.op === 'create' ? tr('Make a macro collection') : tr('Rename a macro collection')
      return tr('Delete the macro collection {name}', { name: q((await R.macroCollection(env, a.collectionId)).name) })
    },
    async run(a, env) {
      const collections = await R.macroCollections(env)
      const name = typeof a.name === 'string' ? a.name.trim() : ''
      if (a.op === 'create') {
        if (!name) throw new ActionError('name is required to make a collection.')
        const made: MacroCollection = { id: makeId(), name, macroIds: [] }
        await saveCollections(env, [...collections, made])
        return { summary: tr('Made the macro collection {name}', { name: q(name) }), data: { collectionId: made.id } }
      }
      if (!a.collectionId) throw new ActionError('collectionId is required to rename or delete a collection.')
      const target = await R.macroCollection(env, a.collectionId)
      if (a.op === 'rename') {
        if (!name) throw new ActionError('name is required to rename a collection.')
        await saveCollections(env, collections.map((c) => (c.id === target.id ? { ...c, name } : c)))
        return { summary: tr('Renamed {name} to {name2}', { name: q(target.name), name2: q(name) }), data: { collectionId: target.id } }
      }
      if (collections.length < 2) throw new ActionError('There is always one collection: make another before deleting this one.')
      await saveCollections(env, collections.filter((c) => c.id !== target.id))
      return { summary: tr('Deleted the macro collection {name}', { name: q(target.name) }) }
    }
  },
  {
    name: 'place_macro',
    domain: 'macros',
    summary: 'Add a macro to a collection, move it to one, take it out of one, or put it at a place in one.',
    risk: 'change',
    runs: 'main',
    ipc: ['macros:saveCollections'],
    notes: 'add keeps it where it is too; move takes it out of fromCollectionId (default: every other collection). remove needs it to stay in another. at: 1 = first.',
    args: object({
      macroId: id('Macro'),
      collectionId: id('Macro collection'),
      mode: opt(oneOf(['add', 'move', 'remove'], 'add (default), move or remove.')),
      fromCollectionId: opt(id('Macro collection it moves out of (move)')),
      at: opt(int('Its place in the collection, 1 = first.'))
    }),
    async run(a, env) {
      const macro = await R.macro(env, a.macroId)
      const target = await R.macroCollection(env, a.collectionId)
      const collections = await R.macroCollections(env)
      let next: MacroCollection[]
      if (a.mode === 'remove') {
        if (!collections.some((c) => c.id !== target.id && c.macroIds.includes(macro.id))) {
          throw new ActionError(`${q(macro.name)} is in no other collection: move it instead, or delete it.`)
        }
        next = collections.map((c) => (c.id === target.id ? { ...c, macroIds: c.macroIds.filter((id) => id !== macro.id) } : c))
      } else if (a.mode === 'move') {
        const from = a.fromCollectionId ? [await R.macroCollection(env, a.fromCollectionId)] : collections.filter((c) => c.id !== target.id)
        next = collections
        for (const c of from) next = withMacroMoved(next, c.id, target.id, macro.id)
      } else next = withMacroAdded(collections, target.id, macro.id)
      if (typeof a.at === 'number' && a.mode !== 'remove') next = withMacroAt(next, target.id, macro.id, Math.round(a.at) - 1)
      await saveCollections(env, next)
      const done = 
        a.mode === 'remove'
          ? tr('Took {name} out of {collection}', { name: q(macro.name), collection: q(target.name) })
          : a.mode === 'move'
            ? tr('Moved {name} to {collection}', { name: q(macro.name), collection: q(target.name) })
            : tr('Added {name} to {collection}', { name: q(macro.name), collection: q(target.name) })
      return { summary: done, data: { macroId: macro.id, collectionId: target.id } }
    }
  }
]

/** 0-based indexes from 1-based positions, each checked. */
function positions(list: unknown[], count: number): number[] {
  return list.map((p, i) => {
    const n = typeof p === 'number' ? Math.round(p) : NaN
    if (!(n >= 1 && n <= count)) throw new ActionError(`remove[${i}]: there is no action ${String(p)} (it has ${count}).`)
    return n - 1
  })
}

/** What an update_macro call takes out of a macro: positions removed, or actions a new list lacks. */
function goneFrom(macro: Macro, a: Record<string, unknown>, env: ActionEnv): SlideAction[] {
  const removed = Array.isArray(a.remove) ? new Set(positions(a.remove, macro.actions.length)) : new Set<number>()
  const kept = Array.isArray(a.actions) ? new Set(actionsFrom(a.actions, env, macro.id).map(actionKey)) : null
  return macro.actions.filter((x, i) => removed.has(i) || (kept !== null && !kept.has(actionKey(x))))
}
