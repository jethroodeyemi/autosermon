/**
 * The shape of the assistant's action catalog.
 *
 * One entry per thing a person can do through AutoSermon's screens. The model
 * never sees these as separate tools: it reads the index, asks `describe` for
 * one entry's arguments and calls `act`. Each entry says what it touches
 * (`risk`), where it runs (`runs`), and how — a main-process executor that
 * goes through the same IPC handlers the screens use, or a call the window
 * carries out against its own store.
 */
import type { ApiKey } from '@shared/ipc'
import type { AssistantLink, AssistantRisk, Id } from '@shared/types'
import type { ServiceContext } from '../../../context'
import type { UndoLog } from './undo'

export type JsonSchema = Record<string, unknown>

export type ActionRuns = 'main' | 'renderer'

export type Domain =
  | 'library'
  | 'slides'
  | 'themes'
  | 'layouts'
  | 'stage'
  | 'props'
  | 'messages'
  | 'macros'
  | 'output'
  | 'timer'
  | 'bible'
  | 'transcription'
  | 'recorder'
  | 'stream'
  | 'media'
  | 'settings'
  | 'data'
  | 'network'
  | 'midi'
  | 'account'
  | 'app'
  | 'ui'
  | 'assistant'

export const DOMAIN_LABELS: Record<Domain, string> = {
  library: 'Library: items, folders, playlists, recovery, text import templates',
  slides: 'Slides and layers: text, styles, backgrounds, media, timers, slide actions',
  themes: 'Themes and the categories they are filed in',
  layouts: 'The themes verses and AI notes are set in on each screen, and the boxes that take them',
  stage: 'Stage layouts, stage message',
  props: 'Props',
  messages: 'Messages and message themes',
  macros: 'Macros: actions run together at one click, and their collections',
  output: 'What the screens show, and the screens themselves',
  timer: 'Timers, schedules (orders of service) and their sessions, running a service',
  bible: 'Bible translations, scripture search and display',
  transcription: 'Transcription, speech models, transcripts',
  recorder: 'Recording',
  stream: 'The live stream: going live, switching cameras or an ATEM, automatic switching and its rules',
  media: 'Media library, shelves, stock media',
  settings: 'Settings',
  data: 'Import, export, backup, restore, ProPresenter',
  network: 'Local server, web display, sync, phone pages',
  midi: 'MIDI and hotkeys',
  account: 'Account and plan',
  app: 'Updates, app windows, folders, permissions',
  ui: 'Navigation: screens, editors, selection',
  assistant: 'The assistant itself'
}

/** A step the window takes after an action, with no result for the model (keeping the Schedule page in step, say). */
export interface ActionEffect {
  name: string
  args: Record<string, unknown>
}

export interface ActionOutcome {
  /** One line, past tense: what was done. For the log and the model. */
  summary: string
  /** What the model may need next: ids made, what changed, what was found. */
  data?: Record<string, unknown>
  /** Where the operator can see it. */
  link?: AssistantLink
  effects?: ActionEffect[]
}

/** A failure the model can act on: a missing id, a bad value, a refusal. Its message is read by the model. */
export class ActionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ActionError'
  }
}

/** One thing the operator has to decide before an action can run, with the choices there are. */
export interface OperatorQuestion {
  /** What it is about: "start", "trigger". */
  about: string
  /** The session or record it is about, when it is about one. */
  subject?: string
  question: string
  options: unknown[]
}

/**
 * The action needs the operator's answer first.
 *
 * Not a failure to route around: the assistant hands the model these
 * questions as a result of their own ("needsAnswer"), and the model asks the
 * operator and calls again with what they said.
 */
export class NeedsAnswer extends ActionError {
  constructor(
    message: string,
    readonly questions: OperatorQuestion[]
  ) {
    super(message)
    this.name = 'NeedsAnswer'
  }
}

/** A file given to the assistant in this conversation, with where it is on disk (never shown to the model). */
export interface HeldAttachment {
  id: string
  name: string
  path: string
  kind: 'image' | 'video' | 'audio' | 'document' | 'presentation' | 'other'
  assetId?: Id
  width?: number
  height?: number
  duration?: number
}

/** What one conversation lends its actions: its files, stock results it has seen, files it wrote. */
export interface ConversationScope {
  attachments: HeldAttachment[]
  /** Stock search results by the id they were given to the model under. */
  stock: Map<string, unknown>
  /** Files this conversation's exports wrote, which it may show in their folder. */
  files: Set<string>
}

export interface ActionDeps {
  proofread: (text: string) => Promise<{ text: string; changes: string[] }>
}

export interface ActionEnv {
  ctx: ServiceContext
  undo: UndoLog
  scope: ConversationScope
  deps: ActionDeps
  /**
   * The operator's own recent words in the conversation, for telling a
   * decision they made from one the model made for them: a schedule's start
   * time the model filled in, with nothing about times in what the operator
   * said, is still a question for them. Undefined outside a conversation, and
   * once the operator has answered a question an action asked — their answer
   * is the decision, in whatever words.
   */
  said?: string
  /**
   * The copy of the open item the operator is on, in the window's open
   * playlist: a running order can hold a song twice, and a copy made of it
   * goes after the one they are on, as the window's own Duplicate does.
   * Undefined when the window has none open there.
   */
  open?: { itemId: string; playlistId: string; at: number }
}

export interface ActionSpec {
  name: string
  domain: Domain
  /** One line. */
  summary: string
  /** JSON schema of the arguments: an object. */
  args: JsonSchema
  risk: AssistantRisk
  /** The risk of one call, where it depends on the arguments (a screen's look, or its monitor). */
  riskFor?: (args: Record<string, unknown>) => AssistantRisk
  runs: ActionRuns
  /** Asks the operator first even though nothing is deleted: signing out, restarting. */
  confirm?: boolean
  /** Longer guidance for `describe`. */
  notes?: string
  /** The IPC keys it goes through, for the inventory. */
  ipc?: ApiKey[]
  /** The store actions it goes through (window actions), for the inventory. */
  store?: string[]
  /** Main-process executor. Throws ActionError for a failure the model should read. */
  run?: (args: Record<string, unknown>, env: ActionEnv) => Promise<ActionOutcome>
  /**
   * For a window action: checks and completes the arguments in the main
   * process (ids resolved, objects built and cleaned) before the window runs it.
   */
  prepare?: (args: Record<string, unknown>, env: ActionEnv) => Promise<Record<string, unknown>>
  /** What the confirmation card says this call will do. */
  describeCall?: (args: Record<string, unknown>, env: ActionEnv) => Promise<string> | string
  /**
   * What this call would take away from a record that already exists: the
   * entries it removes, the order it replaces, the words or the look it
   * overwrites — one line each, naming exactly what goes.
   *
   * Anything listed puts the call to the operator on a Confirm/Cancel card
   * that says so, whatever the model meant; nothing listed (it only adds, or
   * makes something new) and it runs. It may throw NeedsAnswer when the
   * operator has a decision to make before there is anything to confirm.
   */
  loses?: (args: Record<string, unknown>, env: ActionEnv) => Promise<string[]> | string[]
}
