/**
 * The Global Assistant: the agent loop behind `ai:assistant`,
 * `ai:assistantResult`, `ai:assistantConfirm`, `ai:assistantAttach` and
 * `ai:assistantStop`.
 *
 * The model is given four tools rather than hundreds: `read` (anything in the
 * app), `describe` (one action's arguments), `act` (do one thing a person can
 * do through the screens — see actions/catalog.ts) and `app_overview`. It
 * works through as many rounds as a request takes, inside a round and time
 * budget, and the loop enforces what the prompt asks of it:
 *
 *  - deleting or overwriting waits for the operator's yes on a card in the
 *    drawer, and so does a change to the screens the operator did not ask for;
 *  - a secret typed into the drawer is taken out before it is kept or sent;
 *  - what only the window can do (devices, recording, navigation) is handed
 *    to it and its answer fed back, and the loop carries on.
 */
import { APP_LANGUAGES, tr, trx, appLanguage } from '../../../shared/i18n'
import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiMessage,
  AiProviderId,
  AiToolCall,
  AiToolResult,
  AssistantAttachment,
  AssistantConfirm,
  AssistantLogEntry,
  AssistantReply,
  AssistantUiCall
} from '@shared/types'
import { makeId } from '@shared/defaults'
import type { LibraryParts } from '@shared/ipc'
import { notesThemeOf, scriptureThemeOf } from '@shared/scripture-themes'
import { themesByCategory } from '@shared/theme-categories'
import type { ServiceContext } from '../../context'
import { noProvider, asArray, asRecord, asString, cancelSignal, errorMessage, isCancelled } from './providers'
import { attachmentLine, intakeAttachments } from './actions/attach'
import { CARD_TITLES } from './actions/cards'
import { ALIASES, actionNamed, catalogIndex, describeAction, overview, resolveAlias, scopeIndex } from './actions/catalog'
import { MAIN_SCOPES, RENDERER_SCOPES, readScope, type ReadParams } from './actions/reads'
import { checkArgs } from './actions/schema'
import { holdsSecret, redactSecrets, type SecretFound } from './actions/secrets'
import { ActionError, NeedsAnswer, type ActionEffect, type ActionEnv, type ActionSpec, type ConversationScope } from './actions/types'
import { UndoLog } from './actions/undo'

export type { AssistantReply } from '@shared/types'

export interface AssistantDeps {
  ctx: ServiceContext
  complete: (req: AiCompletionRequest) => Promise<AiCompletionResponse>
  defaults: () => { provider: AiProviderId; model: string }
  configured: () => boolean
  proofread: (text: string) => Promise<{ text: string; changes: string[] }>
}

export interface Assistant {
  ask: (prompt: string, context: Record<string, unknown>, conversationId: string) => Promise<AssistantReply>
  submitResults: (conversationId: string, results: AiToolResult[]) => Promise<AssistantReply>
  confirm: (conversationId: string, confirmationId: string, accepted: boolean) => Promise<AssistantReply>
  attach: (conversationId: string, paths: string[]) => Promise<AssistantAttachment[]>
  stop: (conversationId: string) => void
  reset: (conversationId: string) => void
  /** The assistant's own changes, for undo (and its tests). */
  undo: UndoLog
  dispose: () => void
}

/* ------------------------------------------------------------- budgets */

const MAX_TURNS = 30
/** Rounds of model calls for one request; a long build is about a dozen. */
export const MAX_ROUNDS = 24
/** Wall time for one request's work, not counting the operator answering a card. */
export const TIME_BUDGET_MS = 240_000
const MAX_CONVERSATIONS = 24
/** Enough for a few slides of JSON in one call. */
const MAX_TOKENS = 4096
const MAX_TOOL_RESULT = 12_000
/** Tool results from earlier requests are cut to this, so a long conversation stays affordable. */
const OLD_RESULT = 600
/** AutoSermon Cloud refuses a conversation longer than 400 messages. */
const MAX_MESSAGES = 300
/** The app's facts in the system prompt, in characters; past this the library lists are cut. */
const MAX_FACTS = 10_000
/** The operator's messages a decision is looked for in: the request and the answers that followed it. */
const SAID_KEPT = 4

/* --------------------------------------------------------------- tools */

interface ToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
}

const scopes = [...Object.keys(MAIN_SCOPES), ...Object.keys(RENDERER_SCOPES)]

export const META_TOOLS: ToolSpec[] = [
  {
    name: 'read',
    description:
      'Look at anything in AutoSermon: the library, an item and its slides, props, messages, themes, looks, stage layouts, the screens, what is live, the timer and schedules, Bible translations and verses, transcription, recording, media, settings, devices, the account. Lists are paged (offset, limit) and filtered (query).',
    parameters: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: scopes, description: 'What to read.' },
        id: { type: 'string', description: 'The record, for single-record scopes (item, prop, theme, playlist, schedule, stage_layout, transcript, attachment_text…).' },
        query: { type: 'string', description: 'Filter by name or words; for compare, the translations ("KJV,NIV").' },
        folderId: { type: 'string', description: 'items: a library folder; media: a shelf ("unfiled" for none).' },
        playlistId: { type: 'string', description: 'items: only this playlist’s.' },
        kind: { type: 'string', description: 'items: song|presentation|scripture|media|assets; media: image|video|audio.' },
        section: { type: 'string', description: 'settings: a section such as "bible" or "transcription".' },
        slide: { type: 'integer', description: 'item: one slide’s details (0-based).' },
        ref: { type: 'string', description: 'verses / chapter / compare: a Bible reference.' },
        translation: { type: 'string', description: 'verses / chapter: a translation abbreviation.' },
        offset: { type: 'integer', description: 'Paging: how many to skip.' },
        limit: { type: 'integer', description: 'Paging: how many (up to 100).' },
        full: { type: 'boolean', description: 'item (with slide), prop, theme, message_theme, schedule: the stored JSON.' }
      },
      required: ['scope']
    }
  },
  {
    name: 'act',
    description:
      'Do one thing in AutoSermon, exactly as the operator could through its screens. action is a name from the index; args its arguments (describe shows them). Returns what was done, with the ids it made, or an error to fix.',
    parameters: {
      type: 'object',
      properties: {
        // Named from the index in the instructions: listing all of them here again costs every request a thousand tokens.
        action: { type: 'string', description: 'The action, by its name in the index.' },
        args: { type: 'object', description: 'The action’s arguments, as describe lists them.' },
        explicit: {
          type: 'boolean',
          description: 'For actions that change what the screens show: true only when the operator’s latest message asked for exactly this on the screens. Otherwise the operator is asked first.'
        }
      },
      required: ['action']
    }
  },
  {
    name: 'describe',
    description: 'The full arguments of one action, with notes and the shapes of slides, layers, styles and backgrounds it takes. Use before building anything visual, or after an action refused its arguments.',
    parameters: { type: 'object', properties: { action: { type: 'string', description: 'Action name.' } }, required: ['action'] }
  },
  {
    name: 'app_overview',
    description: 'Every action by domain with what it does, and every read scope. Give domain for one.',
    parameters: { type: 'object', properties: { domain: { type: 'string', description: 'One domain, e.g. "props".' } } }
  }
]

/* -------------------------------------------------------- conversations */

interface PendingUi {
  call: AiToolCall
  name: string
  action: string
  risk: ActionSpec['risk'] | 'read'
}

interface Held {
  call: AiToolCall
  spec: ActionSpec
  args: Record<string, unknown>
  summary: string
  /** What the card shows: destructive for a call that takes something away. */
  risk: ActionSpec['risk']
}

/** What the model is told when the operator has to decide first: not a failure, a question to put to them. */
const needsAnswerResult = (err: NeedsAnswer): Record<string, unknown> => ({ ok: false, needsAnswer: true, ask: err.questions, instruction: err.message })

interface Turn {
  /** One request, from the question to the answer: what undo takes back together. */
  key: string
  startedAt: number
  rounds: number
  log: AssistantLogEntry[]
  effects: ActionEffect[]
  stopped: boolean
  /** The model's last words between steps, for a reply that ends on a step. */
  lastText: string
}

interface Conversation {
  /** The id the window knows it by, for progress frames. */
  id: string
  messages: AiMessage[]
  /** Window calls handed out and not yet answered. */
  pendingUi: PendingUi[]
  /** Calls held for the operator's yes, once the window has answered. */
  deferred: Held[]
  /** The card the operator is looking at. */
  held: { id: string; calls: Held[] } | null
  context: string
  scope: ConversationScope
  turn: Turn
  usedIds: Set<string>
  /** The operator’s latest question, as kept (secrets out). */
  lastQuestion: string
  /** The operator's last few messages, as kept: what a decision has to be found in to be theirs. */
  said: string[]
  /** An action has put a question to the operator since they last spoke. */
  asked: boolean
  /** This request is the operator's answer to such a question: their words decide, whatever they are. */
  answering: boolean
  /** The entry of the open item in the open playlist, as the window last said (ActionEnv.open). */
  open?: ActionEnv['open']
  updatedAt: number
}

const newTurn = (): Turn => ({ key: makeId(), startedAt: Date.now(), rounds: 0, log: [], effects: [], stopped: false, lastText: '' })

const countUsers = (messages: AiMessage[]): number => messages.reduce((n, m) => (m.role === 'user' ? n + 1 : n), 0)

/** Keeps the last 30 requests and at most 300 messages, never leaving an orphaned tool result at the front. */
export const trimHistory = (messages: AiMessage[]): AiMessage[] => {
  let out = messages
  while (countUsers(out) > MAX_TURNS || out.length > MAX_MESSAGES) {
    const next = out.findIndex((m, i) => i > 0 && m.role === 'user')
    if (next < 0) break
    out = out.slice(next)
  }
  while (out.length && (out[0].role === 'tool' || out[0].role === 'assistant')) out = out.slice(1)
  if (out === messages) return out
  /*
   * A model that thinks checks that everything before its thinking is as it
   * was when it thought, and a request cut short at the front is not, so the
   * replies left keep their words and calls without it.
   */
  return out.map((m) => {
    if (!m.verbatim) return m
    const { verbatim: _sent, ...kept } = m
    return kept
  })
}

/**
 * The results of a round in the order its calls were made.
 *
 * Main-side results are written at once and the window's later, so a round
 * that mixed the two had them out of order — which Gemini, matching responses
 * to calls by position, reads as answers to the wrong calls.
 */
export const orderResults = (messages: AiMessage[]): AiMessage[] => {
  const at = messages.map((m) => m.role === 'assistant' && (m.toolCalls?.length ?? 0) > 0).lastIndexOf(true)
  if (at < 0) return messages
  const order = new Map((messages[at].toolCalls ?? []).map((c, i) => [c.id, i]))
  const tail = messages.slice(at + 1)
  const results = tail.filter((m) => m.role === 'tool' && order.has(m.toolCallId ?? ''))
  if (results.length !== tail.length) return messages
  const sorted = [...results].sort((a, b) => (order.get(a.toolCallId ?? '') ?? 0) - (order.get(b.toolCallId ?? '') ?? 0))
  return [...messages.slice(0, at + 1), ...sorted]
}

/** Earlier requests' tool results, cut short: the model has already used them. */
const compact = (messages: AiMessage[]): AiMessage[] => {
  const lastUser = messages.map((m) => m.role).lastIndexOf('user')
  return messages.map((m, i) =>
    i < lastUser && m.role === 'tool' && m.content.length > OLD_RESULT ? { ...m, content: `${m.content.slice(0, OLD_RESULT)}…` } : m
  )
}

const stringify = (value: unknown): string => {
  try {
    const json = JSON.stringify(value)
    return json.length > MAX_TOOL_RESULT ? `${json.slice(0, MAX_TOOL_RESULT)}…(cut short: read a narrower scope or a page with offset/limit)` : json
  } catch {
    return '{"ok":false,"error":"The result could not be written down."}'
  }
}

/** The page as the model is told it, and as the operator reads it. */
const SETTINGS_PAGE_NAME: Record<SecretFound['page'], string> = { ai: 'AI providers', network: 'Network', account: 'Account' }
const SETTINGS_PAGE_LABEL: Record<SecretFound['page'], string> = { get ai() { return tr('AI providers') }, get network() { return tr('Network') }, get account() { return tr('Account') } }

/**
 * Whether the operator's own words ask for something on the screens.
 *
 * Models leave `explicit` off for "Black out the screens" often enough that
 * every plain request came back as a card asking the operator to confirm what
 * they had just said. So a request in these words counts as asking, whatever
 * the model sent; a question that does not ask for the screens ("make a
 * theme", "what's on now?") still puts any change to them to the operator.
 * "Show me" and "show us" ask to be told, not for the screens.
 *
 * The verb has to be a whole word that starts the request or one of its
 * clauses ("…, then stop", "can you show…"). Found anywhere, it was found in
 * "a slide that shows our name", "a prop for the projector", "make a
 * playlist" and "a layout with a countdown", and every change to the screens
 * the model made while building them went up without a card. "Put it on the
 * playlist" is building too.
 */
const CLAUSE_START = String.raw`(?:^|[.!?;:,\n]\s*|\b(?:and|then|also|now|so)\s+)`
const POLITE = String.raw`(?:(?:please|now|just|also|quickly|ok(?:ay)?|right|so|then|can you|could you|would you|will you|go ahead and|let['’]?s|i (?:want|need) you to|i['’]?d like you to)[\s,]+)*`
const NOT_SCREENS = String.raw`(?!(?:\s+[\w'’-]+){0,3}?\s+(?:playlists?|running orders?|library|folders?|schedules?|items?|slides?|themes?|layouts?)\b)`
const SCREEN_VERB = String.raw`(?:show(?!\s+(?:me|us)\b)|put\b(?:\s+(?:up|on)|[^.!?;]*?\b(?:up|on\b${NOT_SCREENS}))|display|project|go live|send\b[^.!?;]*?\b(?:out|live|screens?)|clear|black ?out|blank|take\b[^.!?;]*?\b(?:down|off)|hide|bring\b[^.!?;]*?\bback|start|stop|pause|resume|reset|restart|switch|play|next (?:slide|verse)|previous (?:slide|verse)|go back|turn (?:on|off)|count ?down|run|jump|go to|skip|move (?:it |the service )?on|hand\b[^.!?;]*?\bback|cut|fade)\b`
const ASKS_FOR_SCREENS = new RegExp(CLAUSE_START + POLITE + SCREEN_VERB, 'i')

export const askedForScreens = (question: string): boolean => ASKS_FOR_SCREENS.test(question)

/* -------------------------------------------------------------- factory */

export const createAssistant = (deps: AssistantDeps): Assistant => {
  const { ctx } = deps
  const conversations = new Map<string, Conversation>()
  const undo = new UndoLog()

  const notConnected = (): AssistantReply => ({
    text: noProvider(),
    actions: [{ name: 'open_settings', args: { page: 'ai' } }]
  })

  const envFor = (conv: Conversation): ActionEnv => ({
    ctx,
    undo,
    scope: conv.scope,
    deps: { proofread: deps.proofread },
    ...(conv.answering ? {} : { said: conv.said.join('\n') }),
    ...(conv.open ? { open: conv.open } : {})
  })

  /** A question an action puts to the operator, remembered so their next words count as the answer. */
  const askOperator = (conv: Conversation, err: NeedsAnswer): Record<string, unknown> => {
    conv.asked = true
    return needsAnswerResult(err)
  }

  const emit = (id: string, delta: string, done: boolean, step?: string): void => {
    ctx.emit({ type: 'assistant:stream', id, delta, done, ...(step ? { step } : {}) })
  }

  /* --------------------------------------------------- system prompt */

  const names = <T extends { id: string; name: string }>(list: T[] | undefined, max: number): Array<{ id: string; name: string }> | string =>
    !list ? [] : list.length > max ? `${list.length} (read to list them)` : list.map((x) => ({ id: x.id, name: x.name }))

  /**
   * What the app is doing now, for the system prompt.
   *
   * Every switch here travels with what it governs, because the model answers
   * from the facts it is given: a screen's on/off came without its look, the
   * output's "showing" was only a type, and auto live was a bare false the
   * model took for "verses already stay down". `switchState` is the window's
   * own switches (auto live, transcription, the recorder), merged with the
   * settings they go with.
   */
  const liveFacts = async (switchState: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const facts: Record<string, unknown> = {}
    let parts: LibraryParts = {}
    try {
      parts = await ctx.invoke('library:parts', ['items', 'playlists', 'folders', 'themes', 'themeCategories', 'props', 'messages', 'messageThemes', 'stageLayouts', 'schedules'], null)
      const items = parts.items ?? []
      const playlists = parts.playlists ?? []
      const schedules = parts.schedules ?? []
      facts.library = {
        items: items.length <= 40 ? items.map((i) => ({ id: i.id, name: i.name, kind: i.kind, slides: i.slides.length })) : `${items.length} items (read scope "items" with a query)`,
        folders: names(parts.folders, 30),
        playlists: playlists.length <= 20 ? playlists.map((p) => ({ id: p.id, name: p.name, entries: p.itemIds.length })) : `${playlists.length} (read to list them)`
      }
      facts.props = names(parts.props, 40)
      facts.messages = names(parts.messages, 30)
      facts.messageThemes = names(parts.messageThemes, 20)
      // By category, as the theme menus list them: Scripture and AI notes hold the ones verses and notes are set in.
      const themes = parts.themes ?? []
      facts.themes =
        themes.length <= 40
          ? themesByCategory(themes, parts.themeCategories ?? [])
              .filter((group) => group.themes.length > 0)
              .map((group) => ({ category: group.category.name, themes: group.themes.map((t) => ({ id: t.id, name: t.name })) }))
          : `${themes.length} (read scope "themes" lists them by category)`
      facts.stageLayouts = names(parts.stageLayouts, 30)
      facts.schedules = schedules.length <= 20 ? schedules.map((s) => ({ id: s.id, name: s.name, sessions: s.sessions.length })) : `${schedules.length} (read to list them)`
    } catch {
      // A library still opening contributes nothing.
    }
    const nameOf = (list: Array<{ id: string; name: string }> | undefined, id: string | null | undefined): string | null => (id ? list?.find((x) => x.id === id)?.name ?? id : null)
    let settings: ReturnType<ServiceContext['settings']> | null = null
    try {
      settings = ctx.settings()
    } catch {
      // Same.
    }
    try {
      const outputs = await ctx.invoke('program:outputs')
      const display = settings?.display
      // The theme a screen sets verses or notes in: its own, else the default's (said so).
      const setIn = (theme: { name: string }, own: string | null | undefined): string => (own ? theme.name : `${theme.name} (the default)`)
      facts.screens = outputs.map((o) => ({
        id: o.id,
        name: o.name,
        role: o.role ?? 'audience',
        on: o.enabled,
        ...(o.role === 'stage'
          ? { stageLayout: nameOf(parts.stageLayouts, o.stageLayoutId ?? null) }
          : o.role === 'live'
          ? { source: o.liveSource ?? 'program' }
          : {
              theme: nameOf(parts.themes, o.themeId),
              scriptureTheme: setIn(scriptureThemeOf(parts.themes ?? [], o.scriptureLayoutId, display?.scriptureLayoutId), o.scriptureLayoutId),
              notesTheme: setIn(notesThemeOf(parts.themes ?? [], o.notesLayoutId, display?.notesLayoutId), o.notesLayoutId)
            }),
        ...(o.background ? { background: o.background } : {})
      }))
    } catch {
      // Same.
    }
    try {
      if (settings) {
        facts.translationInUse = settings.bible.defaultTranslation
        facts.translationsInstalled = (ctx.services.bible?.installed() ?? []).map((t) => t.id)
        // A switch with what it governs: on its own a false reads as "nothing goes up", whatever the kinds say.
        facts.autoLive = { ...(asRecord(switchState.autoLive) ?? {}), kinds: settings.bible.general.autoLiveKinds, confidence: settings.bible.general.autoLiveThreshold }
        facts.switches = {
          aiNotes: settings.bible.aiNotes.enabled,
          paraphraseDetection: settings.bible.paraphrase.enabled,
          requestsFromTheRoom: settings.voice.requests.mode,
          webOutput: settings.display.web.enabled,
          featuresOff: (Object.keys(settings.features) as Array<keyof typeof settings.features>).filter((k) => !settings?.features[k])
        }
      }
      for (const key of ['transcription', 'recording', 'runningService'] as const) if (switchState[key] !== undefined) facts[key] = switchState[key]
      const program = ctx.services.program?.state()
      if (program) {
        const content = program.content
        const showing = !content
          ? null
          : content.type === 'slide'
            ? `${nameOf(parts.items, content.itemId) ?? 'an item'} slide ${content.slideIndex + 1}`
            : content.type === 'scripture'
              ? `${content.ref} (${content.translation})`
              : content.type === 'note'
                ? 'an AI note'
                : 'a message'
        facts.output = {
          on: program.live,
          stageOn: program.stageLive,
          blackout: program.blackout,
          showing,
          ...(program.media ? { media: program.media.type } : {}),
          props: program.props.map((p) => p.name),
          messages: program.messages.map((m) => m.name),
          stageMessage: program.stageMessage?.text ?? null
        }
      }
      facts.timers = (ctx.services.timers?.states() ?? []).map((t) => ({
        name: t.name,
        type: t.mode,
        running: t.running,
        reads: t.seconds,
        ...(t.session ? { session: t.session.name } : {})
      }))
      const loaded = ctx.services.timer?.scheduleId()
      if (loaded) facts.loadedSchedule = { id: loaded, name: nameOf(parts.schedules, loaded), currentSession: ctx.services.timer?.state().currentSessionName ?? null }
    } catch {
      // Same.
    }
    return facts
  }

  /** The window's switches, which go with the settings they govern rather than on their own. */
  const SWITCH_KEYS = ['autoLive', 'transcription', 'recording', 'runningService']

  const describeContext = async (context: Record<string, unknown>, scope: ConversationScope): Promise<string> => {
    const switchState: Record<string, unknown> = {}
    const windowState: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(context)) (SWITCH_KEYS.includes(key) ? switchState : windowState)[key] = value
    // An older window sends auto live as the bare switch.
    if (typeof switchState.autoLive === 'boolean') switchState.autoLive = { on: switchState.autoLive }
    // The attachments first and the window next to them: a long library is what gets cut, not those.
    const merged: Record<string, unknown> = {
      ...(scope.attachments.length ? { attachments: scope.attachments.map(attachmentLine) } : {}),
      window: windowState,
      ...(await liveFacts(switchState))
    }
    try {
      const json = JSON.stringify(merged)
      return json.length > MAX_FACTS ? `${json.slice(0, MAX_FACTS)}…(cut short; read for more)` : json
    } catch {
      return '{}'
    }
  }

  /**
   * The instructions, the scopes and the action index: the same on every
   * round of every request, so a provider that caches a prompt's opening
   * (Anthropic) is told how much of it this is. The app's facts follow it.
   */
  let rules: string | null = null
  const instructions = (): string =>
    (rules ??= [
      'You are the AutoSermon Assistant, built into AutoSermon — the church presentation app open in front of the operator. You can do anything they could do through the app’s screens, end to end, by calling tools. They may be running a live service: be quick and exact, and never surprise them on the screens.',
      '',
      'Stay on AutoSermon. You help with this app and with running a service in it: slides, songs, scripture, screens, props, messages, timers, schedules, recording, streaming, settings and the account. Anything else — general knowledge, maths, coding, homework, writing that is not for a slide or the service, opinions, small talk — decline in one short sentence ("I can only help with AutoSermon.") and offer one thing you can do in the app instead. Do not answer it first, not even a little. Working something out for a job in the app (a countdown’s length, a schedule’s times, the words of a slide they asked for) is part of the app.',
      '',
      ...(appLanguage() === 'en'
        ? []
        : [
            `The app is in ${APP_LANGUAGES.find((l) => l.value === appLanguage())?.label ?? appLanguage()}. Always reply in that language, whatever language these instructions and the results are in. Tool names, action names, ids and enum values in tool arguments stay exactly as they are.`,
            ''
          ]),
      'Tools: read(scope, …) looks at anything; describe(action) gives an action’s exact arguments and the shapes of slides, layers and styles; act(action, args, explicit) does one thing; app_overview() lists everything.',
      '',
      'How to work',
      '1. Read before you write. Use the real names and ids that read and the facts below give you. Never invent or guess an id.',
      '2. If something needed is missing — a file (logo, picture, document), which of several items, a position or size, a time, a trigger — ask ONE short question that names the concrete options or proposes a default the operator can accept ("Top right, small, 48 px from the edges?"). Never ask for what you can read yourself.',
      '3. If the request is vague, say in a sentence what you can do for it and let them pick (for a prop: text, an image or logo, a scrolling ticker, a timer, a shape — at a corner, an edge, the centre or full screen; for "get ready for Sunday": a running order, a schedule, the screens, props).',
      '4. Then do the whole job, as many actions as it takes. Use describe before building something visual you have not built yet. If an action returns an error, correct the arguments and try again.',
      '   Do only what was asked. Setting a screen up to show something (a layout with a timer and a message box) is not putting a message up or starting the timer. If what they ask for already exists, say so and offer to change it or make another. Make new things rather than rewriting ones that exist, unless asked to change those.',
      '',
      'Words',
      '- A running order is a playlist (create_playlist). A schedule is the order of service: its sessions, with their times, on the Schedule page (create_schedule). A timer is a clock of its own, in the Timer tab (create_timer); a schedule’s sessions run on one, chosen by its timerId (update_schedule).',
      '- A screen’s look is its theme together with the themes its verses and AI notes are set in: for "use the lower third look" give update_output look: "Lower third", which sets all three of that name at once. set_scripture_theme and set_notes_theme choose one of them, and which of its text boxes take the words.',
      '- A livestream’s green is its keying green, #00b140 (what the video mixer keys out), not CSS green.',
      '- A picture or video put on a slide is an image or video layer (add_layer, a slide’s layers, add_media_slides), placed and sized like any layer; it goes in the slide’s background only when the operator says background.',
      '- A prop sits over the slides until taken down; a message is words over everything for a while; a stage layout is what a stage screen shows.',
      '- Auto live: autoLive.on below is the switch (set_auto_live); autoLive.kinds is what goes up by itself while it is on, besides the slides linked to the session, kept whether the switch is on or off. "Auto live for verses" (or for notes) means the kinds: change them with set_auto_live_kinds even while the switch is off. For one session’s slides, use update_session autoLive.',
      '- Never make up words the operator will show — lyrics, scripture, quotes. Read them from the library or the Bible (read item, verses), or ask for them.',
      '5. Finish with one or two short sentences, past tense, saying what you did. Do not list menus for the operator to click.',
      '',
      'Rules the app enforces',
      '- Actions marked ! (deleting, overwriting, signing out, restarting) are put to the operator on a Confirm/Cancel card when you call them; just call them. Actions marked ^ are too, whenever they would remove or rewrite something that exists (entries of a playlist or its order, a schedule’s sessions, a slide’s words, a theme or look); adding and making new are not asked. If they cancel, accept it and do not retry.',
      '- When the operator asks for something (a running order, a schedule, a theme), make a new one unless they named one that exists; never empty or rewrite theirs to get it.',
      '- Actions marked ~ change what the screens show. When the operator’s latest message asks for that change ("show", "put up", "clear", "black out", "start the countdown"…), pass explicit: true. When it does not, leave it off and the operator is asked first.',
      '- Never ask for, type, store or repeat a secret (API keys, passwords, PINs, tokens). Open the Settings page where it is entered (act open_settings) and tell them to type it there. A secret typed into the chat has already been removed.',
      '- Payments: you can only open the existing checkout or billing page in their browser; nothing is bought until they pay there.',
      '- Attached files are listed under attachments; pictures and videos are already in the media library with an assetId.',
      '- Slides, themes, props and stage layouts are 1920×1080 pixels unless given another size (size, in the actions that make or update them): one made for a wide LED wall or an upright screen fills it edge to edge. Layers take rect {x,y,w,h}, or position (top-left … bottom-right, center, full) with size (small|medium|large) and margin.',
      '- "Undo that" means act undo_last.',
      '- A result with needsAnswer lists what the operator has to decide (a schedule’s start, its triggers, where an import goes). Ask them exactly that, in one short question offering the options given, and wait; never choose for them. Then call the action again with their answers.',
      '',
      `Read scopes: ${scopeIndex()}`,
      '',
      'Actions (args? are optional; ! asks the operator; ^ asks when it would remove or rewrite what exists; ~ needs explicit):',
      catalogIndex(),
      '',
      'The app now (JSON; window is what the operator has open):',
      ''
    ].join('\n'))

  const systemMessage = (context: string): AiMessage => {
    const head = instructions()
    return { role: 'system', content: `${head}${context}`, stablePrefix: head.length }
  }

  /* ------------------------------------------------------- one action */

  const logEntry = (conv: Conversation, entry: AssistantLogEntry): void => {
    conv.turn.log.push(entry)
  }

  /** Runs an action the operator need not confirm (or has), returning what the model is told. */
  const execute = async (conv: Conversation, spec: ActionSpec, args: Record<string, unknown>): Promise<unknown> => {
    if (!spec.run) return { ok: false, error: `${spec.name} runs in the window.` }
    // Undo itself is not something to undo, and must not reopen the group it is about to take.
    const tracked = spec.name !== 'undo_last'
    if (tracked) undo.begin(spec.name, conv.turn.key)
    try {
      const outcome = await spec.run(args, envFor(conv))
      if (tracked) {
        await undo.seal(ctx)
        undo.end(outcome.summary)
      }
      logEntry(conv, { action: spec.name, summary: outcome.summary, ok: true, risk: spec.risk, ...(outcome.link ? { link: outcome.link } : {}) })
      if (outcome.effects?.length) conv.turn.effects.push(...outcome.effects)
      emit(conv.id, '', false, outcome.summary)
      return { ok: true, done: outcome.summary, ...(outcome.data ?? {}) }
    } catch (err) {
      // Whatever it changed before it failed can still be undone.
      if (tracked) {
        await undo.seal(ctx)
        undo.end(`${spec.name} (partly)`)
      }
      const message = errorMessage(err)
      // Not a failure: what the operator has to decide, with the choices to offer them.
      if (err instanceof NeedsAnswer) return askOperator(conv, err)
      if (err instanceof ActionError && message.startsWith('SECRET:')) {
        const page = /page: "([a-z]+)"/.exec(message)?.[1] ?? 'account'
        conv.turn.effects.push({ name: 'open_settings', args: { page } })
        logEntry(conv, { action: 'open_settings', summary: tr('Opened Settings for you to type it there'), ok: true, risk: 'read', link: { label: trx('verb', 'Open'), target: { kind: 'settings', page } } })
        return { ok: false, error: message.slice(7).trim(), settingsOpened: page }
      }
      if (!(err instanceof ActionError)) {
        logEntry(conv, { action: spec.name, summary: tr('Failed: {reason}', { reason: message }), ok: false, risk: spec.risk })
      }
      return { ok: false, error: message, hint: `describe("${spec.name}") lists its arguments.` }
    }
  }

  type CallOutcome = { kind: 'result'; value: unknown } | { kind: 'ui'; pending: PendingUi; args: Record<string, unknown> } | { kind: 'hold'; held: Held }

  const actCall = async (conv: Conversation, call: AiToolCall, actionName: string, rawArgs: unknown, explicit: boolean): Promise<CallOutcome> => {
    const alias = actionNamed(actionName) ? null : resolveAlias(actionName, asRecord(rawArgs) ?? {})
    const spec = actionNamed(alias?.action ?? actionName)
    if (!spec) {
      return { kind: 'result', value: { ok: false, error: `There is no action "${actionName}". The index in the instructions lists them; app_overview describes them.` } }
    }
    const checked = checkArgs(spec.args, alias ? alias.args : rawArgs)
    if (!checked.ok) return { kind: 'result', value: { ok: false, error: checked.error, hint: `describe("${spec.name}") lists its arguments.` } }
    if (holdsSecret(checked.value)) {
      return { kind: 'result', value: { ok: false, error: 'Those arguments hold what looks like an API key. Secrets are never stored through the assistant; the operator types them in Settings (open_settings).' } }
    }
    let args = checked.value
    const env = envFor(conv)
    if (spec.prepare) {
      try {
        args = await spec.prepare(args, env)
      } catch (err) {
        if (err instanceof NeedsAnswer) return { kind: 'result', value: askOperator(conv, err) }
        return { kind: 'result', value: { ok: false, error: errorMessage(err) } }
      }
    }
    /*
     * What the call would take from records that exist. Making new things and
     * adding to old ones runs; removing entries, replacing an order, or
     * overwriting words or a look is put to the operator with exactly what
     * goes — enforced here because a prompt saying "make new rather than
     * rewrite" was not enough: asked for a running order, the model emptied
     * the church's own.
     */
    let losses: string[] = []
    if (spec.loses) {
      try {
        losses = await spec.loses(args, env)
      } catch (err) {
        if (err instanceof NeedsAnswer) return { kind: 'result', value: askOperator(conv, err) }
        return { kind: 'result', value: { ok: false, error: errorMessage(err), hint: `describe("${spec.name}") lists its arguments.` } }
      }
    }
    const risk = losses.length ? 'destructive' : (spec.riskFor?.(args) ?? spec.risk)
    const needsYes = risk === 'destructive' || spec.confirm === true || (risk === 'live' && !explicit && !askedForScreens(conv.lastQuestion))
    if (needsYes) {
      let summary = CARD_TITLES[spec.name] ?? spec.summary.replace(/\.$/, '')
      try {
        if (losses.length) summary = losses.join('; ')
        else if (spec.describeCall) summary = await spec.describeCall(args, env)
      } catch (err) {
        // A call that names nothing real is refused now rather than put to the operator.
        return { kind: 'result', value: { ok: false, error: errorMessage(err) } }
      }
      return { kind: 'hold', held: { call, spec, args, summary, risk } }
    }
    if (spec.runs === 'renderer') return { kind: 'ui', pending: { call, name: spec.name, action: spec.name, risk: spec.risk }, args }
    return { kind: 'result', value: await execute(conv, spec, args) }
  }

  const handleCall = async (conv: Conversation, call: AiToolCall): Promise<CallOutcome> => {
    const args = call.args ?? {}
    switch (call.name) {
      case 'read': {
        const scope = asString(args.scope)
        if (RENDERER_SCOPES[scope]) return { kind: 'ui', pending: { call, name: `read:${scope}`, action: `read:${scope}`, risk: 'read' }, args }
        try {
          emit(conv.id, '', false, tr('Reading…'))
          return { kind: 'result', value: await readScope(args as unknown as ReadParams, envFor(conv)) }
        } catch (err) {
          return { kind: 'result', value: { ok: false, error: errorMessage(err) } }
        }
      }
      case 'describe':
        return { kind: 'result', value: describeAction(asString(args.action)) }
      case 'app_overview':
        return { kind: 'result', value: overview(asString(args.domain) || undefined) }
      case 'act':
        return actCall(conv, call, asString(args.action), args.args, args.explicit === true)
      default:
        /*
         * A tool called by an action's name. The tools before the catalog were
         * used only when the operator asked outright, so those keep that
         * standing; any other name goes through the same gate as `act`.
         */
        return actCall(conv, call, call.name, args, Object.prototype.hasOwnProperty.call(ALIASES, call.name))
    }
  }

  /* ------------------------------------------------------------- replies */

  const drain = (conv: Conversation, text: string, actions: AssistantUiCall[] = [], confirm: AssistantConfirm | null = null): AssistantReply => {
    const effects = conv.turn.effects.splice(0).map((e) => ({ name: e.name, args: e.args }))
    const log = conv.turn.log.splice(0)
    return { text, actions: [...effects, ...actions], ...(log.length ? { log } : {}), ...(confirm ? { confirm } : {}) }
  }

  /**
   * Puts held actions to the operator. The card is the question, so the
   * model's words from that round are not shown with it: written before the
   * operator answered, they often say "Done." about something not yet done.
   */
  const holdForOperator = (conv: Conversation, calls: Held[]): AssistantReply => {
    conv.held = { id: makeId(), calls }
    return drain(conv, '', [], { id: conv.held.id, items: calls.map((h) => ({ action: h.spec.name, summary: h.summary, risk: h.risk })) })
  }

  const toolMessage = (call: AiToolCall, value: unknown): AiMessage => ({ role: 'tool', name: call.name, toolCallId: call.id, content: stringify(value) })

  /* -------------------------------------------------------------- loop */

  const uniqueCalls = (conv: Conversation, calls: AiToolCall[]): AiToolCall[] =>
    calls.map((call) => {
      let id = call.id || `call_${makeId()}`
      if (conv.usedIds.has(id)) id = `${id}_${makeId()}`
      conv.usedIds.add(id)
      return { ...call, id }
    })

  const run = async (conversationId: string, conv: Conversation): Promise<AssistantReply> => {
    const chosen = deps.defaults()
    for (;;) {
      if (conv.turn.stopped) return drain(conv, tr('Stopped.'))
      if (conv.turn.rounds >= MAX_ROUNDS || Date.now() - conv.turn.startedAt > TIME_BUDGET_MS) {
        return drain(
          conv,
          conv.turn.lastText
            ? `${conv.turn.lastText}\n\n${tr('That took more steps than I can take in one go; ask me to carry on.')}`
            : tr('That took more steps than I can take in one go. Ask me to carry on, or for one part at a time.')
        )
      }
      conv.turn.rounds += 1
      conv.messages = orderResults(conv.messages)
      const res = await deps.complete({
        provider: chosen.provider,
        model: chosen.model,
        temperature: 0.2,
        maxTokens: MAX_TOKENS,
        tools: META_TOOLS,
        messages: [systemMessage(conv.context), ...compact(conv.messages)],
        signalId: `assistant:${conversationId}`
      })
      if (conv.turn.stopped) return drain(conv, tr('Stopped.'))

      const calls = uniqueCalls(conv, res.toolCalls)
      conv.messages.push({
        role: 'assistant',
        content: res.text,
        ...(calls.length ? { toolCalls: calls } : {}),
        ...(res.verbatim ? { verbatim: res.verbatim } : {})
      })
      conv.updatedAt = Date.now()

      if (!calls.length) return drain(conv, res.text || conv.turn.lastText || tr('Done.'))
      if (res.text) {
        conv.turn.lastText = res.text
        emit(conversationId, res.text, false)
      }

      const ui: AssistantUiCall[] = []
      const held: Held[] = []
      for (const call of calls) {
        // Stop means the rest of this round too: a live show_slide behind a save must not still go up.
        if (conv.turn.stopped) break
        const outcome = await handleCall(conv, call)
        if (outcome.kind === 'result') conv.messages.push(toolMessage(call, outcome.value))
        else if (outcome.kind === 'ui') {
          conv.pendingUi.push(outcome.pending)
          ui.push({ id: call.id, name: outcome.pending.name, args: outcome.args })
        } else held.push(outcome.held)
      }
      if (conv.turn.stopped) return stopped(conv)

      if (ui.length) {
        conv.deferred = held
        return drain(conv, res.text, ui)
      }
      if (held.length) return holdForOperator(conv, held)
    }
  }

  const guarded = async (conversationId: string, conv: Conversation, work: () => Promise<AssistantReply>): Promise<AssistantReply> => {
    try {
      const reply = await work()
      conv.messages = trimHistory(conv.messages)
      return reply
    } catch (error) {
      if (isCancelled(error) || conv.turn.stopped) return stopped(conv)
      const message = errorMessage(error)
      ctx.toast('error', tr('Assistant: {reason}', { reason: message }))
      // Close every call still open so the next request starts from history a provider accepts.
      settleOpen(conv, 'Not done: the request failed.')
      conv.messages = trimHistory(conv.messages)
      return drain(conv, tr('I could not finish that. {reason}', { reason: message }))
    } finally {
      emit(conversationId, '', true)
    }
  }

  /** Stopped mid-round: the calls it did not get to are answered as not done, and nothing more runs. */
  const stopped = (conv: Conversation): AssistantReply => {
    settleOpen(conv, 'Stopped by the operator.')
    return drain(conv, tr('Stopped.'))
  }

  /** Gives every call still waiting an answer, so the history stays one a provider accepts. */
  const settleOpen = (conv: Conversation, why: string): void => {
    for (const p of conv.pendingUi) conv.messages.push(toolMessage(p.call, { ok: false, error: why }))
    conv.pendingUi = []
    for (const h of [...conv.deferred, ...(conv.held?.calls ?? [])]) conv.messages.push(toolMessage(h.call, { ok: false, cancelled: true, error: why }))
    conv.deferred = []
    conv.held = null
    // An assistant turn whose calls got no answer at all (stopped mid-round) is answered too.
    const last = [...conv.messages].reverse().find((m) => m.role === 'assistant')
    if (last?.toolCalls?.length) {
      const answered = new Set(conv.messages.filter((m) => m.role === 'tool').map((m) => m.toolCallId))
      for (const call of last.toolCalls) if (!answered.has(call.id)) conv.messages.push(toolMessage(call, { ok: false, error: why }))
    }
  }

  /* --------------------------------------------------------------- api */

  const evict = (): void => {
    if (conversations.size <= MAX_CONVERSATIONS) return
    const oldest = [...conversations.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)
    for (const [id] of oldest.slice(0, conversations.size - MAX_CONVERSATIONS)) conversations.delete(id)
  }

  const conversationFor = (id: string): Conversation => {
    let conv = conversations.get(id)
    if (!conv) {
      conv = {
        id,
        messages: [],
        pendingUi: [],
        deferred: [],
        held: null,
        context: '{}',
        scope: { attachments: [], stock: new Map(), files: new Set() },
        turn: newTurn(),
        usedIds: new Set(),
        lastQuestion: '',
        said: [],
        asked: false,
        answering: false,
        updatedAt: Date.now()
      }
      conversations.set(id, conv)
      evict()
    }
    return conv
  }

  const ask = async (prompt: string, context: Record<string, unknown>, conversationId: string): Promise<AssistantReply> => {
    const id = typeof conversationId === 'string' && conversationId ? conversationId : 'default'
    const question = typeof prompt === 'string' ? prompt.trim() : ''
    if (!question) return { text: tr('What would you like me to do?'), actions: [] }

    // A secret never reaches the model or the history, connected or not.
    const kept = redactSecrets(question)
    const masked = kept.found.length ? redactSecrets(question, () => '••••').text : undefined
    if (!deps.configured()) return { ...notConnected(), ...(masked ? { redacted: masked } : {}) }

    const conv = conversationFor(id)
    settleOpen(conv, 'Not done: the operator moved on to something else.')
    conv.turn = newTurn()

    const ctxRecord = asRecord(context) ?? {}
    const attachedIds = asArray(ctxRecord.attachments).map((a) => asString(a)).filter(Boolean)
    // The open entry is for the actions; the model has the open item and playlist by name.
    const { attachments: _drop, openEntry, ...windowState } = ctxRecord
    const openItemId = asString(asRecord(windowState.activeItem)?.id)
    const openPlaylistId = asString(asRecord(windowState.openPlaylist)?.id)
    conv.open =
      openItemId && openPlaylistId && typeof openEntry === 'number' && openEntry >= 0
        ? { itemId: openItemId, playlistId: openPlaylistId, at: openEntry }
        : undefined
    conv.context = await describeContext(windowState, conv.scope)

    let content = kept.text
    const fresh = conv.scope.attachments.filter((a) => attachedIds.includes(a.id))
    if (fresh.length) content += `\n\n[Attached with this message: ${fresh.map(attachmentLine).join('; ')}]`
    if (kept.found.length) {
      const first = kept.found[0]
      content += `\n\n[AutoSermon: the operator typed ${first.what} into the chat. It was removed and not kept. Settings › ${SETTINGS_PAGE_NAME[first.page]} has been opened for them; tell them to enter it there, and never ask for it in the chat.]`
      conv.turn.effects.push({ name: 'open_settings', args: { page: first.page } })
      conv.turn.log.push({ action: 'open_settings', summary: tr('Opened Settings → {page}', { page: SETTINGS_PAGE_LABEL[first.page] }), ok: true, risk: 'read', link: { label: trx('verb', 'Open'), target: { kind: 'settings', page: first.page } } })
    }
    conv.lastQuestion = kept.text
    // What they said is what a decision must be found in; an answer to an action's question decides as it stands.
    conv.answering = conv.asked
    conv.asked = false
    conv.said = [...conv.said, kept.text].slice(-SAID_KEPT)
    conv.messages.push({ role: 'user', content })
    conv.messages = trimHistory(conv.messages)

    const reply = await guarded(id, conv, () => run(id, conv))
    return masked ? { ...reply, redacted: masked } : reply
  }

  const submitResults = async (conversationId: string, results: AiToolResult[]): Promise<AssistantReply> => {
    const conv = conversations.get(conversationId || 'default')
    if (!conv) return { text: tr('That conversation has closed. Ask again.'), actions: [] }
    if (!deps.configured()) return notConnected()
    const pending = conv.pendingUi
    conv.pendingUi = []
    if (!pending.length) return { text: '', actions: [] }

    const reported = asArray(results).map((r) => asRecord(r)).filter((r): r is Record<string, unknown> => r !== null)
    for (const p of pending) {
      const match = reported.find((r) => asString(r.id) === p.call.id) ?? reported.find((r) => asString(r.name) === p.name)
      const ok = match ? match.ok !== false : false
      const result = asRecord(match?.result) ?? (match?.result !== undefined ? { value: match.result } : {})
      const summary = asString(result.summary)
      // A window change that can be undone says how.
      const undoInfo = asRecord(result.undo)
      if (ok && undoInfo && asString(undoInfo.path)) {
        undo.begin(p.action, conv.turn.key)
        undo.remember({ kind: 'settings', id: asString(undoInfo.path), before: undoInfo.before ?? null })
        await undo.seal(ctx)
        undo.end(summary || p.action)
      }
      if (p.risk !== 'read' && (summary || !ok)) {
        conv.turn.log.push({ action: p.action, summary:
            summary ||
            (match?.error
              ? tr('Failed: {reason}', { reason: asString(match.error) })
              : tr('Failed')), ok, risk: p.risk })
      }
      if (summary) emit(conversationId, '', false, summary)
      const { undo: _u, ...forModel } = result
      conv.messages.push(
        toolMessage(
          p.call,
          match ? (ok ? { ok: true, ...forModel } : { ok: false, error: asString(match.error) || 'It could not be done in the window.' }) : { ok: false, error: 'The window did not answer.' }
        )
      )
    }
    conv.messages = trimHistory(conv.messages)
    if (conv.turn.stopped) return guarded(conversationId, conv, async () => stopped(conv))
    if (conv.deferred.length) {
      const held = conv.deferred
      conv.deferred = []
      return guarded(conversationId, conv, async () => holdForOperator(conv, held))
    }
    return guarded(conversationId, conv, () => run(conversationId, conv))
  }

  const confirm = async (conversationId: string, confirmationId: string, accepted: boolean): Promise<AssistantReply> => {
    const conv = conversations.get(typeof conversationId === 'string' && conversationId ? conversationId : 'default')
    if (!conv || !conv.held || conv.held.id !== confirmationId) return { text: tr('Nothing is waiting for an answer.'), actions: [] }
    if (!deps.configured()) return notConnected()
    const held = conv.held.calls
    conv.held = null
    // The operator's answer starts the clock again: the work before it was theirs to read.
    conv.turn = { ...newTurn(), key: conv.turn.key }
    const ui: AssistantUiCall[] = []
    for (const h of held) {
      // A Stop pressed while the first of them runs keeps the rest from running; stopped() answers them.
      if (conv.turn.stopped) break
      if (accepted !== true) {
        conv.turn.log.push({ action: h.spec.name, summary: tr('Cancelled: {summary}', { summary: h.summary }), ok: false, risk: h.spec.risk })
        conv.messages.push(toolMessage(h.call, { ok: false, cancelled: true, error: 'The operator cancelled this. Do not do it again unless they ask.' }))
        continue
      }
      if (h.spec.runs === 'renderer') {
        conv.pendingUi.push({ call: h.call, name: h.spec.name, action: h.spec.name, risk: h.spec.risk })
        ui.push({ id: h.call.id, name: h.spec.name, args: h.args })
        continue
      }
      conv.messages.push(toolMessage(h.call, await execute(conv, h.spec, h.args)))
    }
    if (conv.turn.stopped) return guarded(conversationId, conv, async () => stopped(conv))
    if (ui.length) return guarded(conversationId, conv, async () => drain(conv, '', ui))
    return guarded(conversationId, conv, () => run(conversationId, conv))
  }

  const attach = async (conversationId: string, paths: string[]): Promise<AssistantAttachment[]> => {
    const id = typeof conversationId === 'string' && conversationId ? conversationId : 'default'
    return intakeAttachments(ctx, conversationFor(id).scope, paths)
  }

  const stop = (conversationId: string): void => {
    const conv = conversations.get(typeof conversationId === 'string' && conversationId ? conversationId : 'default')
    if (conv) conv.turn.stopped = true
    cancelSignal(`assistant:${conversationId}`)
  }

  return {
    ask,
    submitResults,
    confirm,
    attach,
    stop,
    reset: (conversationId) => void conversations.delete(conversationId),
    undo,
    dispose: () => {
      conversations.clear()
      undo.clear()
    }
  }
}
