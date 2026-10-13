/**
 * Slide actions: what else happens when a slide goes live.
 *
 * ProPresenter's slide actions, for the things this app has: clear a layer,
 * put a picture or video on the media layer, show or hide a prop or a message,
 * drive the timer, change what the stage screens show, and switch every
 * audience screen to a look.
 *
 * One reading of them for every side. A slide's actions arrive from files on
 * disk, from the operator's window, from the LAN API and from another desk, so
 * the main process reads them through `coerceSlideActions` before it keeps or
 * runs any; the renderer names them with `describeSlideAction`.
 */
import type { Id, Slide, SlideAction } from './types'
import { makeId } from './defaults'

/** More than any slide needs; a list longer than this is not one an operator built. */
export const MAX_SLIDE_ACTIONS = 24

/** The longest stage message kept, as the program service keeps it. */
const STAGE_TEXT_MAX = 500

const CLEAR_TARGETS = ['all', 'slide', 'media', 'props', 'messages', 'videoInput', 'audio'] as const
const TIMER_OPS = ['start', 'pause', 'reset', 'next'] as const

type ClearTarget = Extract<SlideAction, { kind: 'clear' }>['target']
type TimerOp = Extract<SlideAction, { kind: 'timer' }>['op']

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** An id: a string with something in it, and not a paragraph. */
const ref = (v: unknown): Id | null => (typeof v === 'string' && v.trim() && v.length <= 200 ? v : null)

/**
 * One action, or null when it is not one.
 *
 * Nothing is guessed: an action whose kind, target or switch cannot be read is
 * dropped rather than repaired, because the repaired one would do something on
 * a Sunday that nobody asked for.
 */
export const coerceSlideAction = (raw: unknown): SlideAction | null => {
  if (!isRecord(raw)) return null
  const id = ref(raw.id) ?? makeId()
  switch (raw.kind) {
    case 'clear':
      return (CLEAR_TARGETS as readonly unknown[]).includes(raw.target)
        ? { id, kind: 'clear', target: raw.target as ClearTarget }
        : null
    case 'media': {
      const assetId = ref(raw.assetId)
      return assetId ? { id, kind: 'media', assetId } : null
    }
    case 'prop': {
      const propId = ref(raw.propId)
      return propId && typeof raw.show === 'boolean' ? { id, kind: 'prop', propId, show: raw.show } : null
    }
    case 'message': {
      const messageId = ref(raw.messageId)
      return messageId && typeof raw.show === 'boolean' ? { id, kind: 'message', messageId, show: raw.show } : null
    }
    case 'timer': {
      if (!(TIMER_OPS as readonly unknown[]).includes(raw.op)) return null
      const op = raw.op as TimerOp
      // Only Start names a session; on the others a session would mean nothing.
      const sessionId = op === 'start' ? ref(raw.sessionId) : null
      if (raw.sessionId !== undefined && raw.sessionId !== null && op === 'start' && !sessionId) return null
      return sessionId ? { id, kind: 'timer', op, sessionId } : { id, kind: 'timer', op }
    }
    case 'stage-layout': {
      const layoutId = ref(raw.layoutId)
      if (!layoutId) return null
      if (raw.outputId !== undefined && raw.outputId !== null && !ref(raw.outputId)) return null
      return { id, kind: 'stage-layout', outputId: ref(raw.outputId), layoutId }
    }
    case 'stage-message': {
      if (raw.text !== null && typeof raw.text !== 'string') return null
      const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, STAGE_TEXT_MAX) : ''
      // Words show the message; none take it down.
      return { id, kind: 'stage-message', text: text || null }
    }
    case 'look': {
      const lookId = ref(raw.lookId)
      return lookId ? { id, kind: 'look', lookId } : null
    }
    default:
      return null
  }
}

/**
 * A slide's actions, with every one that cannot be read left out.
 *
 * Ids are made unique within the slide, since removing one is done by id.
 */
export const coerceSlideActions = (raw: unknown): SlideAction[] => {
  if (!Array.isArray(raw)) return []
  const out: SlideAction[] = []
  const seen = new Set<Id>()
  for (const entry of raw) {
    if (out.length >= MAX_SLIDE_ACTIONS) break
    const action = coerceSlideAction(entry)
    if (!action) continue
    if (seen.has(action.id)) action.id = makeId()
    seen.add(action.id)
    out.push(action)
  }
  return out
}

/**
 * Whether an action runs before its slide goes up.
 *
 * A Clear all or Clear slide run after the slide would take that slide down
 * again, so those two run first and the slide stays. Everything else runs
 * after it, in the order the slide lists them.
 */
export const runsBefore = (action: SlideAction): boolean =>
  action.kind === 'clear' && (action.target === 'all' || action.target === 'slide')

/** What an action does, without its id: two actions with the same key do the same thing. */
export const actionKey = (action: SlideAction): string => {
  const { id: _id, ...rest } = action
  return JSON.stringify(rest, Object.keys(rest).sort())
}

/** The slide with these actions; none leaves the field off, as a slide that never had any. */
export const withActions = (slide: Slide, actions: SlideAction[]): Slide => {
  const next: Slide = { ...slide }
  if (actions.length > 0) next.actions = actions
  else delete next.actions
  return next
}

/** An action before it has an id: what a menu entry makes. */
export type ActionDraft = SlideAction extends infer A ? (A extends SlideAction ? Omit<A, 'id'> : never) : never

/** A new action with an id of its own. */
export const newAction = (draft: ActionDraft): SlideAction => ({ ...draft, id: makeId() }) as SlideAction

/** Names for what actions point at, from wherever the caller keeps them. */
export interface ActionNames {
  asset?: (id: Id) => string | undefined
  prop?: (id: Id) => string | undefined
  message?: (id: Id) => string | undefined
  session?: (id: Id) => string | undefined
  stageLayout?: (id: Id) => string | undefined
  output?: (id: Id) => string | undefined
  look?: (id: Id) => string | undefined
}

const CLEAR_LABEL: Record<ClearTarget, string> = {
  all: 'Clear all',
  slide: 'Clear slide',
  media: 'Clear media',
  props: 'Clear props',
  messages: 'Clear messages',
  videoInput: 'Clear video input',
  audio: 'Clear audio'
}

const quoted = (name: string | undefined): string => (name ? `“${name}”` : '(missing)')

/** What an action does, in a few words: "Clear media", "Show prop “Welcome”". */
export const describeSlideAction = (action: SlideAction, names: ActionNames = {}): string => {
  switch (action.kind) {
    case 'clear':
      return CLEAR_LABEL[action.target]
    case 'media':
      return `Media ${quoted(names.asset?.(action.assetId))}`
    case 'prop':
      return `${action.show ? 'Show' : 'Hide'} prop ${quoted(names.prop?.(action.propId))}`
    case 'message':
      return `${action.show ? 'Show' : 'Hide'} message ${quoted(names.message?.(action.messageId))}`
    case 'timer':
      if (action.op === 'start' && action.sessionId) return `Start ${quoted(names.session?.(action.sessionId))}`
      return action.op === 'next' ? 'Next session' : `${action.op[0].toUpperCase()}${action.op.slice(1)} timer`
    case 'stage-layout': {
      const layout = `Stage layout ${quoted(names.stageLayout?.(action.layoutId))}`
      return action.outputId ? `${layout} on ${quoted(names.output?.(action.outputId))}` : layout
    }
    case 'stage-message':
      return action.text ? `Stage message “${action.text}”` : 'Hide stage message'
    case 'look':
      return `Look ${quoted(names.look?.(action.lookId))}`
  }
}

/** Every action on a slide, for a tooltip: "Clear media · Show prop “Welcome”". */
export const summariseSlideActions = (actions: readonly SlideAction[], names: ActionNames = {}): string =>
  actions.map((a) => describeSlideAction(a, names)).join(' · ')
