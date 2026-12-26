/**
 * Slide actions: what else happens when a slide goes live, and what a macro
 * does.
 *
 * ProPresenter's slide actions, for the things this app has: clear a layer,
 * put a picture or video on the media layer, show or hide a prop or a message,
 * drive the timer, change what the stage screens show, switch every audience
 * screen to a look, put up a video input, play an audio file, run a macro,
 * start or stop the stream or a recording, and drive the stream's switcher.
 *
 * One reading of them for every side. A slide's actions arrive from files on
 * disk, from the operator's window, from the LAN API and from another desk, so
 * the main process reads them through `coerceSlideActions` before it keeps or
 * runs any; the renderer names them with `describeSlideAction`.
 */
import { tr } from './i18n'
import type { Id, Macro, Slide, SlideAction, SlideActionDraft } from './types'
import { makeId } from './defaults'
import { describeSwitcherAction, readSwitcherAction } from './switcher-actions'

/** More than any slide needs; a list longer than this is not one an operator built. */
export const MAX_SLIDE_ACTIONS = 24

/** The longest stage message kept, as the program service keeps it. */
const STAGE_TEXT_MAX = 500

const CLEAR_TARGETS = ['all', 'slide', 'media', 'props', 'messages', 'videoInput', 'audio'] as const
const TIMER_OPS = ['start', 'pause', 'reset', 'next'] as const
const CAPTURE_TARGETS = ['stream', 'recording'] as const
const CAPTURE_OPS = ['start', 'stop'] as const

type ClearTarget = Extract<SlideAction, { kind: 'clear' }>['target']
type TimerOp = Extract<SlideAction, { kind: 'timer' }>['op']
type CaptureAction = Extract<SlideAction, { kind: 'capture' }>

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
      // A timer by its id: it has a start, a pause and a reset; Next and the sessions are the schedule's.
      if (raw.timerId !== undefined && raw.timerId !== null) {
        const timerId = ref(raw.timerId)
        return timerId && op !== 'next' ? { id, kind: 'timer', op, timerId } : null
      }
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
    case 'macro': {
      const macroId = ref(raw.macroId)
      return macroId ? { id, kind: 'macro', macroId } : null
    }
    case 'video-input': {
      const inputId = ref(raw.inputId)
      return inputId ? { id, kind: 'video-input', inputId } : null
    }
    case 'audio': {
      const assetId = ref(raw.assetId)
      return assetId ? { id, kind: 'audio', assetId } : null
    }
    case 'capture':
      return (CAPTURE_TARGETS as readonly unknown[]).includes(raw.target) && (CAPTURE_OPS as readonly unknown[]).includes(raw.op)
        ? { id, kind: 'capture', target: raw.target as CaptureAction['target'], op: raw.op as CaptureAction['op'] }
        : null
    case 'switcher': {
      const call = readSwitcherAction(raw)
      return call && { id, kind: 'switcher', ...call }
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
export type ActionDraft = SlideActionDraft

/** A new action with an id of its own. */
export const newAction = (draft: ActionDraft): SlideAction => ({ ...draft, id: makeId() }) as SlideAction

/** Names for what actions point at, from wherever the caller keeps them. */
export interface ActionNames {
  asset?: (id: Id) => string | undefined
  prop?: (id: Id) => string | undefined
  message?: (id: Id) => string | undefined
  session?: (id: Id) => string | undefined
  timer?: (id: Id) => string | undefined
  stageLayout?: (id: Id) => string | undefined
  output?: (id: Id) => string | undefined
  look?: (id: Id) => string | undefined
  macro?: (id: Id) => string | undefined
  videoInput?: (id: Id) => string | undefined
  /** A switcher source by its key: "Camera 2", "Slides". */
  source?: (key: string) => string | undefined
  /** A sound of the switcher's by its channel: "Pulpit mic". */
  channel?: (id: string) => string | undefined
  /** An ATEM macro by its index. */
  atemMacro?: (index: number) => string | undefined
}

const CAPTURE_LABEL: Record<CaptureAction['target'], Record<CaptureAction['op'], string>> = {
  stream: { get start() { return tr('Start stream') }, get stop() { return tr('End stream') } },
  recording: { get start() { return tr('Start recording') }, get stop() { return tr('Stop recording') } }
}

const CLEAR_LABEL: Record<ClearTarget, string> = {
  get all() { return tr('Clear all') },
  get slide() { return tr('Clear slide') },
  get media() { return tr('Clear media') },
  get props() { return tr('Clear props') },
  get messages() { return tr('Clear messages') },
  get videoInput() { return tr('Clear video input') },
  get audio() { return tr('Clear audio') }
}

const quoted = (name: string | undefined): string => (name ? `“${name}”` : tr('(missing)'))

/** What a timer action does; without a name, to the timer the schedule runs on. */
const timerText = (op: Extract<SlideAction, { kind: 'timer' }>['op'], name?: string): string => {
  switch (op) {
    case 'start':
      return name ? tr('Start timer {name}', { name }) : tr('Start timer')
    case 'pause':
      return name ? tr('Pause timer {name}', { name }) : tr('Pause timer')
    case 'reset':
      return name ? tr('Reset timer {name}', { name }) : tr('Reset timer')
    case 'next':
      return tr('Next session')
  }
}

/** What an action does, in a few words: "Clear media", "Show prop “Welcome”". */
export const describeSlideAction = (action: SlideAction, names: ActionNames = {}): string => {
  switch (action.kind) {
    case 'clear':
      return CLEAR_LABEL[action.target]
    case 'media':
      return tr('Media {name}', { name: quoted(names.asset?.(action.assetId)) })
    case 'prop': {
      const name = quoted(names.prop?.(action.propId))
      return action.show ? tr('Show prop {name}', { name }) : tr('Hide prop {name}', { name })
    }
    case 'message': {
      const name = quoted(names.message?.(action.messageId))
      return action.show ? tr('Show message {name}', { name }) : tr('Hide message {name}', { name })
    }
    case 'timer':
      if (action.timerId) return timerText(action.op, quoted(names.timer?.(action.timerId)))
      if (action.op === 'start' && action.sessionId) return tr('Start {name}', { name: quoted(names.session?.(action.sessionId)) })
      return timerText(action.op)
    case 'stage-layout': {
      const name = quoted(names.stageLayout?.(action.layoutId))
      return action.outputId
        ? tr('Stage layout {name} on {screen}', { name, screen: quoted(names.output?.(action.outputId)) })
        : tr('Stage layout {name}', { name })
    }
    case 'stage-message':
      return action.text ? tr('Stage message “{text}”', { text: action.text }) : tr('Hide stage message')
    case 'look':
      return tr('Look {name}', { name: quoted(names.look?.(action.lookId)) })
    case 'macro':
      return tr('Macro {name}', { name: quoted(names.macro?.(action.macroId)) })
    case 'video-input':
      return tr('Video input {name}', { name: quoted(names.videoInput?.(action.inputId)) })
    case 'audio':
      return tr('Audio {name}', { name: quoted(names.asset?.(action.assetId)) })
    case 'capture':
      return CAPTURE_LABEL[action.target][action.op]
    case 'switcher':
      return describeSwitcherAction(action, names)
  }
}

/** The most actions a macro run does, macros within it included: past this one runs itself in circles. */
export const MAX_EXPANDED_ACTIONS = 200
/** How deep macros may run macros. */
const MAX_MACRO_DEPTH = 8

/**
 * Actions with each Macro action replaced by that macro's own actions, all
 * the way down, so a slide's Clear all inside a macro still runs before the
 * slide and the rest after it.
 *
 * `trail` holds the macros already being run: one that runs itself, however
 * far down, is left out rather than run for ever. A macro that has been
 * deleted is left out too. `log` hears why.
 */
export const expandMacros = (
  actions: readonly SlideAction[],
  macroOf: ((id: Id) => Macro | undefined) | undefined,
  log: (why: string) => void,
  trail: ReadonlySet<Id> = new Set()
): SlideAction[] => {
  const out: SlideAction[] = []
  let full = false
  const walk = (list: readonly SlideAction[], seen: ReadonlySet<Id>, depth: number): void => {
    for (const action of list) {
      if (full) return
      if (out.length >= MAX_EXPANDED_ACTIONS) {
        full = true
        log(`actions past the first ${MAX_EXPANDED_ACTIONS} left out`)
        return
      }
      if (action.kind !== 'macro') {
        out.push(action)
        continue
      }
      const macro = macroOf?.(action.macroId)
      if (!macro) {
        log(`macro ${action.macroId} is no longer in the library`)
        continue
      }
      if (seen.has(macro.id) || depth >= MAX_MACRO_DEPTH) {
        log(`macro “${macro.name}” runs itself, so it was not run again`)
        continue
      }
      walk(coerceSlideActions(macro.actions), new Set([...seen, macro.id]), depth + 1)
    }
  }
  walk(actions, trail, 0)
  return out
}

/** Every action on a slide, for a tooltip: "Clear media · Show prop “Welcome”". */
export const summariseSlideActions = (actions: readonly SlideAction[], names: ActionNames = {}): string =>
  actions.map((a) => describeSlideAction(a, names)).join(' · ')
