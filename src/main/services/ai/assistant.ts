/**
 * The Global Assistant: tool definitions plus the agent loop behind
 * `ai:assistant` / `ai:assistantResult`.
 *
 * Tools split two ways. Anything the main process can answer on its own —
 * scripture lookups for grounding, proofreading, settings, library edits —
 * runs here and is fed straight back into the loop as a tool result. Anything
 * that changes what the operator or the congregation sees is returned as an
 * `action` for the renderer to run against the live store.
 */
import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiMessage,
  AiProviderId,
  AiToolCall,
  AiToolResult,
  ServiceItem,
  Slide
} from '@shared/types'
import type { ServiceContext } from '../../context'
import { NO_PROVIDER, asArray, asNumber, asRecord, asString, errorMessage, isCancelled } from './providers'
import { toDrafts, toSessions, type SlideDraft } from './slides'
import { themeNewSlides } from '@shared/theming'

export interface AssistantAction {
  name: string
  args: Record<string, unknown>
}

export interface AssistantReply {
  text: string
  actions: AssistantAction[]
}

export interface AssistantDeps {
  ctx: ServiceContext
  complete: (req: AiCompletionRequest) => Promise<AiCompletionResponse>
  defaults: () => { provider: AiProviderId; model: string }
  configured: () => boolean
  proofread: (text: string) => Promise<{ text: string; changes: string[] }>
  buildSlides: (drafts: SlideDraft[]) => Slide[]
}

export interface Assistant {
  ask: (prompt: string, context: Record<string, unknown>, conversationId: string) => Promise<AssistantReply>
  submitResults: (conversationId: string, results: AiToolResult[]) => Promise<AssistantReply>
  reset: (conversationId: string) => void
  dispose: () => void
}

/* ------------------------------------------------------------- tools */

interface ToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
}

const SCREENS = ['service', 'verses', 'timer', 'recorder', 'settings'] as const

const SLIDE_ARRAY = {
  type: 'array',
  description: 'The slides in presentation order.',
  items: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Body text of the slide; newlines are line breaks.' },
      group: { type: 'string', description: 'Song section such as "Verse 1" or "Chorus".' },
      title: { type: 'string', description: 'Short label shown under the thumbnail.' }
    },
    required: ['text']
  }
}

export const TOOLS: ToolSpec[] = [
  {
    name: 'navigate',
    description:
      'Open one of the main AutoSermon screens by id: service (the Presentation tab: slides and playlists), verses (the Bible tab: scripture and transcript), timer (the Timer tab: schedule and countdown), recorder (the Recorder tab), settings.',
    parameters: {
      type: 'object',
      properties: { screen: { type: 'string', enum: [...SCREENS] } },
      required: ['screen']
    }
  },
  {
    name: 'create_slides',
    description:
      'Create a new presentation in the library from text and open it. Use this whenever the operator asks for slides to be made.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Name of the new presentation.' },
        slides: SLIDE_ARRAY
      },
      required: ['name', 'slides']
    }
  },
  {
    name: 'go_live',
    description:
      'Send a slide to the audience output. Omit itemId to use whatever is open. Only do this when the operator clearly wants something on the screen now.',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Library item id from the app context.' },
        slideIndex: { type: 'number', description: 'Zero-based slide index. Defaults to 0.' }
      }
    }
  },
  {
    name: 'clear_output',
    description: 'Clear the audience output so the screen shows nothing.',
    parameters: { type: 'object', properties: {} }
  },
  {
    name: 'set_timer',
    description: 'Set the countdown timer to a number of seconds and start it.',
    parameters: {
      type: 'object',
      properties: {
        seconds: { type: 'number', description: 'Countdown length in seconds.' },
        label: { type: 'string', description: 'Optional name for the countdown.' }
      },
      required: ['seconds']
    }
  },
  {
    name: 'search_scripture',
    description:
      'Look up verses by reference, phrase or topic. Returns the verse text so you can quote it or choose one to show.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A reference such as "John 3:16" or a phrase or topic.' },
        translation: { type: 'string', description: 'Translation id such as KJV. Defaults to the operator setting.' },
        limit: { type: 'number', description: 'How many results to return, 1-10.' }
      },
      required: ['query']
    }
  },
  {
    name: 'show_scripture',
    description: 'Put a scripture reference on the audience output.',
    parameters: {
      type: 'object',
      properties: { ref: { type: 'string', description: 'A reference such as "Romans 8:1-4".' } },
      required: ['ref']
    }
  },
  {
    name: 'update_schedule',
    description:
      'Replace the running order for the service. Send every session, in order, not just the changed ones.',
    parameters: {
      type: 'object',
      properties: {
        sessions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              start: { type: 'string', description: '24-hour clock start time, "HH:MM".' },
              durationMinutes: { type: 'number' },
              minister: { type: 'string' }
            },
            required: ['name']
          }
        }
      },
      required: ['sessions']
    }
  },
  {
    name: 'proofread',
    description:
      'Correct spelling, grammar and punctuation in a block of text without changing the voice or any quoted scripture. Returns the corrected text.',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text']
    }
  },
  {
    name: 'create_playlist',
    description: 'Create a service playlist, optionally filled with library items in order.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        itemIds: { type: 'array', items: { type: 'string' }, description: 'Library item ids, in service order.' },
        date: { type: 'string', description: 'Service date, YYYY-MM-DD.' }
      },
      required: ['name']
    }
  },
  {
    name: 'add_slides_to_item',
    description: 'Append slides to an existing library item.',
    parameters: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Library item id from the app context.' },
        slides: SLIDE_ARRAY
      },
      required: ['itemId', 'slides']
    }
  },
  {
    name: 'set_setting',
    description:
      'Change one AutoSermon setting. path is a dotted path such as "ui.theme" or "display.timer.show"; value is a JSON literal such as "dark", 12 or true.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        value: { type: 'string', description: 'JSON literal: "dark", 12, true, ["KJV"].' }
      },
      required: ['path', 'value']
    }
  }
]

/** Tools the renderer runs against the live store. */
const RENDERER_TOOLS: ReadonlySet<string> = new Set([
  'navigate',
  'create_slides',
  'go_live',
  'clear_output',
  'set_timer',
  'show_scripture',
  'update_schedule',
  'create_playlist'
])

/* -------------------------------------------------------- conversation */

interface Conversation {
  messages: AiMessage[]
  /** Renderer-side calls waiting on `ai:assistantResult`. */
  pending: AiToolCall[]
  context: string
  updatedAt: number
}

const MAX_TURNS = 30
const MAX_ROUNDS = 4
const MAX_CONVERSATIONS = 24
const MAX_TOOL_RESULT = 8000

const countUsers = (messages: AiMessage[]): number =>
  messages.reduce((total, message) => (message.role === 'user' ? total + 1 : total), 0)

/** Keeps the last 30 turns, never leaving an orphaned tool result at the front. */
const trimHistory = (messages: AiMessage[]): AiMessage[] => {
  let out = messages
  while (countUsers(out) > MAX_TURNS) {
    const nextTurn = out.findIndex((message, index) => index > 0 && message.role === 'user')
    if (nextTurn < 0) break
    out = out.slice(nextTurn)
  }
  while (out.length && (out[0].role === 'tool' || out[0].role === 'assistant')) out = out.slice(1)
  return out
}

const stringify = (value: unknown): string => {
  try {
    return JSON.stringify(value).slice(0, MAX_TOOL_RESULT)
  } catch {
    return '{"ok":false,"error":"result could not be serialised"}'
  }
}

/* ------------------------------------------------------------ factory */

export const createAssistant = (deps: AssistantDeps): Assistant => {
  const { ctx } = deps
  const conversations = new Map<string, Conversation>()

  const notConnected = (): AssistantReply => ({
    text: NO_PROVIDER,
    actions: [{ name: 'navigate', args: { screen: 'settings', page: 'ai' } }]
  })

  /* --------------------------------------------------- system prompt */

  const liveFacts = (): Record<string, unknown> => {
    const settings = ctx.settings()
    const facts: Record<string, unknown> = {
      defaultTranslation: settings.bible.defaultTranslation,
      availableScreens: [...SCREENS]
    }
    try {
      const program = ctx.services.program?.state()
      if (program) {
        facts.output = {
          live: program.live,
          blackout: program.blackout,
          showing: program.content?.type ?? null
        }
      }
    } catch {
      // A service that is still starting up simply contributes no facts.
    }
    try {
      const timer = ctx.services.timer?.state()
      if (timer) {
        facts.timer = {
          running: timer.running,
          mode: timer.mode,
          remainingSeconds: Math.round(timer.remaining)
        }
      }
    } catch {
      // Same.
    }
    return facts
  }

  const describeContext = (context: Record<string, unknown>): string => {
    const merged = { ...liveFacts(), ...context }
    try {
      const json = JSON.stringify(merged)
      return json.length > 6000 ? `${json.slice(0, 6000)}…(truncated)` : json
    } catch {
      return '{}'
    }
  }

  const systemPrompt = (context: string): string =>
    [
      'You are the AutoSermon Assistant. You run inside AutoSermon, the live production app open in front of the operator right now.',
      'AutoSermon drives the audience screen, scripture output, countdown timers, slide decks and recording for a church service, and the operator is usually working under time pressure during the service.',
      '',
      'Live app context (JSON, refreshed every turn):',
      context,
      '',
      'How to behave:',
      '- Prefer acting over explaining. If a tool does the thing, call the tool; never reply with a list of menus and buttons for the operator to click.',
      '- You may call several tools in one turn when they belong together.',
      '- search_scripture and proofread return their answers to you; use those results in your reply rather than describing them.',
      '- Use only ids that appear in the app context. Never invent a library item id.',
      '- go_live, show_scripture and clear_output change what the congregation sees. Use them when the operator asks for something on screen, and ask one short question first if the request is genuinely ambiguous.',
      '- Reply in one or two short sentences, in the past tense, saying what you did.',
      '- If you cannot do something, say so plainly in one sentence and suggest the nearest thing you can do.'
    ].join('\n')

  /* ------------------------------------------------------ main tools */

  const searchScripture = async (args: Record<string, unknown>): Promise<unknown> => {
    const bible = ctx.services.bible
    if (!bible) return { ok: false, error: 'The Bible service is not available.' }
    const query = asString(args.query).trim()
    if (!query) return { ok: false, error: 'query is required.' }

    const settings = ctx.settings()
    const translation = asString(args.translation).trim() || settings.bible.defaultTranslation
    const limit = Math.min(10, Math.max(1, Math.round(asNumber(args.limit) ?? 5)))

    try {
      const results = await bible.search({
        text: query,
        translation,
        mode: 'auto',
        threshold: settings.bible.threshold,
        limit
      })
      return {
        ok: true,
        translation,
        results: results.slice(0, limit).map((result) => ({
          ref: result.verse.ref,
          text: result.verse.text,
          score: Math.round(result.score),
          matchedBy: result.matchedBy
        }))
      }
    } catch (error) {
      return { ok: false, error: errorMessage(error) }
    }
  }

  const runProofread = async (args: Record<string, unknown>): Promise<unknown> => {
    const text = asString(args.text)
    if (!text.trim()) return { ok: false, error: 'text is required.' }
    const result = await deps.proofread(text)
    return { ok: true, text: result.text, changes: result.changes }
  }

  // Anything under these paths is either a secret or too easy to break by
  // accident, so it stays in the operator's hands.
  const BLOCKED_SETTINGS = [
    /^account\b/,
    /^ai\.providers\b/,
    /^network\.api\b/,
    /^network\.remoteMedia\b/,
    /^network\.remote\b/,
    /^version\b/
  ]

  const setSetting = async (args: Record<string, unknown>): Promise<unknown> => {
    const path = asString(args.path).trim()
    if (!path || !/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/.test(path)) {
      return { ok: false, error: 'path must be a dotted settings path such as "ui.theme".' }
    }
    if (BLOCKED_SETTINGS.some((blocked) => blocked.test(path))) {
      return { ok: false, error: 'That setting has to be changed by hand in Settings.' }
    }

    const raw = args.value
    let value: unknown = raw
    if (typeof raw === 'string') {
      try {
        value = JSON.parse(raw) as unknown
      } catch {
        value = raw
      }
    }

    const patch = path
      .split('.')
      .reverse()
      .reduce<unknown>((nested, key) => ({ [key]: nested }), value)

    try {
      await ctx.patchSettings(patch)
      return { ok: true, path, value }
    } catch (error) {
      return { ok: false, error: errorMessage(error) }
    }
  }

  const addSlidesToItem = async (args: Record<string, unknown>): Promise<unknown> => {
    const library = ctx.services.library
    if (!library) return { ok: false, error: 'The library is not available.' }
    const itemId = asString(args.itemId).trim()
    const item: ServiceItem | undefined = library.getItem(itemId)
    if (!item) return { ok: false, error: `There is no library item with id ${itemId || '(empty)'}.` }

    const drafts = toDrafts(args.slides)
    if (!drafts.length) return { ok: false, error: 'slides must contain at least one slide with text.' }

    try {
      // New slides of this item, so in its theme like any other made in it.
      const theme = item.themeId ? library.getTheme(item.themeId) : undefined
      const built = themeNewSlides(deps.buildSlides(drafts), theme)
      const updated: ServiceItem = {
        ...item,
        slides: [...item.slides, ...built],
        updatedAt: Date.now()
      }
      await library.saveItem(updated)
      return { ok: true, itemId, added: built.length, total: updated.slides.length }
    } catch (error) {
      return { ok: false, error: errorMessage(error) }
    }
  }

  const runMainTool = async (call: AiToolCall): Promise<unknown> => {
    switch (call.name) {
      case 'search_scripture':
        return await searchScripture(call.args)
      case 'proofread':
        return await runProofread(call.args)
      case 'set_setting':
        return await setSetting(call.args)
      case 'add_slides_to_item':
        return await addSlidesToItem(call.args)
      default:
        return { ok: false, error: `${call.name} is not a tool AutoSermon knows.` }
    }
  }

  /** add_slides_to_item only reaches the renderer if the library is missing. */
  const runsInMain = (name: string): boolean => {
    if (name === 'add_slides_to_item') return Boolean(ctx.services.library)
    return !RENDERER_TOOLS.has(name)
  }

  /* -------------------------------------------- renderer-side actions */

  const materialize = (call: AiToolCall): AssistantAction => {
    const args = call.args ?? {}
    switch (call.name) {
      case 'navigate': {
        const screen = asString(args.screen).trim()
        return {
          name: 'navigate',
          args: { screen: (SCREENS as readonly string[]).includes(screen) ? screen : 'service' }
        }
      }
      case 'create_slides': {
        const drafts = toDrafts(args.slides)
        return {
          name: 'create_slides',
          args: {
            name: asString(args.name).trim() || 'AI slides',
            slides: deps.buildSlides(drafts)
          }
        }
      }
      case 'go_live': {
        const itemId = asString(args.itemId).trim()
        const index = asNumber(args.slideIndex)
        return {
          name: 'go_live',
          args: {
            ...(itemId ? { itemId } : {}),
            slideIndex: index !== null && index >= 0 ? Math.round(index) : 0
          }
        }
      }
      case 'set_timer': {
        const seconds = asNumber(args.seconds) ?? 300
        const label = asString(args.label).trim()
        return {
          name: 'set_timer',
          args: { seconds: Math.max(1, Math.round(seconds)), ...(label ? { label } : {}) }
        }
      }
      case 'show_scripture':
        return { name: 'show_scripture', args: { ref: asString(args.ref).trim() } }
      case 'update_schedule':
        return { name: 'update_schedule', args: { sessions: toSessions(asArray(args.sessions)) } }
      case 'create_playlist': {
        const date = asString(args.date).trim()
        return {
          name: 'create_playlist',
          args: {
            name: asString(args.name).trim() || 'New service',
            itemIds: asArray(args.itemIds).map((id) => asString(id)).filter(Boolean),
            ...(date ? { date } : {})
          }
        }
      }
      case 'clear_output':
      default:
        return { name: call.name, args }
    }
  }

  const summarize = (calls: AiToolCall[]): string => {
    const names = calls.map((call) => call.name.replace(/_/g, ' '))
    return names.length === 1 ? `Done — ${names[0]}.` : `Done — ${names.join(', ')}.`
  }

  /* --------------------------------------------------------- the loop */

  const emitProgress = (conversationId: string, delta: string, done: boolean): void => {
    ctx.emit({ type: 'assistant:stream', id: conversationId, delta, done })
  }

  const run = async (
    conversationId: string,
    conversation: Conversation
  ): Promise<AssistantReply> => {
    const chosen = deps.defaults()
    let lastText = ''

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const res = await deps.complete({
        provider: chosen.provider,
        model: chosen.model,
        temperature: 0.2,
        maxTokens: 1200,
        tools: TOOLS,
        messages: [
          { role: 'system', content: systemPrompt(conversation.context) },
          ...conversation.messages
        ],
        signalId: `assistant:${conversationId}`
      })

      conversation.messages.push({
        role: 'assistant',
        content: res.text,
        ...(res.toolCalls.length ? { toolCalls: res.toolCalls } : {})
      })
      conversation.updatedAt = Date.now()

      if (!res.toolCalls.length) return { text: res.text || lastText, actions: [] }
      if (res.text) lastText = res.text

      const mainCalls = res.toolCalls.filter((call) => runsInMain(call.name))
      const uiCalls = res.toolCalls.filter((call) => !runsInMain(call.name))

      for (const call of mainCalls) {
        const result = await runMainTool(call)
        conversation.messages.push({
          role: 'tool',
          name: call.name,
          toolCallId: call.id,
          content: stringify(result)
        })
      }

      if (uiCalls.length) {
        conversation.pending = uiCalls
        return { text: res.text || summarize(uiCalls), actions: uiCalls.map(materialize) }
      }

      // Only main-side tools ran: report progress and let the model continue.
      if (res.text) emitProgress(conversationId, res.text, false)
    }

    return {
      text:
        lastText ||
        'That needed more steps than I can take in one go. Try asking for one piece of it at a time.',
      actions: []
    }
  }

  const guarded = async (
    conversationId: string,
    conversation: Conversation
  ): Promise<AssistantReply> => {
    try {
      const reply = await run(conversationId, conversation)
      conversation.messages = trimHistory(conversation.messages)
      return reply
    } catch (error) {
      if (isCancelled(error)) return { text: 'Stopped.', actions: [] }
      const message = errorMessage(error)
      ctx.toast('error', `Assistant: ${message}`)
      // Drop the dangling turn so the next question starts from clean history.
      conversation.messages = trimHistory(
        conversation.messages.filter((message_) => message_.role !== 'tool')
      )
      conversation.pending = []
      return { text: `I could not finish that. ${message}`, actions: [] }
    } finally {
      emitProgress(conversationId, '', true)
    }
  }

  /* ------------------------------------------------------------- api */

  const evict = (): void => {
    if (conversations.size <= MAX_CONVERSATIONS) return
    const oldest = [...conversations.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)
    for (const [id] of oldest.slice(0, conversations.size - MAX_CONVERSATIONS)) {
      conversations.delete(id)
    }
  }

  /**
   * Renderer-side calls are fire-and-forget unless the UI reports back, so any
   * still-open call is closed off before the next turn: a provider will reject
   * history that has tool calls with no matching results.
   */
  const settlePending = (conversation: Conversation): void => {
    for (const call of conversation.pending) {
      conversation.messages.push({
        role: 'tool',
        name: call.name,
        toolCallId: call.id,
        content: stringify({ ok: true, note: 'Dispatched to the AutoSermon interface.' })
      })
    }
    conversation.pending = []
  }

  const ask = async (
    prompt: string,
    context: Record<string, unknown>,
    conversationId: string
  ): Promise<AssistantReply> => {
    const id = conversationId || 'default'
    const question = (prompt ?? '').trim()
    if (!question) return { text: 'What would you like me to do?', actions: [] }
    if (!deps.configured()) return notConnected()

    let conversation = conversations.get(id)
    if (!conversation) {
      conversation = { messages: [], pending: [], context: '{}', updatedAt: Date.now() }
      conversations.set(id, conversation)
      evict()
    }

    settlePending(conversation)
    conversation.context = describeContext(context ?? {})
    conversation.messages.push({ role: 'user', content: question })
    conversation.messages = trimHistory(conversation.messages)

    return await guarded(id, conversation)
  }

  const submitResults = async (
    conversationId: string,
    results: AiToolResult[]
  ): Promise<AssistantReply> => {
    const conversation = conversations.get(conversationId || 'default')
    if (!conversation) {
      return { text: 'That conversation has closed. Ask me again and I will pick it up.', actions: [] }
    }
    if (!deps.configured()) return notConnected()

    const pending = conversation.pending
    conversation.pending = []
    if (!pending.length) {
      return { text: 'There was nothing waiting on the app, so there is nothing to add.', actions: [] }
    }

    const reported = asArray(results)
      .map((entry) => asRecord(entry))
      .filter((entry): entry is Record<string, unknown> => entry !== null)

    for (const call of pending) {
      const match =
        reported.find((entry) => asString(entry.id) === call.id) ??
        reported.find((entry) => asString(entry.name) === call.name)
      conversation.messages.push({
        role: 'tool',
        name: call.name,
        toolCallId: call.id,
        content: stringify(
          match
            ? { ok: match.ok !== false, result: match.result, error: match.error }
            : { ok: true, note: 'Dispatched to the AutoSermon interface.' }
        )
      })
    }

    conversation.messages = trimHistory(conversation.messages)
    return await guarded(conversationId || 'default', conversation)
  }

  const reset = (conversationId: string): void => {
    conversations.delete(conversationId)
  }

  const dispose = (): void => {
    conversations.clear()
  }

  return { ask, submitResults, reset, dispose }
}
