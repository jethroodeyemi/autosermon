/**
 * Exhaustive settings sweep.
 *
 * 05-settings-behaviour proves that a handful of settings change what the app
 * DOES. This file is the breadth pass: it walks the entire settings tree and,
 * for every leaf, flips it and asserts the value survives both the write and a
 * reload from disk.
 *
 * That catches the class of bug where a control writes to a key nothing reads,
 * or a patch quietly drops a sibling — the same shape as the voice-command
 * key mismatch, where the settings page and the runtime disagreed about which
 * key held the value.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { Settings } from '../../src/shared/types'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from '../../src/shared/cloud'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

const get = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const patch = (p: unknown): Promise<Settings> => invoke<Settings>(h.page, 'settings:patch', p)

/** Builds a nested patch object from a dotted path. */
function nest(path: string[], value: unknown): Record<string, unknown> {
  return path.reduceRight<unknown>((acc, key) => ({ [key]: acc }), value) as Record<string, unknown>
}

function read(obj: unknown, path: string[]): unknown {
  return path.reduce<unknown>((acc, key) => (acc as Record<string, unknown>)?.[key], obj)
}

/**
 * Keys that are legitimately not round-trippable and why.
 * Anything else that fails the sweep is a real bug, not an exception.
 */
const SKIP = new Map<string, string>([
  // Secrets are write-only by design: settings:get must never return a key.
  ['ai.providers.cloud.hasKey', 'derived from secure storage'],
  ['ai.providers.openai.hasKey', 'derived from secure storage'],
  ['ai.providers.anthropic.hasKey', 'derived from secure storage'],
  ['ai.providers.gemini.hasKey', 'derived from secure storage'],
  ['ai.providers.groq.hasKey', 'derived from secure storage'],
  ['ai.providers.ollama.hasKey', 'derived from secure storage'],
  ['stream.hasKey', 'derived from secure storage'],
  // Identity assigned at first run; changing it would orphan the device.
  ['account.deviceId', 'assigned once at first run'],
  // Mirrors the entitlement snapshot, not an operator preference.
  ['account.plan', 'owned by the account service'],
  ['account.signedIn', 'owned by the account service'],
  ['account.email', 'owned by the account service'],
  ['version', 'schema version, bumped by migrations']
])

/** Collects every leaf in the settings tree as a dotted path plus its value. */
function leaves(obj: unknown, prefix: string[] = []): Array<{ path: string[]; value: unknown }> {
  const out: Array<{ path: string[]; value: unknown }> = []
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    return [{ path: prefix, value: obj }]
  }
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    out.push(...leaves(value, [...prefix, key]))
  }
  return out
}

/**
 * Numeric fields that hold one of a fixed set rather than a range.
 *
 * A nudge is the wrong move for these: 30fps and 60fps are both valid and 31
 * is not, so `value + 1` is correctly rejected and would be read as a
 * round-trip failure when the validation is doing its job. They still get
 * exercised — with the next value they are actually allowed to hold.
 */
const CHOICES: Record<string, readonly number[]> = {
  'transcription.sampleRate': [16000, 44100, 48000],
  'display.ndi.fps': [24, 30, 60],
  'stream.fps': [30, 60]
}

/** A different valid value for a leaf, or null when we cannot invent one. */
function flip(value: unknown, path: string[]): unknown {
  if (typeof value === 'boolean') return !value
  if (typeof value === 'number') {
    const choices = CHOICES[path.join('.')]
    if (choices) return choices.find((c) => c !== value) ?? null
    // Nudge rather than substitute: the settings service clamps each numeric
    // field to its own valid band, so an arbitrary constant would be clamped
    // and read as a round-trip failure when the clamp is working correctly.
    return Number.isInteger(value) ? value + 1 : value + 0.5
  }
  if (typeof value === 'string') return null // handled by targeted enum tests
  return null
}

test.describe('every setting round-trips', () => {
  test('booleans and numbers persist and survive a reload', async () => {
    const before = await get()
    const all = leaves(before)
    const testable = all.filter(
      ({ path, value }) =>
        !SKIP.has(path.join('.')) &&
        (typeof value === 'boolean' || typeof value === 'number') &&
        // `panels` holds pixel sizes written by drag, not operator settings.
        path[0] !== 'panels'
    )

    expect(testable.length, 'the sweep should find plenty to test').toBeGreaterThan(30)

    const failures: string[] = []
    for (const { path, value } of testable) {
      const next = flip(value, path)
      if (next === null) continue

      let target = next
      let written = await patch(nest(path, target))
      let got = read(written, path)

      /*
       * A field already sitting at the top of its band cannot be nudged up.
       * Nudging down is just as good a test of the round trip, and telling the
       * two cases apart is what keeps this from reporting a working clamp as a
       * broken setting.
       */
      if (got !== target && typeof value === 'number' && typeof target === 'number' && !CHOICES[path.join('.')]) {
        target = Number.isInteger(value) ? value - 1 : value - 0.5
        written = await patch(nest(path, target))
        got = read(written, path)
      }

      if (got !== target) {
        failures.push(
          `${path.join('.')}: wrote ${JSON.stringify(target)}, settings:patch returned ${JSON.stringify(got)}`
        )
        continue
      }
      const next2 = target

      // Read back through a fresh get, which is what the UI does on mount.
      const reread = read(await get(), path)
      if (reread !== next2) {
        failures.push(`${path.join('.')}: did not survive a re-read (${JSON.stringify(reread)})`)
      }

      await patch(nest(path, value))
    }

    expect(failures, `${failures.length} setting(s) did not round-trip:\n${failures.join('\n')}`).toEqual([])
    console.log(`[settings] ${testable.length} boolean/number settings round-tripped`)
  })

  test('a narrow patch never disturbs a sibling', async () => {
    // The bug this guards: a page writing one field and clobbering the rest of
    // its section, which only shows up after a restart.
    const before = await get()
    await patch({ bible: { threshold: 71 } })
    const after = await get()

    expect(after.bible.threshold).toBe(71)
    expect(after.bible.defaultTranslation).toBe(before.bible.defaultTranslation)
    expect(after.bible.paraphrase).toEqual(before.bible.paraphrase)
    expect(after.transcription).toEqual(before.transcription)
    expect(after.display.web.port).toBe(before.display.web.port)

    await patch({ bible: { threshold: before.bible.threshold } })
  })

  test('every string enum accepts each of its documented values', async () => {
    const cases: Array<{ path: string[]; values: readonly string[] }> = [
      { path: ['ui', 'theme'], values: ['dark', 'light'] },
      { path: ['ui', 'view'], values: ['grid', 'list'] },
      { path: ['transcription', 'mode'], values: ['cloud', 'local', 'remote'] },
      {
        path: ['transcription', 'cloudProvider'],
        values: [...(CLOUD_TRANSCRIPTION_LIVE ? ['autosermon'] : []), 'openai', 'groq', 'gemini']
      },
      { path: ['bible', 'searchMode'], values: ['online', 'offline'] },
      { path: ['bible', 'paraphrase', 'mode'], values: ['online', 'offline'] },
      // '' is "no provider chosen". Cloud is a value only while Cloud AI is live.
      {
        path: ['ai', 'defaultProvider'],
        values: ['', ...(CLOUD_AI_LIVE ? ['cloud'] : []), 'openai', 'anthropic', 'gemini', 'groq', 'ollama']
      },
      { path: ['network', 'syncMode'], values: ['off', 'master', 'slave', 'peer'] },
      { path: ['version_channel'], values: ['main', 'beta', 'nightly'] }
    ]

    const failures: string[] = []
    for (const { path, values } of cases) {
      const original = read(await get(), path)
      for (const value of values) {
        const written = await patch(nest(path, value))
        const got = read(written, path)
        if (got !== value) failures.push(`${path.join('.')} rejected "${value}" (kept ${JSON.stringify(got)})`)
      }
      await patch(nest(path, original))
    }
    expect(failures, failures.join('\n')).toEqual([])
  })

  test('a default provider of AutoSermon Cloud is kept exactly while Cloud AI is live', async () => {
    // While Cloud AI is not live a patch naming it must not leave every AI
    // feature failing against a service that is not there. Once it is live,
    // choosing it is a real choice and sticks. (A file saved before Cloud AI
    // went live, where it was the shipped default, is cleared by migration 3.)
    const after = await patch({ ai: { defaultProvider: 'cloud' } })
    expect(after.ai.defaultProvider).toBe(CLOUD_AI_LIVE ? 'cloud' : '')
    await patch({ ai: { defaultProvider: '' } })
  })

  test('an invalid enum value is rejected rather than stored', async () => {
    const before = (await get()).transcription.mode
    // A corrupt settings file or a bad API call must not leave the app in a
    // mode no driver can satisfy.
    const after = await patch({ transcription: { mode: 'telepathy' } })
    expect(after.transcription.mode).toBe(before)
  })

  test('out-of-range numbers are clamped, not stored raw', async () => {
    const tooBig = await patch({ bible: { threshold: 5000 } })
    expect(tooBig.bible.threshold).toBeLessThanOrEqual(100)

    const negative = await patch({ bible: { threshold: -20 } })
    expect(negative.bible.threshold).toBeGreaterThanOrEqual(0)

    await patch({ bible: { threshold: 80 } })
  })
})

test.describe('secrets never leak', () => {
  test('a stored provider key is never returned over IPC', async () => {
    await invoke(h.page, 'settings:setSecret', 'openai', 'sk-test-do-not-leak-123456')
    const s = await get()
    const serialised = JSON.stringify(s)

    expect(serialised).not.toContain('sk-test-do-not-leak')
    // The flag may be reported; the value may not.
    expect(s.ai.providers.openai.hasKey).toBe(true)

    await invoke(h.page, 'settings:clearSecret', 'openai')
    expect((await get()).ai.providers.openai.hasKey).toBe(false)
  })
})

test.describe('reset', () => {
  test('settings:reset restores defaults without destroying the library', async () => {
    await patch({ ui: { thumbWidth: 399 }, bible: { threshold: 42 } })
    const items = await invoke<{ items: unknown[] }>(h.page, 'library:snapshot')

    const fresh = await invoke<Settings>(h.page, 'settings:reset')
    expect(fresh.ui.thumbWidth).not.toBe(399)
    expect(fresh.bible.threshold).not.toBe(42)

    const after = await invoke<{ items: unknown[] }>(h.page, 'library:snapshot')
    expect(after.items.length, 'a settings reset must not touch the library').toBe(items.items.length)
  })
})
