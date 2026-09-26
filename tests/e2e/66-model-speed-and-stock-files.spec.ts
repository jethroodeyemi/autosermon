/**
 * Two things the operator could not see.
 *
 * The model picker offers Medium as "most accurate" and said nothing about
 * whether this computer can run it live. It cannot: measured here it takes
 * three times longer to transcribe a window than the window lasts, so the
 * driver drops most of the audio and the transcript arrives in pieces — which
 * looks exactly like a bad model rather than a slow one.
 *
 * And a stock clip's file name was taken from everything after the last dot in
 * its URL. A Commons derivative carries tracking parameters, so the name came
 * out as ".org&utm_campaign=api&utm_content=original" and the importer refused
 * it: "not an image, video or audio file".
 */
import { expect, test } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { MediaAsset, Settings } from '../../src/shared/types'

let h: Harness

/** The engine and models this machine already has, from the real profile. */
function borrowed(): { binary: string; models: string[] } | null {
  const root =
    process.platform === 'win32'
      ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'autosermon', 'models')
      : join(homedir(), '.config', 'autosermon', 'models')
  if (!existsSync(root)) return null
  const names = process.platform === 'win32' ? ['whisper-cli.exe', 'whisper.exe'] : ['whisper-cli', 'whisper']
  const binary = [join(root, 'bin'), root]
    .flatMap((dir) => names.map((n) => join(dir, n)))
    .find((p) => existsSync(p))
  const models = readdirSync(root)
    // Only models the app still offers; the profile may keep files it no longer lists.
    .filter((f) => f === 'ggml-small.bin' || f === 'ggml-base.bin')
    .map((f) => join(root, f))
  return binary && models.length ? { binary, models } : null
}

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
})

test('a model can be timed on this computer, and the answer is remembered', async () => {
  const have = borrowed()
  test.skip(!have, 'no whisper.cpp engine and model on this machine')

  const profile = join(h.userData, 'models')
  mkdirSync(profile, { recursive: true })
  for (const model of have!.models) {
    const local = join(profile, basename(model))
    if (!existsSync(local)) copyFileSync(model, local)
  }
  await invoke(h.page, 'settings:patch', { transcription: { localBinary: have!.binary } })

  const offered = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  const usable = offered.find((m) => m.installed)
  test.skip(!usable, 'the borrowed model is not one the app offers')

  const result = await invoke<{ ok: boolean; ms?: number; ratio?: number; error?: string }>(
    h.page,
    'transcribe:benchmarkModel',
    usable!.id
  )
  expect(result.ok, result.error ?? '').toBe(true)
  expect(result.ms, 'a timing of zero is not a measurement').toBeGreaterThan(0)
  expect(result.ratio, 'the ratio must be audio seconds per second of wall clock').toBeGreaterThan(0)

  // Remembered, because it costs real CPU and does not change until the
  // hardware does.
  const saved = (await invoke<Settings>(h.page, 'settings:get')).transcription.modelSpeed
  expect(saved[usable!.id], 'the measurement was not kept').toBeTruthy()
  expect(saved[usable!.id].ms).toBe(result.ms)
})

test('timing a model that is not installed says so instead of guessing', async () => {
  const offered = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  const missing = offered.find((m) => !m.installed)
  test.skip(!missing, 'every model this build offers is installed here')

  const result = await invoke<{ ok: boolean; error?: string }>(
    h.page,
    'transcribe:benchmarkModel',
    missing!.id
  )
  expect(result.ok).toBe(false)
  expect(result.error ?? '', 'the reason has to name the fix').toMatch(/install/i)
})

test('timing a model AutoSermon does not offer is refused', async () => {
  const result = await invoke<{ ok: boolean; error?: string }>(
    h.page,
    'transcribe:benchmarkModel',
    'whisper-not-a-model'
  )
  expect(result.ok).toBe(false)
  expect(result.error ?? '').toBeTruthy()
})

test('a stock file is named from the URL path, not from its tracking parameters', async () => {
  const found = await invoke<Array<Record<string, unknown>>>(h.page, 'stock:search', 'video', 'abstract').catch(
    () => [] as Array<Record<string, unknown>>
  )
  test.skip(found.length === 0, 'Wikimedia Commons is not reachable from here')

  const before = (await invoke<MediaAsset[]>(h.page, 'media:list')).length
  const saved = await invoke<{ ok: boolean; id?: string; error?: string }>(
    h.page,
    'stock:save',
    found[0],
    null
  )
  test.skip(
    !saved.ok && /reach|timed out|answered|no downloadable/i.test(saved.error ?? ''),
    'the download did not finish here'
  )
  /*
   * The failure this covers was a rejection by the importer, not a network
   * problem: the file arrived and was called something with no usable suffix.
   */
  expect(saved.error ?? '', 'a clip was refused as not being a media file').not.toMatch(
    /not an image, video or audio/i
  )
  expect(saved.ok, saved.error ?? '').toBe(true)

  await expect
    .poll(async () => (await invoke<MediaAsset[]>(h.page, 'media:list')).length, { timeout: 20_000 })
    .toBe(before + 1)

  const asset = (await invoke<MediaAsset[]>(h.page, 'media:list')).find((a) => a.id === saved.id)
  expect(asset?.kind, 'a clip must land as a video').toBe('video')
  expect(asset?.file ?? '', 'the stored file has no sensible extension').toMatch(/\.[a-z0-9]{2,5}$/i)
})
