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
import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiModelInfo,
  AiProviderId,
  AiProviderInfo,
  AiToolResult,
  Id,
  Session,
  Slide
} from '@shared/types'
import { makeId } from '@shared/defaults'
import type { ServiceContext, ServiceModule } from '../../context'
import { log } from '../../log'
import { createAssistant, type Assistant } from './assistant'
import { pingOllama } from './ollama'
import {
  AiError,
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
  isCancelled,
  leaseSignal,
  missingKeyError,
  readKey
} from './providers'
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

const ctxOrThrow = (): ServiceContext => {
  if (!ctxRef) throw new Error('The AI service is not registered yet.')
  return ctxRef
}

/* ------------------------------------------------------- configured state */

/** Fast, synchronous view of whether a provider can be used right now. */
const isConfigured = (provider: AiProviderId): boolean => {
  if (provider === 'ollama') return ollamaReachable
  if (provider === 'cloud') {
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
 * The provider/model a caller gets when it does not pick one: the operator's
 * choice when that provider is usable, otherwise the first provider that is.
 */
const defaults = (): { provider: AiProviderId; model: string } => {
  const settings = ctxRef?.settings()
  const chosen = settings?.ai.defaultProvider ?? 'cloud'
  const chosenModel = settings?.ai.defaultModel?.trim()

  if (isConfigured(chosen)) {
    return { provider: chosen, model: chosenModel || modelFor(chosen) }
  }
  const fallback = PROVIDER_IDS.find(isConfigured)
  if (fallback) return { provider: fallback, model: modelFor(fallback) }
  // Nothing is connected. Answer with the operator's own choice so error
  // messages name the provider they expect to be using.
  return { provider: chosen, model: chosenModel || modelFor(chosen) }
}

/* ----------------------------------------------------------- completion */

const complete = async (req: AiCompletionRequest): Promise<AiCompletionResponse> => {
  const ctx = ctxOrThrow()
  const chosen = defaults()
  const provider = req.provider ?? chosen.provider
  const model = req.model?.trim() || (provider === chosen.provider ? chosen.model : modelFor(provider))

  if (!Array.isArray(req.messages) || req.messages.length === 0) {
    throw new Error('An AI request needs at least one message.')
  }

  // Only our own hosted tier draws on the subscription. A church using its
  // own OpenAI key is spending its own money and is never gated or metered.
  if (provider === 'cloud') {
    const verdict = ctx.services.account?.gate('assistant', 'credits')
    if (verdict && !verdict.allowed) {
      // The gate is keyed on a feature, but this path serves slides, notes and
      // the assistant alike, so the message names the tier rather than
      // whichever feature happened to key the lookup.
      const needs = verdict.needs ? ` on ${verdict.needs.name}` : ''
      throw new AiError(
        'cloud',
        verdict.reason === 'quota'
          ? verdict.message
          : `AutoSermon Cloud needs an account${needs}. Pick your own AI provider in Settings → AI providers to use this now.`
      )
    }
  }

  const key = await resolveKey(provider)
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
    if (provider === 'cloud') {
      // The gateway's own ledger is authoritative; this keeps the local view
      // honest between syncs so an offline operator still sees credits fall.
      ctx.services.account?.meter('credits', creditsFor(res))
    }
    return res
  } finally {
    lease.release()
  }
}

/**
 * Credits billed for one completion. The gateway charges on real token counts;
 * when a provider omits usage we bill a floor of 1 so a burst of untracked
 * calls can still exhaust an allowance rather than running free.
 */
const creditsFor = (res: AiCompletionResponse): number => {
  const total = res.usage ? res.usage.input + res.usage.output : 0
  return Math.max(1, Math.ceil(total / 1000))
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

    // Slide tools first: the assistant borrows proofread and buildSlides.
    const slideTools = createSlideTools({ ctx, complete, defaults, configured, listModels })
    tools = slideTools

    assistant = createAssistant({
      ctx,
      complete,
      defaults,
      configured,
      proofread: (text) => slideTools.proofread(text),
      buildSlides: (drafts) => slideTools.buildSlides(drafts)
    })

    /* ------------------------------------------------------ providers */

    ctx.handle('ai:providers', async (): Promise<AiProviderInfo[]> => {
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
        return { id: provider, name: String(provider), configured: false, models: [], error: 'Unknown provider.' }
      }
      if (provider === 'ollama') await probeOllama()
      const cached = modelCache.get(provider)
      const fresh = cached && !cached.error && Date.now() - cached.at < MODEL_CACHE_MS
      const entry = fresh ? cached : await fetchModels(provider)
      return providerInfo(provider, entry)
    })

    ctx.handle('ai:testProvider', async (provider: AiProviderId) => {
      if (!PROVIDER_IDS.includes(provider)) return { ok: false, error: 'Unknown provider.', models: 0 }
      modelCache.delete(provider)
      const entry = await fetchModels(provider)
      if (entry.error) {
        ctx.toast('error', `${PROVIDER_LABELS[provider]}: ${entry.error}`)
        return { ok: false, error: entry.error, models: entry.models.length }
      }
      if (entry.models.length === 0) {
        const error = `${PROVIDER_LABELS[provider]} answered, but offered no models.`
        ctx.toast('warn', error)
        return { ok: false, error, models: 0 }
      }
      ctx.toast('success', `${PROVIDER_LABELS[provider]} is connected — ${entry.models.length} models.`)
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

    ctx.handle('ai:cancel', async (signalId: string): Promise<void> => {
      if (!signalId) return
      cancelSignal(signalId)
    })

    /* ------------------------------------------------------ assistant */

    ctx.handle('ai:assistant', async (prompt: string, context: Record<string, unknown>, conversationId: string) => {
      if (!assistant) return { text: 'The assistant is not available yet.', actions: [] }
      if (!ctx.settings().ai.assistantEnabled) {
        return {
          text: 'The assistant is switched off. Turn it back on in Settings → Bible & AI.',
          actions: [{ name: 'navigate', args: { screen: 'settings' } }]
        }
      }
      return assistant.ask(prompt, context ?? {}, conversationId)
    })

    ctx.handle('ai:assistantResult', async (conversationId: string, results: AiToolResult[]) => {
      if (!assistant) return { text: 'The assistant is not available yet.', actions: [] }
      return assistant.submitResults(conversationId, Array.isArray(results) ? results : [])
    })

    /* ---------------------------------------------------- slide tools */

    ctx.handle('ai:slidesFromText', async (text: string, templateId: Id | null, hint?: string): Promise<Slide[]> => {
      if (!tools) return []
      try {
        return await tools.slidesFromText(text ?? '', templateId ?? null, hint)
      } catch (err) {
        if (!isCancelled(err)) ctx.toast('error', `Slides: ${errorMessage(err)}`)
        return []
      }
    })

    ctx.handle('ai:proofread', async (text: string): Promise<{ text: string; changes: string[] }> => {
      const source = text ?? ''
      if (!tools) return { text: source, changes: [] }
      try {
        return await tools.proofread(source)
      } catch (err) {
        if (!isCancelled(err)) ctx.toast('error', `Proofread: ${errorMessage(err)}`)
        // Handing the original text back keeps the caller's editor intact.
        return { text: source, changes: [] }
      }
    })

    ctx.handle('ai:scheduleFromImage', async (path: string): Promise<Session[]> => {
      if (!tools) return []
      try {
        return await tools.scheduleFromImage(path)
      } catch (err) {
        if (!isCancelled(err)) ctx.toast('error', `Schedule: ${errorMessage(err)}`)
        return []
      }
    })

    ctx.services.ai = { complete, defaults, configured }
  },

  async ready(): Promise<void> {
    // Done here rather than in register() so the keychain is warm and a slow
    // Ollama probe cannot delay the rest of the boot sequence.
    try {
      await refreshConfigured()
      log.info(
        `ai: ${PROVIDER_IDS.filter(isConfigured).join(', ') || 'no provider'} configured; ` +
          `default ${defaults().provider}/${defaults().model}`
      )
    } catch (err) {
      log.warn('ai: could not determine which providers are configured', err)
    }
  },

  dispose(): void {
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
