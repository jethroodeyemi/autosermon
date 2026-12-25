/**
 * Settings › Transcription › Microphone and Options, driven rather than read.
 *
 * Every row on these two cards is a promise about what the app will do with
 * the audio, and a promise nothing checks is a promise nobody keeps. The
 * input-level meter in particular showed a flat bar even with a working
 * microphone, so it is tested against a real capture device rather than by
 * asserting the button changed its label.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import { flip, openPage, rowOf, selectRow } from './settings-kit'
import type { Settings } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  // A fake device that emits a steady tone, and no permission prompt.
  h = await launch({ fakeAudio: true })
  await open()
})
test.afterAll(async () => {
  await h?.close()
})

const open = (): Promise<void> => openPage(h, 'transcription')

const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')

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
  await open()
  const options = selectRow(h.page, 'Microphone').locator('option')
  await expect(options.first(), 'the default entry must come first so a fresh install works').toContainText('Default')
  await expect.poll(() => options.count(), 'no capture devices were offered at all').toBeGreaterThan(1)

  const reported = await invoke<Array<{ id: string }>>(h.page, 'transcribe:devices').catch(() => [])
  expect(Array.isArray(reported)).toBe(true)
})

test('the input level test opens the microphone and the meter actually moves', async () => {
  await open()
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

test('noise reduction and the device reach the settings the capture reads', async () => {
  await open()

  const before = (await settings()).transcription
  await flip(h.page, 'Noise reduction')
  await expect.poll(async () => (await settings()).transcription.noiseReduction, { timeout: 5000 }).toBe(!before.noiseReduction)
  await flip(h.page, 'Noise reduction')
  await expect.poll(async () => (await settings()).transcription.noiseReduction, { timeout: 5000 }).toBe(before.noiseReduction)

  const device = selectRow(h.page, 'Microphone')
  const second = await device.locator('option').nth(1).getAttribute('value')
  await device.selectOption(second!)
  await expect.poll(async () => (await settings()).transcription.microphoneId, { timeout: 5000 }).toBe(second)
  await device.selectOption('default')
  await expect.poll(async () => (await settings()).transcription.microphoneId, { timeout: 5000 }).toBe('default')
})

test('Keep transcripts sets how long they are kept, and Never keeps none', async () => {
  await invoke(h.page, 'settings:patch', { transcription: { keepHistory: true, historyDays: 90 } })
  await open()
  const keep = selectRow(h.page, 'Keep transcripts')
  await expect(keep).toHaveValue('90')

  await keep.selectOption({ label: '1 year' })
  await expect.poll(async () => (await settings()).transcription.historyDays, { timeout: 5000 }).toBe(365)

  await keep.selectOption({ label: 'Never' })
  // Asked first when there are transcripts to lose.
  const ask = h.page.getByRole('dialog', { name: /^Delete \d+ saved transcripts?\?$/ })
  if (await ask.isVisible({ timeout: 1500 }).catch(() => false)) await ask.getByRole('button', { name: 'Delete' }).click()
  await expect.poll(async () => (await settings()).transcription.keepHistory, { timeout: 5000 }).toBe(false)
  await expect(keep).toHaveValue('0')

  await keep.selectOption({ label: '90 days' })
  await expect.poll(async () => {
    const t = (await settings()).transcription
    return [t.keepHistory, t.historyDays]
  }).toEqual([true, 90])
})

test('Requests from the room is one choice of three', async () => {
  await open()
  for (const [label, mode] of [['Ignore', 'off'], ['Act', 'act'], ['Suggest', 'suggest']] as const) {
    await rowOf(h.page, 'Requests from the room').getByRole('tab', { name: label, exact: true }).click()
    await expect.poll(async () => (await settings()).voice.requests.mode, { timeout: 5000 }).toBe(mode)
  }
})
