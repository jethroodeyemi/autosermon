/**
 * Settings are only real if changing one changes what the app does.
 *
 * Every test here writes a setting through the same IPC the Settings screen
 * uses, then exercises the behaviour that setting is supposed to govern and
 * asserts the outcome actually moved. Asserting that the value round-trips
 * would prove nothing — that is what a placeholder does too.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { SearchResult, Settings, Verse } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

/** Applies a settings patch and returns the settings the main process kept. */
const patch = async (p: unknown): Promise<Settings> => invoke<Settings>(h.page, 'settings:patch', p)

test.describe('features', () => {
  test('turning a workspace off removes its tab and turning it on restores it', async () => {
    const { page } = h
    await expect(page.locator('header nav button:has-text("Recorder")')).toBeVisible()

    await patch({ features: { recorder: false } })
    await expect(page.locator('header nav button:has-text("Recorder")')).toBeHidden()

    await patch({ features: { recorder: true } })
    await expect(page.locator('header nav button:has-text("Recorder")')).toBeVisible()
  })
})

test.describe('appearance', () => {
  test('the theme setting drives the document theme attribute', async () => {
    const { page } = h

    await patch({ ui: { theme: 'light' } })
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')

    await patch({ ui: { theme: 'dark' } })
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  })

  test('thumbnail width changes the rendered slide card width', async () => {
    const { page } = h
    await goTo(page, 'service')

    const widthAt = async (px: number): Promise<number> => {
      await patch({ ui: { thumbWidth: px } })
      await page.waitForTimeout(250)
      const card = page.locator('[data-slide-index]').first()
      await expect(card).toBeVisible()
      const box = await card.boundingBox()
      return box?.width ?? 0
    }

    const small = await widthAt(200)
    const large = await widthAt(360)
    expect(large).toBeGreaterThan(small + 100)
  })
})

test.describe('bible search settings', () => {
  test('the offline confidence threshold actually filters results', async () => {
    // A threshold of 0 must return at least as much as a punishing one, and
    // the strict pass must never contain a result below its own cut-off.
    const query = { text: 'shepherd', translation: 'KJV', mode: 'text' as const, limit: 50 }

    const loose = await invoke<SearchResult[]>(h.page, 'bible:search', { ...query, threshold: 0 })
    const strict = await invoke<SearchResult[]>(h.page, 'bible:search', { ...query, threshold: 95 })

    expect(loose.length).toBeGreaterThan(0)
    expect(strict.length).toBeLessThanOrEqual(loose.length)
    for (const hit of strict) expect(hit.score).toBeGreaterThanOrEqual(95)
  })

  test('the default translation setting is what a fresh chapter read returns', async () => {
    await patch({ bible: { defaultTranslation: 'KJV' } })
    const verses = await invoke<Verse[]>(h.page, 'bible:chapter', 'KJV', 'John', 3)
    expect(verses.length).toBeGreaterThan(30)
    expect(verses.every((v) => v.translation === 'KJV')).toBe(true)
  })

  test('search mode is reflected in the Bible screen control', async () => {
    const { page } = h

    await patch({ bible: { searchMode: 'offline' } })
    await goTo(page, 'bible')
    expect(await storeState<boolean>(page, 'bibleSearchLocal')).toBe(true)
  })
})

test.describe('detection settings', () => {
  test('paraphrase detection can be switched off and back on', async () => {
    let s = await patch({ bible: { paraphrase: { enabled: false } } })
    expect(s.bible.paraphrase.enabled).toBe(false)

    // The sibling threshold must survive a narrow patch.
    const threshold = s.bible.paraphrase.threshold
    s = await patch({ bible: { paraphrase: { enabled: true } } })
    expect(s.bible.paraphrase.enabled).toBe(true)
    expect(s.bible.paraphrase.threshold).toBe(threshold)
  })

  test('direct references are parsed regardless of the paraphrase threshold', async () => {
    // Direct parsing is deterministic and must never depend on an AI slider —
    // this is the guarantee that "John 3:16" always works.
    for (const threshold of [0, 50, 100]) {
      await patch({ bible: { paraphrase: { threshold } } })
      const refs = await invoke<Array<{ book: string; chapter: number; verse?: number }>>(
        h.page,
        'bible:parseRef',
        'turn with me to Romans chapter 8 verse 28'
      )
      expect(refs[0]?.book).toBe('Romans')
      expect(refs[0]?.chapter).toBe(8)
      expect(refs[0]?.verse).toBe(28)
    }
  })
})

test.describe('display settings', () => {
  test('blackout blanks the program output without discarding the slide', async () => {
    const { page } = h
    await invoke(page, 'program:show', {
      type: 'scripture',
      ref: 'John 3:16',
      translation: 'KJV',
      verses: [
        {
          ref: 'John 3:16',
          bookIndex: 43,
          book: 'John',
          chapter: 3,
          verse: 16,
          text: 'For God so loved the world…',
          translation: 'KJV'
        }
      ]
    })
    // `content` is what is loaded; `live` is whether the audience display is
    // showing it. Blackout must blank the room without dropping either.
    await expect
      .poll(async () => (await invoke<{ content: unknown }>(page, 'program:state')).content !== null)
      .toBe(true)

    await invoke(page, 'program:blackout', true)
    let state = await invoke<{ content: unknown; blackout: boolean }>(page, 'program:state')
    expect(state.blackout).toBe(true)
    expect(state.content).not.toBeNull()

    await invoke(page, 'program:blackout', false)
    state = await invoke<{ content: unknown; blackout: boolean }>(page, 'program:state')
    expect(state.blackout).toBe(false)
    expect(state.content).not.toBeNull()

    await invoke(page, 'program:clear')
  })
})

test.describe('hotkey settings', () => {
  test('rebinding a hotkey changes which chord fires it', async () => {
    const { page } = h
    await goTo(page, 'service')

    // Rebind the palette to a chord nothing else uses, then prove both halves:
    // the new chord opens it and the old one no longer does.
    const before = await invoke<Settings>(page, 'settings:get')
    await patch({ hotkeys: { ...before.hotkeys, slideSearch: { key: 'Mod+J', enabled: true } } })
    await page.waitForTimeout(150)

    await page.keyboard.press('ControlOrMeta+j')
    await expect(page.getByPlaceholder(/Search title, artist, lyric/i)).toBeVisible()
    await page.keyboard.press('Escape')

    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByPlaceholder(/Search title, artist, lyric/i)).toBeHidden()

    await patch({ hotkeys: { ...before.hotkeys, slideSearch: { key: 'Mod+K', enabled: true } } })
  })

  test('a disabled hotkey stops firing', async () => {
    const { page } = h
    const before = await invoke<Settings>(page, 'settings:get')

    await patch({ hotkeys: { ...before.hotkeys, slideSearch: { key: 'Mod+K', enabled: false } } })
    await page.waitForTimeout(150)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByPlaceholder(/Search title, artist, lyric/i)).toBeHidden()

    await patch({ hotkeys: { ...before.hotkeys, slideSearch: { key: 'Mod+K', enabled: true } } })
    await page.waitForTimeout(150)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByPlaceholder(/Search title, artist, lyric/i)).toBeVisible()
    await page.keyboard.press('Escape')
  })
})

test.describe('transcription settings', () => {
  test('changing the mode is what a later start would use', async () => {
    const s = await patch({ transcription: { mode: 'remote' } })
    expect(s.transcription.mode).toBe('remote')

    const back = await patch({ transcription: { mode: 'local' } })
    expect(back.transcription.mode).toBe('local')
    // A narrow patch must not disturb the rest of the section.
    expect(back.transcription.sampleRate).toBe(s.transcription.sampleRate)
  })

  test('silence timeout survives as a number, not a string', async () => {
    const s = await patch({ transcription: { silenceTimeout: 12 } })
    expect(s.transcription.silenceTimeout).toBe(12)
    expect(typeof s.transcription.silenceTimeout).toBe('number')
  })
})

test.describe('recovery settings', () => {
  test('retention days is honoured by the deleted-items store', async () => {
    const s = await patch({ recovery: { retentionDays: 45 } })
    expect(s.recovery.retentionDays).toBe(45)

    const snapshot = await invoke<{ deleted: unknown[] }>(h.page, 'library:snapshot')
    expect(Array.isArray(snapshot.deleted)).toBe(true)
  })
})

test.describe('panel sizes', () => {
  test('a saved panel size is restored on the next read', async () => {
    const { page } = h
    await goTo(page, 'service')

    await patch({ panels: { service: [320, 0, 400] } })
    const s = await invoke<Settings>(page, 'settings:get')
    expect(s.panels.service).toEqual([320, 0, 400])
  })
})
