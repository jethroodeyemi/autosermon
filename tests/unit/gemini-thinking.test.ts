/**
 * Two things that made the live paraphrase re-rank slow or dead.
 *
 * Gemini's structured calls turned thinking off with `thinkingBudget: 0`,
 * which the 3.x models refuse — gemini-3.5-flash-lite answers a bare 400 — and
 * the -latest aliases resolve to 3.x now, so every structured call to them
 * failed. And the re-rank's six-second timeout aborted a controller nothing
 * listened to, so a provider taking thirteen seconds held it for thirteen.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { geminiProvider } from '../../src/main/services/ai/gemini'
import { leaseSignal } from '../../src/main/services/ai/providers'
import { rerankParaphrase } from '../../src/main/services/bible/rerank'
import type { ServiceContext } from '../../src/main/context'
import type { AiCompletionRequest, SearchResult } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'

const CANDIDATE = { verse: { ref: 'Philippians 4:13', text: 'I can do all things' }, score: 50 } as unknown as SearchResult

const OK = JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ref":"Philippians 4:13"}' }] } }] })

/** Stubs fetch with one answer per call, and keeps every body it was sent. */
const stubFetch = (...answers: Array<{ status: number; body: string }>) => {
  const bodies: Array<Record<string, unknown>> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body))
      const next = answers.shift() ?? { status: 200, body: OK }
      return new Response(next.body, { status: next.status, headers: { 'content-type': 'application/json' } })
    })
  )
  return bodies
}

const ask = (model: string) =>
  geminiProvider.complete(
    { provider: 'gemini', model, messages: [{ role: 'user', content: 'which verse?' }], json: { type: 'object' }, temperature: 0 },
    'key',
    '',
    new AbortController().signal
  )

const thinking = (body: Record<string, unknown>): unknown =>
  (body.generationConfig as Record<string, unknown> | undefined)?.thinkingConfig

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('Gemini thinking, in the dialect each model speaks', () => {
  it('a 2.5 model gets a zero budget', async () => {
    const bodies = stubFetch({ status: 200, body: OK })
    await ask('gemini-2.5-flash-lite')
    expect(thinking(bodies[0]!)).toEqual({ thinkingBudget: 0 })
  })

  it('a 3.x model and a -latest alias get the minimal level', async () => {
    const bodies = stubFetch({ status: 200, body: OK }, { status: 200, body: OK })
    await ask('gemini-3.5-flash-lite')
    await ask('gemini-flash-lite-latest')
    expect(thinking(bodies[0]!)).toEqual({ thinkingLevel: 'minimal' })
    expect(thinking(bodies[1]!)).toEqual({ thinkingLevel: 'minimal' })
  })

  it('a model that refuses both is asked again without, and remembered', async () => {
    const refused = JSON.stringify({ error: { code: 400, message: 'Request contains an invalid argument.' } })
    const bodies = stubFetch({ status: 400, body: refused }, { status: 200, body: OK }, { status: 200, body: OK })
    const first = await ask('gemma-3-27b-it')
    expect(first.text).toContain('Philippians 4:13')
    expect(thinking(bodies[0]!)).toBeTruthy()
    expect(thinking(bodies[1]!), 'the retry drops the setting').toBeUndefined()
    await ask('gemma-3-27b-it')
    expect(bodies).toHaveLength(3)
    expect(thinking(bodies[2]!), 'and the next call does not pay for the refusal again').toBeUndefined()
  })

  it('a 400 on a request that carried no thinking setting is not retried', async () => {
    const refused = JSON.stringify({ error: { code: 400, message: 'bad' } })
    const bodies = stubFetch({ status: 400, body: refused })
    await expect(
      geminiProvider.complete(
        { provider: 'gemini', model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] },
        'key',
        '',
        new AbortController().signal
      )
    ).rejects.toThrow()
    expect(bodies).toHaveLength(1)
  })
})

describe('the re-rank timeout', () => {
  it('cancels the provider call at six seconds instead of waiting it out', async () => {
    vi.useFakeTimers()
    let cancelled = false
    const ai = {
      configured: () => true,
      defaults: () => ({ provider: 'gemini', model: 'gemini-3.5-flash' }),
      // The AI service leases the request's signal by its id, as the real one does.
      complete: (req: AiCompletionRequest) =>
        new Promise((_resolve, reject) => {
          const lease = leaseSignal(req.signalId)
          lease.signal.addEventListener('abort', () => {
            cancelled = true
            lease.release()
            reject(new Error('cancelled'))
          })
        })
    }
    const ctx = { services: { ai }, settings: () => defaultSettings() } as unknown as ServiceContext

    const pending = rerankParaphrase({ ctx }, 'he could do everything', [CANDIDATE], 40)
    await vi.advanceTimersByTimeAsync(5_999)
    expect(cancelled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(cancelled, 'the call itself was cancelled').toBe(true)
    await expect(pending).resolves.toBeNull()
  })
})

describe('the paraphrase model setting', () => {
  const run = async (choice: string, provider = 'gemini'): Promise<string> => {
    const settings = defaultSettings()
    settings.bible.paraphrase.model = choice
    let asked = ''
    const ai = {
      configured: () => true,
      defaults: () => ({ provider, model: 'the-operators-model' }),
      complete: async (req: AiCompletionRequest) => {
        asked = req.model ?? ''
        return { text: '{"matches":[{"n":1,"confidence":95}]}', provider, model: asked }
      }
    }
    const ctx = { services: { ai }, settings: () => settings } as unknown as ServiceContext
    const out = await rerankParaphrase({ ctx }, 'he could do everything', [CANDIDATE], 40)
    expect(out?.[0]?.verse.ref).toBe('Philippians 4:13')
    return asked
  }

  it('is the fastest model by default, because it runs while the preacher speaks', async () => {
    expect(defaultSettings().bible.paraphrase.model).toBe('fast')
    expect(await run('fast')).toBe('gemini-flash-lite-latest')
  })

  it('can be the model chosen under AI providers', async () => {
    expect(await run('default')).toBe('the-operators-model')
  })

  it('falls back to the chosen model where a vendor has no quicker one', async () => {
    expect(await run('fast', 'cloud')).toBe('the-operators-model')
    expect(await run('fast', 'ollama')).toBe('the-operators-model')
  })
})
