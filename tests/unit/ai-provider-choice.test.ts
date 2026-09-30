/**
 * Which AI provider a request goes to, now that AutoSermon Cloud is one.
 *
 * The rule the owner set: an explicit choice always wins; with none, the
 * church's own connected provider comes first and Cloud (signed in) after it,
 * so nobody spends the plan's credits by surprise. The main process and the
 * renderer both call `pickAiProvider`, so it is tested once here and through
 * the renderer's wrapper.
 */
import { describe, expect, it } from 'vitest'
import type { AiProviderId, AiProviderInfo } from '../../src/shared/types'
import { OWN_PROVIDERS, pickAiProvider } from '../../src/shared/ai-choice'
import { effectiveAiProvider } from '../../src/renderer/src/lib/aiProvider'
import { migrateSettings } from '../../src/main/services/settings'
import { coerceTemplate } from '../../src/main/services/formats'
import { defaultSettings } from '../../src/shared/defaults'

const only =
  (...ids: AiProviderId[]) =>
  (id: AiProviderId): boolean =>
    ids.includes(id)

describe('pickAiProvider', () => {
  it('uses the explicit choice whenever it can answer, Cloud included', () => {
    expect(pickAiProvider('cloud', only('cloud', 'openai'))).toBe('cloud')
    expect(pickAiProvider('gemini', only('cloud', 'openai', 'gemini'))).toBe('gemini')
  })

  it('with nothing chosen, prefers the church’s own provider to Cloud', () => {
    expect(pickAiProvider('', only('cloud', 'groq'))).toBe('groq')
    expect(pickAiProvider(undefined, only('cloud', 'ollama'))).toBe('ollama')
  })

  it('with nothing chosen and nothing of its own, uses Cloud when signed in', () => {
    expect(pickAiProvider('', only('cloud'))).toBe('cloud')
    expect(pickAiProvider('', only())).toBeNull()
  })

  it('never falls back to Cloud from an explicit choice of the church’s own provider', () => {
    // The key was removed: the request must fail and say so, not start
    // spending credits on the church's behalf.
    expect(pickAiProvider('openai', only('cloud'))).toBeNull()
    // Another of its own still answers.
    expect(pickAiProvider('openai', only('cloud', 'anthropic'))).toBe('anthropic')
  })

  it('falls back to the church’s own provider when Cloud is chosen but signed out', () => {
    expect(pickAiProvider('cloud', only('gemini'))).toBe('gemini')
    expect(pickAiProvider('cloud', only())).toBeNull()
  })

  it('orders the church’s own providers as the settings list them, without Cloud', () => {
    expect(OWN_PROVIDERS).toEqual(['openai', 'anthropic', 'gemini', 'groq', 'ollama'])
    expect(pickAiProvider('', only('ollama', 'anthropic', 'cloud'))).toBe('anthropic')
  })
})

describe('effectiveAiProvider in the renderer', () => {
  const list = (configured: AiProviderId[]): AiProviderInfo[] =>
    (['cloud', 'openai', 'anthropic', 'gemini', 'groq', 'ollama'] as AiProviderId[]).map((id) => ({
      id,
      name: id,
      configured: configured.includes(id),
      models: []
    }))

  it('agrees with the rule, although Cloud comes first in the list main sends', () => {
    expect(effectiveAiProvider(list(['cloud', 'openai']), '')?.id).toBe('openai')
    expect(effectiveAiProvider(list(['cloud']), '')?.id).toBe('cloud')
    expect(effectiveAiProvider(list(['cloud', 'openai']), 'cloud')?.id).toBe('cloud')
    expect(effectiveAiProvider(list(['cloud']), 'groq')).toBeNull()
  })
})

describe('a saved Cloud default from before Cloud AI', () => {
  it('is cleared once, because 1.0.0 shipped it as the default nobody chose', () => {
    const data = migrateSettings({ version: 3, ai: { defaultProvider: 'cloud', defaultModel: 'autosermon-standard' } })
    expect((data.ai as Record<string, unknown>).defaultProvider).toBe('')
    expect((data.ai as Record<string, unknown>).defaultModel).toBe('')
    expect(data.version).toBe(defaultSettings().version)
    // From 1.0.0's own version, through every step.
    const old = migrateSettings({ version: 2, ai: { defaultProvider: 'cloud' } })
    expect((old.ai as Record<string, unknown>).defaultProvider).toBe('')
  })

  it('leaves any other choice, and a Cloud choice made since, alone', () => {
    const own = migrateSettings({ version: 3, ai: { defaultProvider: 'gemini', defaultModel: 'gemini-flash-latest' } })
    expect((own.ai as Record<string, unknown>).defaultProvider).toBe('gemini')
    expect((own.ai as Record<string, unknown>).defaultModel).toBe('gemini-flash-latest')
    const current = migrateSettings({ version: defaultSettings().version, ai: { defaultProvider: 'cloud' } })
    expect((current.ai as Record<string, unknown>).defaultProvider).toBe('cloud')
  })

  it('does not survive in a template either: a Cloud pin follows the default', () => {
    const base = { id: 't1', name: 'Sermon', processing: 'ai' }
    expect(coerceTemplate({ ...base, aiProvider: 'cloud' })?.aiProvider).toBe('')
    expect(coerceTemplate({ ...base, aiProvider: 'anthropic' })?.aiProvider).toBe('anthropic')
  })
})
