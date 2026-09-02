import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { Schedule, TimerState } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

test.describe('timer', () => {
  test.beforeAll(async () => {
    await goTo(h.page, 'timer')
  })

  test('counts down in real time and stops at zero', async () => {
    const { page } = h

    await invoke(page, 'timer:set', { mode: 'countdown', duration: 3 })
    await invoke(page, 'timer:reset')
    await invoke(page, 'timer:start')

    await page.waitForTimeout(1800)
    const mid = await invoke<TimerState>(page, 'timer:state')
    expect(mid.running).toBe(true)
    expect(mid.remaining).toBeLessThan(3)
    expect(mid.remaining).toBeGreaterThanOrEqual(0)

    await page.waitForTimeout(2200)
    const done = await invoke<TimerState>(page, 'timer:state')
    expect(done.remaining).toBeLessThanOrEqual(0)
  })

  test('pause holds the clock', async () => {
    const { page } = h

    await invoke(page, 'timer:set', { mode: 'countdown', duration: 600 })
    await invoke(page, 'timer:reset')
    await invoke(page, 'timer:start')
    await page.waitForTimeout(1200)
    await invoke(page, 'timer:pause')

    const a = await invoke<TimerState>(page, 'timer:state')
    await page.waitForTimeout(1200)
    const b = await invoke<TimerState>(page, 'timer:state')

    expect(a.running).toBe(false)
    expect(b.remaining).toBe(a.remaining)
  })

  test('the schedule renders and a session can be started', async () => {
    const { page } = h

    const schedule = await storeState<Schedule | null>(page, 'schedule')
    expect(schedule?.sessions.length).toBeGreaterThan(0)

    const first = schedule!.sessions[0]
    await invoke(page, 'timer:startSession', first.id)
    await page.waitForTimeout(400)

    const state = await invoke<TimerState>(page, 'timer:state')
    expect(state.currentSessionId).toBe(first.id)
    expect(state.running).toBe(true)

    await invoke(page, 'timer:pause')
  })

  test('the clock is visible in the UI', async () => {
    const { page } = h
    await expect(page.locator('text=/^-?\\d{1,2}:\\d{2}(:\\d{2})?$/').first()).toBeVisible()
  })
})

test.describe('file formats', () => {
  test('exports a service and reimports it without clobbering the original', async () => {
    const { page } = h

    const itemsBefore = (await storeState<Array<{ id: string }>>(page, 'items')).length
    const playlists = await storeState<Array<{ id: string; name: string }>>(page, 'playlists')
    expect(playlists.length).toBeGreaterThan(0)

    // Export writes through a save dialog, so drive the format layer directly:
    // the dialog is OS chrome, not app behaviour worth asserting here.
    const exported = await page.evaluate(async (playlistId) => {
      const api = (window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }).autosermon
      return api['doc:export']('service', [playlistId]) as Promise<{ canceled: boolean; path: string | null }>
    }, playlists[0].id)

    // In the E2E environment the dialog is stubbed to a temp path.
    if (!exported.canceled && exported.path) {
      expect(existsSync(exported.path)).toBe(true)
      // A real zip container starts with the local file header magic.
      expect(readFileSync(exported.path).subarray(0, 2).toString('binary')).toBe('PK')

      const result = await invoke<{ ok: boolean; created: { items: string[] } }>(page, 'doc:import', [exported.path])
      expect(result.ok).toBe(true)
      expect(result.created.items.length).toBeGreaterThan(0)

      const itemsAfter = (await invoke<{ items: unknown[] }>(page, 'library:snapshot')).items.length
      expect(itemsAfter).toBeGreaterThan(itemsBefore)
    }
  })

  test('importing plain text produces slides', async () => {
    const { page } = h

    const { slides } = await invoke<{ slides: Array<{ layers: Array<{ text?: string }> }> }>(
      page,
      'doc:importText',
      'First paragraph of the announcement.\n\nSecond paragraph here.\n\nAnd a third one.',
      null
    )

    expect(slides.length).toBe(3)
    expect(slides[0].layers[0].text).toContain('First paragraph')
  })
})

test.describe('settings and library integrity', () => {
  test('a settings patch is narrow and does not wipe siblings', async () => {
    const { page } = h

    const before = await invoke<{ bible: { threshold: number; defaultTranslation: string } }>(page, 'settings:get')
    await invoke(page, 'settings:patch', { bible: { threshold: 42 } })
    const after = await invoke<{ bible: { threshold: number; defaultTranslation: string } }>(page, 'settings:get')

    expect(after.bible.threshold).toBe(42)
    expect(after.bible.defaultTranslation).toBe(before.bible.defaultTranslation)
  })

  test('API keys never come back over IPC', async () => {
    const { page } = h

    await invoke(page, 'settings:setSecret', 'openai', 'sk-e2e-should-never-be-readable')
    const settings = await invoke<Record<string, unknown>>(page, 'settings:get')

    expect(JSON.stringify(settings)).not.toContain('sk-e2e-should-never-be-readable')
    expect((settings.ai as { providers: Record<string, { hasKey: boolean }> }).providers.openai.hasKey).toBe(true)

    await invoke(page, 'settings:clearSecret', 'openai')
    const cleared = await invoke<Record<string, unknown>>(page, 'settings:get')
    expect((cleared.ai as { providers: Record<string, { hasKey: boolean }> }).providers.openai.hasKey).toBe(false)
  })

  test('deleting an item moves it to recovery and it can be restored', async () => {
    const { page } = h

    const created = await page.evaluate(async () => {
      const s = (window as unknown as { __STORE__: { getState: () => Record<string, never> } }).__STORE__.getState() as unknown as {
        createItem: (p: Record<string, unknown>) => Promise<{ id: string }>
      }
      return s.createItem({ name: 'Disposable' })
    })

    await invoke(page, 'library:deleteItem', created.id)
    let snap = await invoke<{ items: Array<{ id: string }>; deleted: Array<{ id: string }> }>(page, 'library:snapshot')
    expect(snap.items.find((i) => i.id === created.id)).toBeUndefined()
    expect(snap.deleted.find((d) => d.id === created.id)).toBeDefined()

    await invoke(page, 'library:restoreItem', created.id)
    snap = await invoke<{ items: Array<{ id: string }>; deleted: Array<{ id: string }> }>(page, 'library:snapshot')
    expect(snap.items.find((i) => i.id === created.id)).toBeDefined()
  })
})
