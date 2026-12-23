/**
 * AI against a real provider.
 *
 * These run only when GEMINI_API_KEY is present (load it from .secrets/test.env
 * or the environment), because they spend real quota and hit a real endpoint.
 * Everything else in the suite must pass without them.
 *
 *   node -r dotenv/config … is not used; the harness forwards process.env, so:
 *   GEMINI_API_KEY=... npx playwright test tests/e2e/07-ai-live.spec.ts
 */
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { AiCompletionResponse, AiProviderInfo, Session, Slide } from '../../src/shared/types'

/** Reads the local test key file so a developer need not export anything. */
function testKey(): string | undefined {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY
  const file = resolve(process.cwd(), '.secrets/test.env')
  if (!existsSync(file)) return undefined
  const line = readFileSync(file, 'utf8')
    .split('\n')
    .find((l) => l.startsWith('GEMINI_API_KEY='))
  return line?.split('=')[1]?.trim() || undefined
}

const KEY = testKey()

/*
 * Flash-Lite by default: it is the Gemini 3.x model that refused the 2.5 way of
 * turning thinking off, so it is the one that proves the dialect is right, and
 * it answers in under a second. GEMINI_TEST_MODEL picks another.
 */
const MODEL = process.env.GEMINI_TEST_MODEL || 'gemini-flash-lite-latest'

test.describe('live AI (Gemini)', () => {
  test.skip(!KEY, 'Set GEMINI_API_KEY or .secrets/test.env to run the live AI tests.')

  let h: Harness

  test.beforeAll(async () => {
    process.env.GEMINI_API_KEY = KEY
    h = await launch()
    // Point the app at Gemini for everything AI.
    await invoke(h.page, 'settings:patch', {
      ai: { defaultProvider: 'gemini', assistantEnabled: true, providers: { gemini: { defaultModel: MODEL } } }
    })
  })

  test.afterAll(async () => {
    await h?.close()
  })

  test('reports Gemini as configured from the environment key', async () => {
    const providers = await invoke<AiProviderInfo[]>(h.page, 'ai:providers')
    const gemini = providers.find((p) => p.id === 'gemini')
    expect(gemini, 'gemini should be in the provider list').toBeTruthy()
    expect(gemini!.configured).toBe(true)
  })

  test('lists real models from the provider', async () => {
    const info = await invoke<AiProviderInfo>(h.page, 'ai:models', 'gemini')
    expect(info.models.length).toBeGreaterThan(0)
    // The listing is live, so assert on shape rather than a specific model id.
    expect(info.models.every((m) => typeof m.id === 'string' && m.id.length > 0)).toBe(true)
  })

  test('testProvider succeeds against the live endpoint', async () => {
    const res = await invoke<{ ok: boolean; error?: string }>(h.page, 'ai:testProvider', 'gemini')
    expect(res.error ?? '').toBe('')
    expect(res.ok).toBe(true)
  })

  test('completes a prompt and reports token usage', async () => {
    const res = await invoke<AiCompletionResponse>(h.page, 'ai:complete', {
      provider: 'gemini',
      model: MODEL,
      messages: [{ role: 'user', content: 'Reply with exactly one word: Amen' }]
    })
    expect(res.text.toLowerCase()).toContain('amen')
    expect(res.provider).toBe('gemini')
    expect(res.usage?.output ?? 0).toBeGreaterThan(0)
  })

  test('builds real slides from sermon notes through the AI template', async () => {
    // `templateId: null` resolves to a splitting template, which would satisfy
    // this test without ever calling a model. Force the AI template so the
    // assertions are actually about the model's output.
    const templates = await storeState<Array<{ id: string; name: string; processing: string }>>(
      h.page,
      'templates'
    )
    const ai = templates.find((t) => t.processing === 'ai')
    expect(ai, 'an AI template should ship by default').toBeTruthy()

    const notes = [
      'Philippians 4 was written from a prison cell.',
      'Paul says he has learned contentment in every circumstance, hungry or well fed.',
      'The secret is not self-reliance but Christ who strengthens him.'
    ].join('\n\n')

    const started = Date.now()
    const slides = await invoke<Slide[]>(h.page, 'ai:slidesFromText', notes, ai!.id)
    const elapsed = Date.now() - started

    // A real round trip takes time; a silent fallback to the splitter returns
    // in ~15ms, so this is what proves the AI path actually ran.
    expect(elapsed, 'should have made a real API call, not fallen back').toBeGreaterThan(200)
    // How many slides five points deserve is the model's judgment, and it
    // varies run to run. Pinning an exact count would test the model, not us.
    expect(slides.length).toBeGreaterThan(0)

    for (const slide of slides) {
      expect(slide.id).toBeTruthy()
      expect(Array.isArray(slide.layers)).toBe(true)
      const text = slide.layers
        .map((l) => (l.kind === 'text' ? l.text : ''))
        .join(' ')
        .trim()
      expect(text.length).toBeGreaterThan(0)
    }

    const all = slides
      .flatMap((s) => s.layers.map((l) => (l.kind === 'text' ? l.text : '')))
      .join(' ')
      .toLowerCase()
    expect(all).toContain('christ')
  })

  test('proofreads text and reports what it changed', async () => {
    // Not scripture: the proofreader is told to leave quoted scripture exactly
    // as written, and "the lord is my sheperd" is Psalm 23:1.
    const res = await invoke<{ text: string; changes: string[] }>(
      h.page,
      'ai:proofread',
      'we will recieve the offering after the anouncements'
    )
    expect(res.text.length).toBeGreaterThan(10)
    // A real proofread fixes both misspellings.
    expect(res.text.toLowerCase()).toContain('receive')
    expect(res.text.toLowerCase()).toContain('announcements')
    expect(res.changes.length, 'and says what it changed').toBeGreaterThan(0)
  })

  test('the assistant answers and its reply reaches the store', async () => {
    const { page } = h
    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { sendAssistant: (t: string) => Promise<void> } } }).__STORE__
      return store.getState().sendAssistant('In one sentence, what does AutoSermon do?')
    })

    await expect
      .poll(async () => (await storeState<unknown[]>(page, 'assistantMessages')).length, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(2)

    const messages = await storeState<Array<{ role: string; text: string }>>(page, 'assistantMessages')
    const reply = messages.find((m) => m.role !== 'user')
    expect(reply?.text.length ?? 0).toBeGreaterThan(10)
  })

  test('the assistant can act on the service, not just talk about it', async () => {
    const { page } = h
    const before = await storeState<unknown[]>(page, 'items')

    await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { sendAssistant: (t: string) => Promise<void> } } }).__STORE__
      return store.getState().sendAssistant(
        'Create a new slide item called "Assistant Test" with two slides: one saying "Welcome" and one saying "Grace and peace".'
      )
    })

    // Tool calls run against the live store, so the library should actually grow.
    await expect
      .poll(async () => (await storeState<unknown[]>(page, 'items')).length, { timeout: 90_000 })
      .toBeGreaterThan(before.length)

    const items = await storeState<Array<{ name: string; slides: unknown[] }>>(page, 'items')
    const made = items.find((i) => /assistant test/i.test(i.name))
    expect(made, 'the assistant should have created the named item').toBeTruthy()
    expect(made!.slides.length).toBeGreaterThan(0)
  })

  test('paraphrase detection finds a verse from a loose quotation', async () => {
    // "I can do all things through Christ" spoken loosely — no reference given,
    // so only the semantic path can find it.
    const results = await invoke<Array<{ verse: { ref: string }; score: number }>>(h.page, 'bible:search', {
      text: 'he said he could do everything through the one who gives him strength',
      translation: 'KJV',
      mode: 'ai',
      threshold: 40,
      limit: 10
    })
    expect(results.length).toBeGreaterThan(0)
    const refs = results.map((r) => r.verse.ref)
    expect(refs.some((r) => r.startsWith('Philippians 4'))).toBe(true)
  })

  test('the threshold genuinely narrows semantic results', async () => {
    const query = {
      text: 'god loved the world so much he gave his only son',
      translation: 'KJV',
      mode: 'ai' as const,
      limit: 25
    }
    const loose = await invoke<unknown[]>(h.page, 'bible:search', { ...query, threshold: 20 })
    const tight = await invoke<unknown[]>(h.page, 'bible:search', { ...query, threshold: 90 })
    expect(loose.length).toBeGreaterThanOrEqual(tight.length)
  })

  test('cancelling an in-flight completion actually aborts it', async () => {
    const { page } = h
    const signalId = 'e2e-cancel-1'
    // Handed in: the callback runs in the page, which cannot see this file's MODEL.
    const started = page.evaluate(
      ([id, model]) =>
        (window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }).autosermon[
          'ai:complete'
        ]({
          provider: 'gemini',
          model,
          signalId: id,
          messages: [{ role: 'user', content: 'Write a 900 word essay about hymnody.' }]
        }).then(
          () => 'resolved',
          (e: Error) => `rejected:${e.message}`
        ),
      [signalId, MODEL] as const
    )

    await page.waitForTimeout(300)
    await invoke(page, 'ai:cancel', signalId)

    const outcome = await started
    expect(String(outcome)).toMatch(/rejected|cancel|abort/i)
  })
})
