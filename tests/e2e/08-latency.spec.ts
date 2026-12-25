/**
 * Latency budgets.
 *
 * This is live-presentation software: the operator is driving screens in front
 * of a congregation, so a slow path is a broken path. These assert real
 * timings against the running app rather than trusting that a fast design
 * stayed fast.
 *
 * Budgets are deliberately generous compared to the numbers observed on a
 * developer machine, so the suite fails on a regression rather than on noise.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, NO_AI_KEYS, storeState, type Harness } from './helpers'
import type { SearchResult, Verse, VerseRef } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  // No AI provider: these are the budgets of the work done on this computer.
  h = await launch({ env: NO_AI_KEYS })
})

test.afterAll(async () => {
  await h?.close()
})

/** Runs `fn` n times and returns the median, which ignores one-off stalls. */
async function median(times: number, fn: () => Promise<unknown>): Promise<number> {
  const runs: number[] = []
  for (let i = 0; i < times; i++) {
    const t0 = Date.now()
    await fn()
    runs.push(Date.now() - t0)
  }
  return runs.sort((a, b) => a - b)[Math.floor(runs.length / 2)]
}

test.describe('scripture lookup', () => {
  test('parsing a spoken reference is effectively instant', async () => {
    // The deterministic path must never wait on anything. This is what makes
    // "turn to Romans 8:28" appear before the sentence finishes.
    const ms = await median(20, () =>
      invoke<VerseRef[]>(h.page, 'bible:parseRef', 'turn with me to Romans chapter 8 verse 28')
    )
    expect(ms, `reference parsing took ${ms}ms`).toBeLessThan(20)
  })

  test('loading a chapter is instant once the translation is resident', async () => {
    await invoke(h.page, 'bible:chapter', 'KJV', 'John', 3) // warm the cache
    const ms = await median(10, () => invoke<Verse[]>(h.page, 'bible:chapter', 'KJV', 'Psalms', 119))
    expect(ms, `chapter load took ${ms}ms`).toBeLessThan(50)
  })

  test('full-text search across 31,000 verses stays under a frame budget', async () => {
    const query = { text: 'shepherd', translation: 'KJV', mode: 'text' as const, threshold: 0, limit: 25 }
    await invoke(h.page, 'bible:search', query) // build the inverted index
    const ms = await median(10, () => invoke<SearchResult[]>(h.page, 'bible:search', query))
    // An inverted index should be single-digit ms; 60 leaves room for a slow
    // CI box while still catching a regression to a per-verse scan.
    expect(ms, `text search took ${ms}ms`).toBeLessThan(60)
  })

  test('a multi-word phrase search is no slower than a single term', async () => {
    const query = {
      text: 'the lord is my shepherd',
      translation: 'KJV',
      mode: 'text' as const,
      threshold: 0,
      limit: 25
    }
    await invoke(h.page, 'bible:search', query)
    const ms = await median(10, () => invoke<SearchResult[]>(h.page, 'bible:search', query))
    expect(ms, `phrase search took ${ms}ms`).toBeLessThan(80)
  })

  test('offline paraphrase recall stays fast enough to run per transcript line', async () => {
    const query = {
      text: 'god loved the world so much he gave his only son',
      translation: 'KJV',
      mode: 'ai' as const,
      threshold: 0,
      limit: 25
    }
    await invoke(h.page, 'bible:search', query) // build the semantic index
    const ms = await median(6, () => invoke<SearchResult[]>(h.page, 'bible:search', query))
    // Offline matching runs on every chunk of speech, so it has to be cheap.
    expect(ms, `offline semantic search took ${ms}ms`).toBeLessThan(80)
  })
})

test.describe('going live', () => {
  test('putting a slide on screen is immediate', async () => {
    const items = await storeState<Array<{ id: string; slides: unknown[] }>>(h.page, 'items')
    const item = items.find((i) => i.slides.length > 0)!

    const ms = await median(10, async () => {
      await invoke(h.page, 'program:show', {
        type: 'slide',
        itemId: item.id,
        slideIndex: 0,
        slide: item.slides[0]
      })
    })
    expect(ms, `program:show took ${ms}ms`).toBeLessThan(40)
    await invoke(h.page, 'program:clear')
  })

  test('clearing the output is immediate', async () => {
    const ms = await median(10, () => invoke(h.page, 'program:clear'))
    expect(ms, `program:clear took ${ms}ms`).toBeLessThan(30)
  })

  test('blackout responds within a frame', async () => {
    let on = false
    const ms = await median(10, () => {
      on = !on
      return invoke(h.page, 'program:blackout', on)
    })
    expect(ms, `blackout took ${ms}ms`).toBeLessThan(30)
    await invoke(h.page, 'program:blackout', false)
  })
})

test.describe('interface', () => {
  test('switching workspace tabs does not stall', async () => {
    const { page } = h
    const rounds: number[] = []
    for (let round = 0; round < 3; round += 1) {
      const t0 = Date.now()
      for (const screen of ['bible', 'timer', 'live', 'service'] as const) {
        await goTo(page, screen)
      }
      // goTo waits 150ms per hop by design, so subtract that floor.
      rounds.push(Date.now() - t0 - 4 * 150)
    }
    // The first time, each page is made from nothing: 0.7 s for the four on a computer with no graphics card.
    const [first, ...again] = rounds
    expect(first, `tab switching overhead was ${rounds.join(', ')}ms`).toBeLessThan(1000)
    expect(Math.min(...again), `tab switching overhead was ${rounds.join(', ')}ms`).toBeLessThan(600)
  })

  test('the command palette returns results while the operator is still typing', async () => {
    const ms = await median(10, () => invoke(h.page, 'library:search', 'grace'))
    expect(ms, `library search took ${ms}ms`).toBeLessThan(40)
  })

  test('a settings write does not block the caller', async () => {
    const ms = await median(10, () => invoke(h.page, 'settings:patch', { ui: { thumbWidth: 260 } }))
    // Writes are debounced to disk, so the IPC round trip should be memory-speed.
    expect(ms, `settings:patch took ${ms}ms`).toBeLessThan(40)
  })
})
