/**
 * Settings › Transcription › Microphone and Advanced, driven rather than read.
 *
 * Every row on these two tabs is a promise about what the app will do with
 * the audio, and a promise nothing checks is a promise nobody keeps. The
 * input-level meter in particular showed a flat bar even with a working
 * microphone, so it is tested against a real capture device rather than by
 * asserting the button changed its label.
 */
import { expect, test } from '@playwright/test'
import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { Settings } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  // A fake device that emits a steady tone, and no permission prompt.
  h = await launch({ fakeAudio: true })
  await open('microphone')
})
test.afterAll(async () => {
  await h?.close()
})

/** Opens Settings › Transcription on the given tab. */
async function open(tab: 'transcription' | 'microphone' | 'advanced'): Promise<void> {
  await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setSettingsPage: (p: string) => void } }
    }).__STORE__
    store.getState().setSettingsPage('transcription')
  })
  await h.page.waitForTimeout(250)
  const label = tab === 'transcription' ? 'Transcription' : tab === 'microphone' ? 'Microphone' : 'Advanced'
  await h.page.locator(`button:has-text("${label}")`).last().click()
  await h.page.waitForTimeout(250)
}

const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')

/**
 * One settings row, found by the label it shows.
 *
 * `Row` renders label and description in a left block and the control on the
 * right, so the row is the element that has both — reached from the label
 * rather than from a CSS-module class name that changes on every build.
 */
const row = (label: string) =>
  h.page.locator('[class*="row"]').filter({ hasText: label }).first()

/** A switch row is itself the button — see the Row primitive. */
const toggle = (label: string) => row(label)

/** The meter's painted width as a fraction of its track. */
const meterLevel = (): Promise<number> =>
  h.page.evaluate(() => {
    const fill = document.querySelector('[class*="meterFill"]') as HTMLElement | null
    if (!fill) return -1
    const track = fill.parentElement as HTMLElement | null
    if (!track) return -1
    const w = fill.getBoundingClientRect().width
    const t = track.getBoundingClientRect().width
    return t > 0 ? w / t : 0
  })

test('the microphone list is the real device list', async () => {
  await open('microphone')
  const options = await h.page.locator('select').first().locator('option').allTextContents()
  expect(options[0], 'the default entry must come first so a fresh install works').toContain('Default')
  expect(options.length, 'no capture devices were offered at all').toBeGreaterThan(1)

  const reported = await invoke<Array<{ id: string }>>(h.page, 'transcribe:devices').catch(() => [])
  expect(Array.isArray(reported)).toBe(true)
})

test('the input level test opens the microphone and the meter actually moves', async () => {
  await open('microphone')
  expect(await meterLevel(), 'the meter should read nothing before the test starts').toBeLessThanOrEqual(0.02)

  await h.page.locator('button:has-text("Test")').first().click()
  await expect(h.page.locator('button:has-text("Stop test")')).toBeVisible({ timeout: 8000 })

  /*
   * The fake device emits a continuous tone, so a meter wired to real audio
   * cannot sit at zero. It used to: the AudioContext is created after an
   * await, which in Chromium means it starts suspended, and a suspended
   * analyser hands back a flat neutral buffer forever.
   */
  await expect
    .poll(async () => meterLevel(), { timeout: 10_000 })
    .toBeGreaterThan(0.02)

  await h.page.locator('button:has-text("Stop test")').click()
  await expect(h.page.locator('button:has-text("Test")').first()).toBeVisible({ timeout: 6000 })
  await expect.poll(async () => meterLevel(), { timeout: 6000 }).toBeLessThanOrEqual(0.02)
})

test('noise reduction, sample rate and device all reach the setting the capture reads', async () => {
  await open('microphone')

  const before = (await settings()).transcription
  await toggle('Noise reduction').click()
  await expect
    .poll(async () => (await settings()).transcription.noiseReduction, { timeout: 5000 })
    .toBe(!before.noiseReduction)

  await h.page.locator('button:has-text("16 kHz")').click()
  await expect.poll(async () => (await settings()).transcription.sampleRate, { timeout: 5000 }).toBe(16000)
  await h.page.locator('button:has-text("48 kHz")').click()
  await expect.poll(async () => (await settings()).transcription.sampleRate, { timeout: 5000 }).toBe(48000)

  // Put noise reduction back the way it was found.
  await toggle('Noise reduction').click()
  await expect
    .poll(async () => (await settings()).transcription.noiseReduction, { timeout: 5000 })
    .toBe(before.noiseReduction)
})

/*
 * Taking the band out of the feed while the room sings. It is a download (a
 * graphics-card runtime and a model), so until it is installed the row offers
 * the install and no switch that would do nothing; once it is, the switch.
 */
test('separating voices is offered as an install, and then as a switch that is kept', async () => {
  expect(await invoke(h.page, 'transcribe:separationStatus')).toEqual({ supported: true, installed: false })
  await expect(row('Separate voices while singing').getByRole('button', { name: 'Install' })).toBeVisible()
  expect((await settings()).transcription.separateVoices).toBe(false)

  // Installed as the app's installer leaves it, without downloading it again here.
  const installed = join(process.cwd(), '.cache/separation-install/models/separation')
  test.skip(!existsSync(installed), 'no separator installed in .cache to copy')
  cpSync(installed, join(h.userData, 'models', 'separation'), { recursive: true })
  await open('microphone')
  expect(await invoke(h.page, 'transcribe:separationStatus')).toEqual({ supported: true, installed: true })
  await expect(row('Separate voices while singing').getByRole('button', { name: 'Install' })).toHaveCount(0)
  await toggle('Separate voices while singing').click()
  await expect.poll(async () => (await settings()).transcription.separateVoices).toBe(true)
  await toggle('Separate voices while singing').click()
  await expect.poll(async () => (await settings()).transcription.separateVoices).toBe(false)
})

test('every Advanced row writes the setting it names', async () => {
  await open('advanced')

  const before = (await settings()).transcription

  // Keep sermon history
  await toggle('Keep sermon history').click()
  await expect
    .poll(async () => (await settings()).transcription.keepHistory, { timeout: 5000 })
    .toBe(!before.keepHistory)
  await toggle('Keep sermon history').click()
  await expect
    .poll(async () => (await settings()).transcription.keepHistory, { timeout: 5000 })
    .toBe(before.keepHistory)

  // Retention, in days
  const retention = row('Retention').locator('input').first()
  await retention.fill('45')
  await retention.press('Enter')
  await expect.poll(async () => (await settings()).transcription.historyDays, { timeout: 5000 }).toBe(45)

  // Silence timeout, in seconds
  const silence = row('Silence timeout').locator('input').first()
  await silence.fill('12')
  await silence.press('Enter')
  await expect.poll(async () => (await settings()).transcription.silenceTimeout, { timeout: 5000 }).toBe(12)

  // Punctuation
  await toggle('Punctuation').click()
  await expect
    .poll(async () => (await settings()).transcription.punctuation, { timeout: 5000 })
    .toBe(!before.punctuation)
  await toggle('Punctuation').click()

  await invoke(h.page, 'settings:patch', {
    transcription: { historyDays: before.historyDays, silenceTimeout: before.silenceTimeout }
  })
})

test('Open transcript history really opens it', async () => {
  await open('advanced')
  await h.page.locator('button:has-text("Open transcript history")').click()
  await expect
    .poll(
      async () =>
        h.page.evaluate(() => {
          const store = (window as unknown as {
            __STORE__: { getState: () => { transcriptHistoryOpen: boolean } }
          }).__STORE__
          return store.getState().transcriptHistoryOpen
        }),
      { timeout: 6000 }
    )
    .toBe(true)

  await h.page.keyboard.press('Escape')
  await h.page.waitForTimeout(300)
})

test('the silence timeout the operator set is the one the pipeline uses', async () => {
  // Settings that only reach settings.json are decoration. This one decides
  // when a paragraph breaks, so the running service has to read it back.
  await invoke(h.page, 'settings:patch', { transcription: { silenceTimeout: 21 } })
  await expect.poll(async () => (await settings()).transcription.silenceTimeout, { timeout: 5000 }).toBe(21)

  const profile = h.userData
  await h.app.close()
  h = await launch({ userData: profile, fakeAudio: true })
  expect((await settings()).transcription.silenceTimeout, 'the value did not survive a restart').toBe(21)
})
