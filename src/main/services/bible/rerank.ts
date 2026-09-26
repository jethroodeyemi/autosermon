/**
 * Online paraphrase matching.
 *
 * The local index (embed.ts) is a dependency-free TF-IDF + character-trigram
 * model. It is fast and free, and it is good at near-quotations — "god loved
 * the world so much he gave his only son" lands on John 3:16. It is genuinely
 * bad at real paraphrase: "he could do everything through the one who gives
 * him strength" shares almost no tokens with "I can do all things through
 * Christ which strengtheneth me", so the lexical model never surfaces it.
 *
 * Embedding all 31,102 verses through a provider would fix that and cost a
 * fortune in both money and first-run time. Instead this narrows with the free
 * local index and spends exactly ONE model call re-ranking the survivors.
 *
 * Latency budget: the lexical pass is ~12ms and the re-rank is one short
 * completion. The caller always has the lexical result already, so a slow or
 * failed re-rank degrades to it rather than blocking the operator.
 */
import type { SearchResult, Verse } from '../../../shared/types'
import type { ServiceContext } from '../../context'
import { log } from '../../log'
import { FAST_MODELS, cancelSignal } from '../ai/providers'

/** Candidates handed to the model. Beyond this the prompt costs more than it earns. */
const MAX_CANDIDATES = 40
/** A re-rank that has not answered by now is no longer useful live. */
const TIMEOUT_MS = 6_000

const SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer', description: 'The candidate number.' },
          confidence: { type: 'integer', description: '0-100, how surely the speaker meant this verse.' }
        },
        required: ['n', 'confidence']
      }
    }
  },
  required: ['matches']
}

const SYSTEM = [
  'You match spoken words from a sermon to the Bible verse the speaker is quoting or paraphrasing.',
  'You are given a numbered list of candidate verses. Choose only those the speaker actually meant.',
  'Score 90-100 for a close quotation, 60-89 for a clear paraphrase, below 40 for a loose thematic echo.',
  'Return an empty list when the speaker is not referring to any candidate — a wrong verse on the screen',
  'during a service is far worse than no verse at all.',
  'Reply with one JSON object and nothing else.'
].join('\n')

export interface RerankDeps {
  ctx: ServiceContext
}

/**
 * Re-scores lexical candidates with the operator's AI provider.
 *
 * Returns null when there is nothing to do (no provider, no candidates, or the
 * call failed) so the caller keeps its lexical results untouched.
 */
export async function rerankParaphrase(
  deps: RerankDeps,
  spoken: string,
  candidates: SearchResult[],
  threshold: number
): Promise<SearchResult[] | null> {
  const ai = deps.ctx.services.ai
  if (!ai?.configured()) return null

  const pool = candidates.slice(0, MAX_CANDIDATES)
  if (pool.length === 0) return null

  const listing = pool
    .map((hit, i) => `${i + 1}. ${hit.verse.ref} — ${hit.verse.text}`)
    .join('\n')

  /*
   * The timeout cancels the call itself. It used to abort a controller that
   * nothing was listening to, so a provider taking thirteen seconds held the
   * re-rank for all thirteen.
   */
  const signalId = `bible-rerank:${Date.now()}`
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    cancelSignal(signalId)
  }, TIMEOUT_MS)

  try {
    const { provider, model: chosen } = ai.defaults()
    // This runs while the preacher is speaking, so it asks the provider's
    // quickest model unless the operator chose theirs.
    const quick = deps.ctx.settings().bible.paraphrase.model !== 'default'
    const model = (quick && FAST_MODELS[provider]) || chosen
    const res = await ai.complete({
      provider,
      model,
      temperature: 0,
      maxTokens: 1200,
      json: SCHEMA,
      signalId,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `Spoken words:\n"""${spoken.trim()}"""\n\nCandidates:\n${listing}` }
      ]
    })

    const parsed = JSON.parse(stripFences(res.text)) as {
      matches?: Array<{ n?: unknown; confidence?: unknown }>
    }
    const matches = Array.isArray(parsed.matches) ? parsed.matches : []
    if (matches.length === 0) return []

    const out: SearchResult[] = []
    for (const match of matches) {
      const index = Number(match.n) - 1
      const confidence = Number(match.confidence)
      const hit = pool[index]
      if (!hit || !Number.isFinite(confidence)) continue
      if (confidence < threshold) continue
      out.push({ ...hit, score: Math.max(0, Math.min(100, Math.round(confidence))), matchedBy: 'semantic' })
    }
    return out.sort((a, b) => b.score - a.score)
  } catch (err) {
    if (!timedOut) {
      log.warn('bible: paraphrase re-rank failed; keeping the local match', err)
    }
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Some providers still wrap JSON in a fence despite being asked not to. */
const stripFences = (text: string): string => {
  const trimmed = text.trim()
  if (!trimmed.startsWith('```')) return trimmed
  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '')
    .trim()
}

/** Exported for the tests: the shape a candidate listing takes. */
export const candidateLine = (verse: Verse, n: number): string => `${n}. ${verse.ref} — ${verse.text}`
