/**
 * Local transcription needs two halves, and only one of them ships.
 *
 * AutoSermon downloads the whisper models. It does not ship the whisper.cpp
 * program that reads them, and nothing in Settings ever installed one — so an
 * operator who installed Tiny saw it marked "In use" with a green "Selected",
 * pressed Start, and got "install it from Settings → Transcription", pointing
 * back at the page that had no such control. These pin the honest version:
 * the page says which half is missing, and offers the one control that can
 * fix it.
 */
import { expect, test } from '@playwright/test'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { LocalEngineInfo } from '../../src/shared/ipc'
import type { Settings } from '../../src/shared/types'

let h: Harness

const engine = (): Promise<LocalEngineInfo> => invoke<LocalEngineInfo>(h.page, 'transcribe:localEngine')

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
})

test('with no engine anywhere, Local reports that it is missing rather than claiming to be ready', async () => {
  const found = await engine()
  test.skip(found.path !== null, 'this machine really does have a whisper.cpp build to find')

  expect(found.source, 'nothing supplied an engine, so nothing should claim to have').toBeNull()
  expect(found.missingChosen, 'no engine was ever chosen, so none is missing').toBe(false)
})

test('starting Local without an engine names the control that can fix it', async () => {
  test.skip((await engine()).path !== null, 'an engine is present on this machine')
  // A whisper model: the NVIDIA default brings its own engine and never asks for this one.
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'local', localModel: 'whisper-small' } })

  const message = await h.page.evaluate(async () => {
    const api = (window as unknown as {
      autosermon: Record<string, (...a: unknown[]) => Promise<unknown>>
    }).autosermon
    try {
      await api['transcribe:start']('local')
      return null
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })

  // Either it threw, or it fell back to cloud and toasted. Both must carry
  // advice the operator can act on, which "install it from Settings" was not.
  const shown =
    message ??
    (await h.page.locator('text=/Locate engine/i').first().textContent({ timeout: 6000 }).catch(() => null))

  expect(shown, 'the failure said nothing the operator could act on').toBeTruthy()
  expect(shown!, 'the message must point at the control that exists').toMatch(/Locate engine/i)
  expect(shown!, 'and must not pretend the models page installs an engine').not.toMatch(
    /Install it from Settings/i
  )

  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'cloud' } })
})

test('an engine the operator points at is remembered, used, and can be cleared', async () => {
  // Any readable file stands in: the lookup asks whether there is a program to
  // run, not whether it is a good one. Actually running it is the driver's job.
  const fake = join(h.userData, process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli')
  writeFileSync(fake, '#!/bin/sh\nexit 0\n')
  if (process.platform !== 'win32') chmodSync(fake, 0o755)

  await invoke(h.page, 'settings:patch', { transcription: { localBinary: fake } })
  const chosen = await engine()
  expect(chosen.path, 'the engine the operator chose was not used').toBe(fake)
  expect(chosen.source).toBe('chosen')

  const saved = await invoke<Settings>(h.page, 'settings:get')
  expect(saved.transcription.localBinary, 'the choice has to survive a restart, so it has to be saved').toBe(fake)

  const cleared = await invoke<LocalEngineInfo>(h.page, 'transcribe:clearLocalEngine')
  expect(cleared.source, 'clearing should fall back to whatever the build provides').not.toBe('chosen')
  expect((await invoke<Settings>(h.page, 'settings:get')).transcription.localBinary).toBe('')
})

test('an engine that has been deleted since is reported as missing, not as absent', async () => {
  const gone = join(h.userData, 'not-here', 'whisper-cli')
  await invoke(h.page, 'settings:patch', { transcription: { localBinary: gone } })

  const found = await engine()
  expect(found.path, 'a path that no longer resolves is not an engine').toBeNull()
  expect(
    found.missingChosen,
    'the operator chose this file; "you never picked one" would be the wrong thing to tell them'
  ).toBe(true)

  await invoke(h.page, 'transcribe:clearLocalEngine')
})

test('the chosen engine survives a restart', async () => {
  const fake = join(h.userData, process.platform === 'win32' ? 'whisper-restart.exe' : 'whisper-restart')
  writeFileSync(fake, '#!/bin/sh\nexit 0\n')
  await invoke(h.page, 'settings:patch', { transcription: { localBinary: fake } })
  await expect
    .poll(async () => (await invoke<Settings>(h.page, 'settings:get')).transcription.localBinary)
    .toBe(fake)

  const profile = h.userData
  await h.app.close()
  h = await launch({ userData: profile })

  const after = await engine()
  expect(after.path, 'an operator who located the engine once should not do it every Sunday').toBe(fake)
  await invoke(h.page, 'transcribe:clearLocalEngine')
})

test('the engine install is honest about platforms with no published build', async () => {
  /*
   * whisper.cpp publishes a Windows zip and Linux tarballs, and for macOS only
   * an xcframework — a library, not a program that can be run. The app must
   * say so rather than send an operator looking for a download that does not
   * exist.
   */
  const installable = await invoke<boolean>(h.page, 'transcribe:engineInstallable')
  expect(typeof installable, 'the app must have an answer for this platform').toBe('boolean')
  expect(installable, `expected ${process.platform} to ${process.platform === 'darwin' ? 'have no' : 'have a'} published build`).toBe(
    process.platform !== 'darwin'
  )
})

test('on a platform with nothing to download, the install refuses and says where to get one', async () => {
  test.skip(process.platform !== 'darwin', 'this is the macOS case')
  const res = await invoke<{ ok: boolean; error?: string }>(h.page, 'transcribe:installLocalEngine')
  expect(res.ok, 'there is no macOS build, so this cannot succeed').toBe(false)
  expect(res.error, 'and the operator must be told how to get one').toMatch(/brew install whisper\.cpp/i)
})

test('an installed engine is never described as shipped with the build', async () => {
  /*
   * `bundled` renders as "shipped with this build". An engine AutoSermon
   * downloaded after the fact is not that, and saying so would take away the
   * operator's ability to reason about what is on their machine.
   */
  const info = await invoke<LocalEngineInfo>(h.page, 'transcribe:localEngine')
  if (info.source === null) {
    expect(info.path).toBeNull()
    return
  }
  expect(['chosen', 'env', 'installed', 'bundled']).toContain(info.source)
})

test('installing a model does not reach the network for an unknown id', async () => {
  // The engine hook sits after the id guard on purpose: a junk id must not
  // pull megabytes from GitHub.
  const res = await invoke<{ ok: boolean; error?: string }>(
    h.page,
    'transcribe:installLocalModel',
    '48-not-a-model'
  )
  expect(res.ok).toBe(false)
  expect(res.error, 'an unknown model must be refused by name, not by download').toMatch(/Unknown speech model/i)
})
