/**
 * The AI service.
 *
 * Everything model-shaped in AutoSermon funnels through here: the provider
 * registry (`providers.ts` and its six dialects), the slide/proofread/OCR
 * tools (`slides.ts`) and the Global Assistant agent loop (`assistant.ts`).
 * This file owns none of that logic — it resolves keys and endpoints, hands
 * the pieces to each other in dependency order, and publishes the IPC surface.
 *
 * Two rules shape the design:
 *  - Nothing here may block a Sunday morning. A provider that is down, a
 *    missing key or a laptop with no internet produces a typed result and a
 *    toast, never an unhandled rejection.
 *  - `ctx.services.ai` is synchronous by contract (`defaults`, `configured`),
 *    but keys live behind an async secrets store. So the async answers are
 *    cached and refreshed opportunistically; `settings.ai.providers[id].hasKey`
 *    is the authoritative fast path, and the cache only ever adds providers
 *    that a key was actually found for (an env var, say).
 */
import { tr, trn } from '../../../shared/i18n'
import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiModelInfo,
  AiProviderId,
  AiProviderInfo,
  AiReach,
  AiToolResult,
  Id,
  Session,
  Slide
} from '@shared/types'
import { CLOUD_AI_LIVE } from '@shared/cloud'
import { pickAiProvider } from '@shared/ai-choice'
import { CLOUD_INACTIVE } from '@shared/entitlements'
import { makeId } from '@shared/defaults'
import type { ServiceContext, ServiceModule } from '../../context'
import { log } from '../../log'
import { createAssistant, type Assistant } from './assistant'
import { pingOllama } from './ollama'
import {
  AiError,
  CLOUD_NOT_CONNECTED,
  CLOUD_UNREACHABLE,
  DEFAULT_MODELS,
  hasEnvKey,
  KEYLESS_PROVIDERS,
  PROVIDER_IDS,
  PROVIDER_LABELS,
  baseUrlFor,
  cancelAllSignals,
  cancelSignal,
  errorMessage,
  getProvider,
  imagePart,
  isCancelled,
  leaseSignal,
  missingKeyError,
  noProviderError,
  pickVisionModel,
  readKey
} from './providers'
import { recapSlides } from './recap'
import { createSlideTools, type SlideTools } from './slides'

/** How long a model list stays fresh before the next fetch goes to the wire. */
const MODEL_CACHE_MS = 5 * 60_000
/** Ollama is a local process; its reachability changes often and probes fast. */
const OLLAMA_PROBE_MS = 20_000

interface ModelCacheEntry {
  at: number
  models: AiModelInfo[]
  error?: string
}

/* ------------------------------------------------------------------ state */

let ctxRef: ServiceContext | null = null
let tools: SlideTools | null = null
let assistant: Assistant | null = null

const modelCache = new Map<AiProviderId, ModelCacheEntry>()
/** Providers a key was actually found for, including keys that live in env. */
const keyed = new Set<AiProviderId>()
let ollamaReachable = false
let ollamaProbedAt = 0
let probing: Promise<void> | null = null
let stopWatchingOllama: (() => void) | null = null

const ctxOrThrow = (): ServiceContext => {
  if (!ctxRef) throw new Error(tr('The AI service is not registered yet.'))
  return ctxRef
}

/* ------------------------------------------------------- configured state */

/** Fast, synchronous view of whether a provider can be used right now. */
const isConfigured = (provider: AiProviderId): boolean => {
  if (provider === 'ollama') return ollamaReachable
  if (provider === 'cloud') {
    // Never while Cloud AI is not live, whatever the account says: a paid
    // plan would otherwise make it the fallback and every request would fail.
    if (!CLOUD_AI_LIVE) return false
    // Usable exactly when the account is signed in on a live subscription.
    const account = ctxRef?.services.account?.state()
    return Boolean(account?.signedIn && account.active)
  }
  if (keyed.has(provider)) return true
  // An env-var key is readable synchronously, so it counts immediately rather
  // than only after some async path has happened to resolve it.
  if (hasEnvKey(provider)) return true
  const config = ctxRef?.settings().ai.providers[provider]
  return config?.hasKey === true
}

const configured = (): boolean => PROVIDER_IDS.some(isConfigured)

/** Remembers the outcome of an actual key lookup so `configured()` can see it. */
const noteKey = (provider: AiProviderId, key: string | null): void => {
  if (key) keyed.add(provider)
  else keyed.delete(provider)
}

const resolveKey = async (provider: AiProviderId): Promise<string | null> => {
  // AutoSermon Cloud is not a BYO-key provider: it rides the signed-in
  // account's subscription, so its "key" is a short-lived account bearer.
  if (provider === 'cloud') {
    if (!CLOUD_AI_LIVE) return null
    const token = (await ctxRef?.services.account?.token()) ?? null
    noteKey('cloud', token)
    return token
  }
  const key = await readKey(ctxOrThrow(), provider)
  if (!KEYLESS_PROVIDERS.has(provider)) noteKey(provider, key)
  return key
}

const probeOllama = async (force = false): Promise<boolean> => {
  if (!force && Date.now() - ollamaProbedAt < OLLAMA_PROBE_MS) return ollamaReachable
  ollamaProbedAt = Date.now()
  try {
    ollamaReachable = await pingOllama(baseUrlFor(ctxOrThrow(), 'ollama'))
  } catch {
    ollamaReachable = false
  }
  return ollamaReachable
}

/**
 * Refreshes the whole `configured()` picture. Cheap for the hosted providers
 * (a keychain read each) and bounded for Ollama (a 1.5s probe), and coalesced
 * so a burst of calls costs one pass.
 */
const refreshConfigured = async (): Promise<void> => {
  if (probing) return probing
  probing = (async (): Promise<void> => {
    for (const provider of PROVIDER_IDS) {
      if (KEYLESS_PROVIDERS.has(provider)) continue
      try {
        noteKey(provider, await readKey(ctxOrThrow(), provider))
      } catch {
        // A locked keychain leaves the settings flag as the answer.
      }
    }
    await probeOllama(true)
  })().finally(() => {
    probing = null
  })
  return probing
}

/* ----------------------------------------------------------- defaults */

const modelFor = (provider: AiProviderId): string => {
  const config = ctxRef?.settings().ai.providers[provider]
  const preferred = config?.defaultModel?.trim()
  if (preferred) return preferred
  const cached = modelCache.get(provider)?.models ?? []
  const known = cached.find((model) => model.id === DEFAULT_MODELS[provider])
  if (known) return known.id
  const usable = cached.find((model) => !model.embedding)
  return usable ? usable.id : DEFAULT_MODELS[provider]
}

/**
 * What `defaults()` answers with when nothing at all is connected.
 *
 * Callers need a provider id to put on a request, but no request goes out:
 * `complete()` refuses with "No AI provider is set up" whenever nothing is
 * connected, so this id is never named to the operator.
 */
const UNCONNECTED: AiProviderId = 'openai'

/**
 * The provider/model a caller gets when it does not pick one (`pickAiProvider`
 * in shared/ai-choice.ts): the operator's choice when that provider is usable,
 * otherwise the church's own connected provider, otherwise AutoSermon Cloud
 * when signed in and nothing else was chosen. '' means the operator has not
 * chosen one, which is how a fresh install starts.
 */
const defaults = (): { provider: AiProviderId; model: string } => {
  const settings = ctxRef?.settings()
  const chosen = settings?.ai.defaultProvider || null

  const picked = pickAiProvider(chosen, isConfigured)
  if (picked) return { provider: picked, model: modelFor(picked) }
  // Nothing usable. Answer with the operator's own choice so error messages
  // name the provider they expect to be using; with none, Cloud when the
  // account is signed in but its plan has lapsed, so the refusal says that.
  const account = ctxRef?.services.account?.state()
  const paused = CLOUD_AI_LIVE && account?.signedIn === true && !account.active
  const named = chosen && (chosen !== 'cloud' || CLOUD_AI_LIVE) ? chosen : paused ? 'cloud' : UNCONNECTED
  return { provider: named, model: modelFor(named) }
}

/* ----------------------------------------------------------- completion */

/** A newline, named so it survives being written into this file by tooling. */
const NEWLINE = String.fromCharCode(10)

/**
 * Whether the provider answered last time it was asked.
 *
 * Every caller that can degrade — online search, paraphrase re-ranking, AI
 * notes — falls back to the local index and carries on. That is the right
 * behaviour on a Sunday morning, but done silently it left the operator
 * reading offline results under a switch that said Online. This is what the
 * UI reads to say so.
 */
let reachState: AiReach = { ok: null, message: null, at: 0 }

export const aiReach = (): AiReach => reachState

const noteReach = (ok: boolean, message: string | null): void => {
  const changed = reachState.ok !== ok || reachState.message !== message
  reachState = { ok, message, at: Date.now() }
  if (changed) ctxRef?.emit({ type: 'ai:reach', reach: reachState })
}

/**
 * A failure that means "the provider could not be reached", as opposed to one
 * that means "the provider said no".
 *
 * A rejected request, a bad key or an exhausted quota all carry a status: the
 * network worked. Only a request that never got an answer clears reachability,
 * because only that one makes the results the operator is looking at come from
 * somewhere else.
 */
const isUnreachable = (err: unknown): boolean =>
  err instanceof AiError && !err.cancelled && err.status === null

const complete = async (req: AiCompletionRequest): Promise<AiCompletionResponse> => {
  const ctx = ctxOrThrow()
  const chosen = defaults()
  const provider = req.provider ?? chosen.provider
  const model = req.model?.trim() || (provider === chosen.provider ? chosen.model : modelFor(provider))

  if (!Array.isArray(req.messages) || req.messages.length === 0) {
    throw new Error(tr('An AI request needs at least one message.'))
  }

  /*
   * Nothing connected is one plain answer, whichever feature asked.
   *
   * The requested provider is checked first: an env-var key or an Ollama that
   * has just started counts even before the configured picture refreshes, and
   * a template pinned to a provider that is set up must not be refused
   * because the refresh has not run yet.
   */
  if (!isConfigured(provider) && !configured()) {
    await refreshConfigured().catch(() => undefined)
    if (!isConfigured(provider) && !configured()) {
      // Signed in on a lapsed plan: Cloud is there but paused, and saying
      // "sign in" to someone who is signed in would send them the wrong way.
      const account = ctx.services.account?.state()
      if (provider === 'cloud' && CLOUD_AI_LIVE && account?.signedIn && !account.active) {
        throw new AiError('cloud', CLOUD_INACTIVE)
      }
      throw noProviderError(provider)
    }
  }

  // Only our own hosted tier draws on the subscription. A church using its
  // own OpenAI key is spending its own money and is never gated or metered.
  if (provider === 'cloud' && !CLOUD_AI_LIVE) throw missingKeyError('cloud')
  if (provider === 'cloud') {
    // Signed in, paid up, credits left, and the plan feature if one is named.
    // Every plan has Cloud AI; credits are the ration, not the tier.
    const verdict = ctx.services.account?.cloudGate(req.feature)
    if (verdict && !verdict.allowed) throw new AiError('cloud', verdict.message)
  }

  const key = await resolveKey(provider)
  if (!key && provider === 'cloud') {
    // Signed in but no bearer means the refresh could not reach the gateway.
    const signedIn = ctx.services.account?.state().signedIn === true
    throw new AiError('cloud', signedIn ? CLOUD_UNREACHABLE : CLOUD_NOT_CONNECTED)
  }
  if (!key && !KEYLESS_PROVIDERS.has(provider)) throw missingKeyError(provider)

  // Anonymous requests still get an id so `dispose()` can abort them; named
  // ones keep the caller's id so `ai:cancel` can reach exactly this request.
  const signalId = req.signalId?.trim() || `ai:${makeId()}`
  const lease = leaseSignal(signalId)
  try {
    const res = await getProvider(provider).complete(
      { ...req, provider, model, signalId },
      key,
      baseUrlFor(ctx, provider),
      lease.signal
    )
    noteReach(true, null)
    if (provider === 'cloud' && res.credits) {
      // The gateway metered this request itself and says where the window
      // now stands; the local view takes its number rather than adding one.
      ctx.services.account?.syncCredits(res.credits.used)
    }
    return res
  } catch (err) {
    if (isUnreachable(err)) noteReach(false, err instanceof Error ? err.message : String(err))
    throw err
  } finally {
    lease.release()
  }
}

/* --------------------------------------------------------------- models */

const fetchModels = async (provider: AiProviderId): Promise<ModelCacheEntry> => {
  const ctx = ctxOrThrow()
  try {
    const key = await resolveKey(provider)
    if (!key && !KEYLESS_PROVIDERS.has(provider)) {
      const entry: ModelCacheEntry = { at: Date.now(), models: [], error: missingKeyError(provider).message }
      modelCache.set(provider, entry)
      return entry
    }
    const models = await getProvider(provider).listModels(key, baseUrlFor(ctx, provider))
    if (provider === 'ollama') {
      ollamaReachable = true
      ollamaProbedAt = Date.now()
    }
    const entry: ModelCacheEntry = { at: Date.now(), models }
    modelCache.set(provider, entry)
    return entry
  } catch (err) {
    if (provider === 'ollama') {
      ollamaReachable = false
      ollamaProbedAt = Date.now()
    }
    const entry: ModelCacheEntry = { at: Date.now(), models: [], error: errorMessage(err) }
    modelCache.set(provider, entry)
    return entry
  }
}

const listModels = async (provider: AiProviderId): Promise<AiModelInfo[]> => {
  const cached = modelCache.get(provider)
  if (cached && !cached.error && Date.now() - cached.at < MODEL_CACHE_MS) return cached.models
  const entry = await fetchModels(provider)
  if (entry.error && cached?.models.length) return cached.models
  return entry.models
}

const providerInfo = (provider: AiProviderId, entry?: ModelCacheEntry): AiProviderInfo => ({
  id: provider,
  name: PROVIDER_LABELS[provider],
  configured: isConfigured(provider),
  models: entry?.models ?? [],
  ...(entry?.error ? { error: entry.error } : {})
})

/* --------------------------------------------------------------- module */

const mod: ServiceModule = {
  name: 'ai',

  register(ctx: ServiceContext): void {
    ctxRef = ctx

    /*
     * A model list and a reachability answer belong to the server they came
     * from. Pointing Ollama somewhere else left both describing the old address
     * for minutes (lists are kept for five), so the page went on saying
     * "Connected" about a server that was no longer in use.
     */
    let ollamaUrl = ctx.settings().ai.providers.ollama?.baseUrl
    stopWatchingOllama = ctx.onSettingsChanged((next) => {
      const url = next.ai.providers.ollama?.baseUrl
      if (url === ollamaUrl) return
      ollamaUrl = url
      modelCache.delete('ollama')
      ollamaReachable = false
      ollamaProbedAt = 0
      void probeOllama(true)
    })

    // Slide tools first: the assistant borrows proofread and buildSlides.
    const slideTools = createSlideTools({ ctx, complete, defaults, configured, listModels })
    tools = slideTools

    assistant = createAssistant({
      ctx,
      complete,
      defaults,
      configured,
      proofread: (text) => slideTools.proofread(text)
    })

    /* ------------------------------------------------------ providers */

    ctx.handle('ai:providers', async (fresh?: boolean): Promise<AiProviderInfo[]> => {
      if (fresh === true) {
        // Refresh in Settings means "look again": a model pulled into Ollama a minute ago should show.
        modelCache.clear()
        ollamaProbedAt = 0
      }
      await refreshConfigured()
      // Only providers that can actually answer are put on the wire, so the
      // Settings panel never stalls on five dead endpoints.
      const wanted = PROVIDER_IDS.filter(isConfigured)
      await Promise.all(
        wanted.map(async (provider) => {
          const cached = modelCache.get(provider)
          if (cached && !cached.error && Date.now() - cached.at < MODEL_CACHE_MS) return
          await fetchModels(provider)
        })
      )
      return PROVIDER_IDS.map((provider) => providerInfo(provider, modelCache.get(provider)))
    })

    ctx.handle('ai:models', async (provider: AiProviderId): Promise<AiProviderInfo> => {
      if (!PROVIDER_IDS.includes(provider)) {
        return { id: provider, name: String(provider), configured: false, models: [], error: tr('Unknown provider.') }
      }
      if (provider === 'ollama') await probeOllama()
      const cached = modelCache.get(provider)
      // An empty list is not worth keeping: Retry asks again because it was empty.
      const fresh = cached && !cached.error && cached.models.length > 0 && Date.now() - cached.at < MODEL_CACHE_MS
      const entry = fresh ? cached : await fetchModels(provider)
      return providerInfo(provider, entry)
    })

    ctx.handle('ai:testProvider', async (provider: AiProviderId) => {
      if (!PROVIDER_IDS.includes(provider)) return { ok: false, error: tr('Unknown provider.'), models: 0 }
      modelCache.delete(provider)
      const entry = await fetchModels(provider)
      if (entry.error) {
        ctx.toast('error', `${PROVIDER_LABELS[provider]}: ${entry.error}`)
        return { ok: false, error: entry.error, models: entry.models.length }
      }
      if (entry.models.length === 0) {
        const error = tr('{provider} has no models available.', { provider: PROVIDER_LABELS[provider] })
        ctx.toast('warn', error)
        return { ok: false, error, models: 0 }
      }
      ctx.toast('success', trn(entry.models.length, '{provider} connected. {n} models available.', '{provider} connected. {n} models available.', { provider: PROVIDER_LABELS[provider] }))
      return { ok: true, models: entry.models.length }
    })

    /* ----------------------------------------------------- completion */

    ctx.handle('ai:complete', async (req: AiCompletionRequest): Promise<AiCompletionResponse> => {
      try {
        return await complete(req)
      } catch (err) {
        // A cancel is the operator's own doing; everything else is worth a
        // toast, because the caller usually cannot show one itself.
        if (!isCancelled(err)) ctx.toast('error', errorMessage(err))
        throw err instanceof Error ? err : new Error(errorMessage(err))
      }
    })

    ctx.handle('ai:reach', async (): Promise<AiReach> => reachState)

    ctx.handle('ai:cancel', async (signalId: string): Promise<void> => {
      if (!signalId) return
      cancelSignal(signalId)
    })

    /* ------------------------------------------------------ assistant */

    ctx.handle('ai:assistant', async (prompt: string, context: Record<string, unknown>, conversationId: string) => {
      if (!assistant) return { text: tr('The assistant is not available yet.'), actions: [] }
      if (!ctx.settings().ai.assistantEnabled) {
        return {
          text: tr('The assistant is turned off. Turn it on in Settings → AI providers.'),
          actions: [{ name: 'navigate', args: { screen: 'settings', page: 'ai' } }]
        }
      }
      return assistant.ask(prompt, context ?? {}, conversationId)
    })

    ctx.handle('ai:assistantResult', async (conversationId: string, results: AiToolResult[]) => {
      if (!assistant) return { text: tr('The assistant is not available yet.'), actions: [] }
      return assistant.submitResults(conversationId, Array.isArray(results) ? results : [])
    })

    ctx.handle('ai:assistantConfirm', async (conversationId: string, confirmationId: string, accepted: boolean) => {
      if (!assistant) return { text: tr('The assistant is not available yet.'), actions: [] }
      return assistant.confirm(String(conversationId ?? ''), String(confirmationId ?? ''), accepted === true)
    })

    ctx.handle('ai:assistantAttach', async (conversationId: string, paths: string[]) => {
      if (!assistant) return []
      return assistant.attach(String(conversationId ?? ''), Array.isArray(paths) ? paths : [])
    })

    ctx.handle('ai:assistantStop', async (conversationId: string) => {
      assistant?.stop(String(conversationId ?? ''))
    })

    /* ---------------------------------------------------- slide tools */

    ctx.handle('ai:slidesFromText', async (text: string, templateId: Id | null, hint?: string): Promise<Slide[]> => {
      if (!tools) return []
      try {
        return await tools.slidesFromText(text ?? '', templateId ?? null, hint)
      } catch (err) {
        if (!isCancelled(err)) ctx.toast('error', tr('Slides: {reason}', { reason: errorMessage(err) }))
        return []
      }
    })

    /*
     * The Pro tier's sermon recap.
     *
     * Composed from what the service already produced — the notes engine's
     * points and the detector's verses — so it works with or without a model.
     * The plan is checked here as well as in the UI: this runs on the
     * operator's own machine, so the greyed-out button is a courtesy and this
     * is the enforcement.
     */
    ctx.handle('ai:recapSlides', async (sessionId?: Id): Promise<Slide[]> => {
      /*
       * Gated exactly as the renderer's useAiEntitlement decides: the plan and
       * its credits apply only when AutoSermon Cloud would pay for the polish.
       * A recap on the church's own provider, or on none (it is composed from
       * the service's own points and verses), is theirs on every plan.
       */
      const onCloud = configured() && defaults().provider === 'cloud'
      if (onCloud) {
        const verdict = ctx.services.account?.cloudGate('recapSlides')
        if (verdict && !verdict.allowed) {
          ctx.toast('info', verdict.message)
          return []
        }
      }

      // A past transcript from history by id; the live one when none is named.
      const live = ctx.services.transcription?.currentSession() ?? null
      const session = sessionId
        ? live?.id === sessionId
          ? live
          : ((await ctx.services.transcription?.session?.(sessionId).catch(() => null)) ?? null)
        : live
      if (!session) {
        ctx.toast(
          'warn',
          sessionId ? tr('That transcript could not be opened. Pick another one.') : tr('Nothing to recap. Start a transcript first.')
        )
        return []
      }

      const slides = await recapSlides(session, {
        polish: async (points, title) => {
          if (!configured()) return null
          const chosen = defaults()
          const res = await complete({
            provider: chosen.provider,
            model: chosen.model,
            messages: [
              {
                role: 'system',
                content:
                  'You rewrite sermon notes as slide bullets for a congregation to read on a screen. ' +
                  'Keep the preacher’s meaning and vocabulary. One line each, under twelve words, no ' +
                  'numbering, no commentary. Write in the language the notes are in. Reply with one bullet per line and nothing else.'
              },
              { role: 'user', content: [`Sermon: ${title}`, '', ...points].join(NEWLINE) }
            ],
            temperature: 0.2,
            feature: 'recapSlides'
          })
          const lines = res.text
            .split(NEWLINE)
            .map((l) => l.replace(/^[-•*\d.)\s]+/, '').trim())
            .filter(Boolean)
          return lines.length ? lines : null
        }
      })

      if (slides.length === 0) {
        ctx.toast('info', tr('Nothing to recap. No points or verses were found.'))
        return []
      }
      // Cloud's polish was metered by the gateway as it answered; a church's
      // own provider bills the church directly and is never metered here.
      return slides
    })

    ctx.handle('ai:proofread', async (text: string): Promise<{ text: string; changes: string[] }> => {
      const source = text ?? ''
      if (!tools) return { text: source, changes: [] }
      try {
        return await tools.proofread(source)
      } catch (err) {
        if (!isCancelled(err)) ctx.toast('error', tr('Proofread: {reason}', { reason: errorMessage(err) }))
        // Handing the original text back keeps the caller's editor intact.
        return { text: source, changes: [] }
      }
    })

    ctx.handle('ai:scheduleFromImage', async (path: string): Promise<Session[]> => {
      if (!tools) return []
      try {
        return await tools.scheduleFromImage(path)
      } catch (err) {
        if (!isCancelled(err)) ctx.toast('error', tr('Schedule: {reason}', { reason: errorMessage(err) }))
        return []
      }
    })

    /*
     * `slidesFromText` is published here on purpose.
     *
     * The library's importer probes for it (aiSlideBridge) to build slides
     * that honour a template's layouts and scripture settings. It was never
     * exposed, so that probe always failed, the branch was dead, and an AI
     * template silently fell back to a second and much thinner prompt.
     */
    ctx.services.ai = {
      complete,
      defaults,
      configured,
      reach: aiReach,
      slidesFromText: async (text, templateId, hint, draft) => {
        if (!tools) return []
        try {
          return await tools.slidesFromText(text ?? '', templateId ?? null, hint, draft)
        } catch (err) {
          if (!isCancelled(err)) ctx.toast('error', tr('Slides: {reason}', { reason: errorMessage(err) }))
          return []
        }
      },
      /*
       * Silent on failure, because the caller has already succeeded.
       *
       * This is the last resort behind an exact parser: a service import that
       * has read every song and only failed on the run sheet should say so
       * once, in its own words, rather than raise a provider error over the
       * top of a mostly-successful import.
       */
      scheduleFromText: async (text) => {
        if (!tools || !configured()) return []
        try {
          return await tools.scheduleFromText(text ?? '')
        } catch {
          return []
        }
      },
      see: async ({ system, prompt, jpegBase64, json, maxTokens }) => {
        const chosen = defaults()
        const models = await listModels(chosen.provider).catch(() => [])
        const model = pickVisionModel(models, chosen.model)
        if (!model) throw new AiError(chosen.provider, tr('{provider} has no model that can see pictures.', { provider: PROVIDER_LABELS[chosen.provider] }))
        const res = await complete({
          provider: chosen.provider,
          model,
          temperature: 0,
          maxTokens: maxTokens ?? 600,
          ...(json ? { json } : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: `${prompt}${imagePart('image/jpeg', jpegBase64)}` }
          ]
        })
        return res.text
      }
    }
  },

  async ready(): Promise<void> {
    // Done here rather than in register() so the keychain is warm, and not
    // awaited, so a slow Ollama probe holds back no other service's start.
    // Until it ends, the settings flags answer which providers have a key.
    void refreshConfigured().then(
      () =>
        log.info(
          `ai: ${PROVIDER_IDS.filter(isConfigured).join(', ') || 'no provider'} configured; ` +
            `default ${defaults().provider}/${defaults().model}`
        ),
      (err) => log.warn('ai: could not determine which providers are configured', err)
    )
  },

  dispose(): void {
    stopWatchingOllama?.()
    stopWatchingOllama = null
    cancelAllSignals()
    assistant?.dispose()
    assistant = null
    tools = null
    modelCache.clear()
    keyed.clear()
    ollamaReachable = false
    ollamaProbedAt = 0
    ctxRef = null
  }
}

export default mod
