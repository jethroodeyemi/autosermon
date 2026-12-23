/**
 * Settings → Transcription → Local: the speech engine and the models.
 *
 * Local needs two halves, an engine and a model, and this page offers the
 * control for each: Get engine, Locate engine, Clear, Update engine, Install,
 * Use, Remove, Check speed, Retry. Every one is pressed here and followed to
 * what it did — the files in the models folder, the setting main saves, the
 * request the app made, the toast it showed.
 *
 * The internet is taken away from the main process (stubFetch), so a click that
 * starts a download is answered by the spec and nothing real is fetched. The
 * speech engine is a stand-in file wherever only its presence matters. On
 * Windows the successful Get engine runs a real program, a copy of curl.exe
 * inside a zip, because the app proves an engine by running it.
 */
import { expect, test } from '@playwright/test'
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { cpus } from 'node:os'
import { zipSync } from 'fflate'
import { nativeFor, nvidiaModel } from '../../src/main/services/transcription/nvidia/install'
import { invoke, launch, type Harness } from './helpers'
import type { LocalEngineInfo } from '../../src/shared/ipc'
import {
  button,
  dialog,
  dialogAsked,
  failIpc,
  fetched,
  ipcCalls,
  openPage,
  setting,
  spyIpc,
  stubFetch,
  stubOpenDialog,
  toast,
  type FetchRule
} from './settings-kit'

let h: Harness

const EXE = process.platform === 'win32' ? '.exe' : ''
/** The one machine the project's Windows engine archive is built for, which lets a real program be unpacked and run. */
const WIN_X64 = process.platform === 'win32' && process.arch === 'x64'
const BASE_BYTES = 147_951_465
const SMALL_BYTES = 487_601_967

const SPIED = [
  'transcribe:installLocalEngine',
  'transcribe:chooseLocalEngine',
  'transcribe:clearLocalEngine',
  'transcribe:installLocalModel',
  'transcribe:removeLocalModel',
  'transcribe:benchmarkModel',
  'transcribe:setupModel',
  'transcribe:localModels'
]

test.beforeAll(async () => {
  h = await launch()
  await spyIpc(h, SPIED)
})

test.afterAll(async () => {
  await h?.close()
})

/* ------------------------------------------------------------- the rig */

const models = (): string => join(h.userData, 'models')
const engineOn = (): Promise<LocalEngineInfo> => invoke<LocalEngineInfo>(h.page, 'transcribe:localEngine')

/** A file of the size a model has, which is how the app tells an installed model from a partial one. */
function haveModel(file: string, bytes: number): void {
  mkdirSync(models(), { recursive: true })
  const path = join(models(), file)
  writeFileSync(path, '')
  truncateSync(path, bytes)
}

/** A file the app will take for an engine: any readable file with something in it. */
function fakeEngine(where: string, name = `whisper-cli${EXE}`): string {
  mkdirSync(where, { recursive: true })
  const path = join(where, name)
  // Not a program on Windows; a script that fails where scripts run, so a speed check cannot succeed on it.
  writeFileSync(path, '#!/bin/sh\nexit 1\n')
  chmodSync(path, 0o755)
  return path
}

/** The newest toast with this text: an earlier test's copy of the same message can still be on screen. */
const toastText = (text: string | RegExp) => toast(h.page, text).last()
const row = (name: RegExp) => h.page.locator('[class*="listRow"]').filter({ hasText: name })
const engineRow = () => row(/^Speech engine/)
const modelRow = (name: string) => row(new RegExp(`^${name}`))

/** Leaves the Transcription page and comes back, so every list is read afresh. */
async function reopen(): Promise<void> {
  await openPage(h, 'recorder')
  await openPage(h, 'transcription')
  await expect(h.page.getByRole('tab', { name: 'Local', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(engineRow()).toBeVisible()
}

/** Every test starts from a profile with no engine, no model, no network, and Small chosen. */
test.beforeEach(async () => {
  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'local', localModel: 'whisper-small', localBinary: '', language: 'en', modelSpeed: {} }
  })
  // Retried: on Windows a virus scan of a model just written can hold it for a moment.
  rmSync(models(), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  await stubFetch(h, [])
  await stubOpenDialog(h, [])
  await spyIpc(h, SPIED)
  for (const key of SPIED) await failIpc(h, key, 0)
  await invoke(h.page, 'transcribe:clearLocalEngine')
  const engine = await engineOn()
  test.skip(engine.path !== null, `this computer already has a speech engine (${engine.source})`)
  await reopen()
})

const installable = (): Promise<boolean> => invoke<boolean>(h.page, 'transcribe:engineInstallable')

/* --------------------------------------------------------- engine row */

test.describe('the engine row', () => {
  test('is not there for the default NVIDIA model, which brings its own, unless an engine is installed', async () => {
    test.skip(process.platform === 'darwin', 'the NVIDIA models are not offered on a Mac')
    await invoke(h.page, 'settings:patch', { transcription: { localModel: 'nvidia-nemotron-parakeet' } })
    await openPage(h, 'recorder')
    await openPage(h, 'transcription')
    await expect(modelRow('Small')).toBeVisible()
    await expect(engineRow()).toHaveCount(0)
    await expect(h.page.getByText(/Without an engine, Local uses Cloud/)).toHaveCount(0)

    // One that is there can still be changed.
    fakeEngine(join(models(), 'bin'))
    await reopen()
    await expect(button(engineRow(), 'Change engine')).toBeVisible()
    await expect(engineRow().getByText('Needed')).toHaveCount(0)
  })

  test('with a Whisper model and no engine it says Needed, and what happens without one', async () => {
    await expect(engineRow().getByText('Needed')).toBeVisible()
    const note = h.page.getByText(/Without an engine, Local uses Cloud if a key is saved/)
    await expect(note).toBeVisible()
    if (await installable()) {
      await expect(note).toHaveText('Without an engine, Local uses Cloud if a key is saved')
      await expect(button(engineRow(), /^Get engine/)).toBeVisible()
    } else if (process.platform === 'darwin') {
      await expect(note).toContainText('brew install whisper.cpp')
    } else {
      await expect(note).toContainText('Use Locate engine to choose one.')
    }
    await expect(button(engineRow(), 'Locate engine')).toBeVisible()
  })
})

/* ----------------------------------------------------------- Get engine */

test.describe('Get engine', () => {
  test.beforeEach(async () => {
    test.skip(!(await installable()), 'the project publishes no engine build for this computer')
  })

  test('with no internet it says so, and the button can be pressed again', async () => {
    await stubFetch(h, [{ match: 'api\\.github\\.com', waitMs: 600 }])
    const get = button(engineRow(), /^Get engine/)
    await get.click()
    await expect(button(engineRow(), 'Getting…')).toBeDisabled()

    await expect(toastText('Could not download the speech engine. Check the internet connection.')).toBeVisible()
    await expect(get).toBeEnabled()
    expect(await ipcCalls(h, 'transcribe:installLocalEngine')).toEqual([[{ replace: false }]])
    expect((await fetched(h)).some((url) => /api\.github\.com\/repos\/ggml-org\/whisper\.cpp\/releases/.test(url))).toBe(true)
    await expect(engineRow().getByText('Needed')).toBeVisible()
  })

  test('with no build for this computer it points at Locate engine', async () => {
    await stubFetch(h, [{ match: 'api\\.github\\.com', json: { assets: [] } }])
    await button(engineRow(), /^Get engine/).click()
    await expect(toastText(/No speech engine to download for this computer\. Use .Locate engine. in Settings → Transcription\./)).toBeVisible()
    await expect(engineRow().getByText('Needed')).toBeVisible()
  })

  test('a download that holds no engine is refused', async () => {
    test.skip(!WIN_X64, 'built for the Windows engine archive')
    const zip = Buffer.from(zipSync({ 'readme.txt': new TextEncoder().encode('no program in here') }))
    await stubFetch(h, [
      { match: 'releases/tags', json: { assets: engineAssets(zip.length) } },
      { match: 'example\\.test/', base64: zip.toString('base64') }
    ])
    await button(engineRow(), /^Get engine/).click()
    await expect(toastText('The downloaded speech engine is incomplete. Try again.')).toBeVisible()
    await expect(engineRow().getByText('Needed')).toBeVisible()
    expect(existsSync(join(models(), 'bin'))).toBe(false)
  })

  test('a real engine is installed, proven by running it, and the row turns ready', async () => {
    test.skip(!WIN_X64, 'built for the Windows engine archive')
    const zip = engineZip(true)
    await stubFetch(h, [
      { match: 'releases/tags', json: { assets: engineAssets(zip.length) } },
      { match: 'example\\.test/', base64: zip.toString('base64') }
    ])
    await button(engineRow(), /^Get engine/).click()

    await expect(engineRow().getByText('Ready · fast')).toBeVisible()
    await expect(toastText('Speech engine installed.')).toBeVisible()
    await expect(button(engineRow(), 'Change engine')).toBeVisible()
    await expect(button(engineRow(), /^Get engine/)).toHaveCount(0)
    // Installed by the app, so it is not the operator's to forget.
    await expect(button(engineRow(), 'Clear')).toHaveCount(0)
    const found = await engineOn()
    expect(found.source).toBe('installed')
    expect(found.path).toBe(join(models(), 'bin', 'whisper-cli.exe'))
    expect(found.resident).toBe(true)
    await expect(h.page.getByText('This engine is outdated and slow')).toHaveCount(0)
  })

  test('an engine that will not run is refused and not kept', async () => {
    test.skip(!WIN_X64, 'built for the Windows engine archive')
    const zip = Buffer.from(
      zipSync({ 'Release/whisper-cli.exe': new TextEncoder().encode('MZ not a program at all') })
    )
    await stubFetch(h, [
      { match: 'releases/tags', json: { assets: engineAssets(zip.length) } },
      { match: 'example\\.test/', base64: zip.toString('base64') }
    ])
    await button(engineRow(), /^Get engine/).click()
    await expect(toastText(/The downloaded speech engine does not run on this computer/)).toBeVisible()
    await expect(engineRow().getByText('Needed')).toBeVisible()
    expect((await engineOn()).path).toBeNull()
  })
})

/** The release's asset list, with the archive under the name both engine builds are looked up by. */
function engineAssets(size: number): unknown[] {
  return ['whisper-bin-x64.zip', 'whisper-cublas-12.4.0-bin-x64.zip'].map((name) => ({
    name,
    browser_download_url: `https://example.test/${name}`,
    size
  }))
}

/** A zip of the engine archive's shape, holding a program that really runs (curl prints a usage text for --help). */
function engineZip(withServer: boolean): Buffer {
  const program = new Uint8Array(readFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'curl.exe')))
  return Buffer.from(
    zipSync({
      'Release/whisper-cli.exe': program,
      ...(withServer ? { 'Release/whisper-server.exe': program } : {})
    })
  )
}

/* ---------------------------------------------------------- Update engine */

test.describe('Update engine', () => {
  test('an engine kept by the app without the resident server offers an update', async () => {
    test.skip(!WIN_X64, 'built for the Windows engine archive')
    const old = join(models(), 'bin', 'whisper-cli.exe')
    mkdirSync(dirname(old), { recursive: true })
    copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'curl.exe'), old)
    await reopen()

    await expect(engineRow().getByText('Ready · slow')).toBeVisible()
    await expect(h.page.getByText('This engine is outdated and slow')).toBeVisible()

    const zip = engineZip(true)
    await stubFetch(h, [
      { match: 'releases/tags', json: { assets: engineAssets(zip.length) } },
      { match: 'example\\.test/', base64: zip.toString('base64') }
    ])
    await button(h.page, 'Update engine').click()

    await expect(engineRow().getByText('Ready · fast')).toBeVisible()
    await expect(h.page.getByText('This engine is outdated and slow')).toHaveCount(0)
    expect(await ipcCalls(h, 'transcribe:installLocalEngine')).toEqual([[{ replace: true }]])
    expect(existsSync(join(models(), 'bin', 'whisper-server.exe'))).toBe(true)
  })

  test('an update that cannot download leaves the engine as it was', async () => {
    const old = fakeEngine(join(models(), 'bin'))
    await reopen()
    await expect(engineRow().getByText('Ready · slow')).toBeVisible()

    await button(h.page, 'Update engine').click()
    if (await installable()) {
      await expect(toastText('Could not download the speech engine. Check the internet connection.')).toBeVisible()
    } else {
      // A Mac's says where its engine comes from instead (Homebrew).
      await expect(toastText(/No speech engine to download for (this computer|macOS)/)).toBeVisible()
    }
    expect(await ipcCalls(h, 'transcribe:installLocalEngine')).toEqual([[{ replace: true }]])
    // The same file however it is spelled: on a Mac the temporary folder is /var, which is /private/var.
    expect(realpathSync((await engineOn()).path ?? '')).toBe(realpathSync(old))
    await expect(button(h.page, 'Update engine')).toBeEnabled()
  })
})

/* --------------------------------------------------------- Locate engine */

test.describe('Locate engine', () => {
  test('asks for a file, and Cancel changes nothing', async () => {
    await button(engineRow(), 'Locate engine').click()
    await expect.poll(() => dialogAsked(h)).not.toBeNull()
    const ask = await dialogAsked(h)
    expect(ask?.properties, 'a program is a file, not a folder').toEqual(['openFile'])
    expect(ask?.title).toBe('Locate the speech engine')

    await expect(button(engineRow(), 'Locate engine')).toBeEnabled()
    await expect(h.page.locator('[role="status"]').filter({ hasText: /Cancelled|not a program/ })).toHaveCount(0)
    expect(await setting(h, 'transcription.localBinary')).toBe('')
    await expect(engineRow().getByText('Needed')).toBeVisible()
  })

  test('an empty file is refused', async () => {
    const empty = join(h.userData, 'empty-engine')
    writeFileSync(empty, '')
    await stubOpenDialog(h, [empty])
    await button(engineRow(), 'Locate engine').click()
    await expect(toastText('That file is not a program.')).toBeVisible()
    expect(await setting(h, 'transcription.localBinary')).toBe('')
    await expect(engineRow().getByText('Needed')).toBeVisible()
  })

  test('a file is taken as the engine, shown with its path, and kept in the settings', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await stubOpenDialog(h, [mine])
    await button(engineRow(), 'Locate engine').click()

    await expect(toastText('Local transcription is ready.')).toBeVisible()
    await expect(engineRow().getByText(mine, { exact: true })).toBeVisible()
    await expect(engineRow().getByText(/^Ready/)).toBeVisible()
    await expect(button(engineRow(), 'Change engine')).toBeVisible()
    await expect(button(engineRow(), 'Clear')).toBeVisible()
    await expect(h.page.getByText(/Without an engine, Local uses Cloud/)).toHaveCount(0)
    expect(await setting(h, 'transcription.localBinary')).toBe(mine)
    expect((await engineOn()).source).toBe('chosen')
    // One that is not an update of the app's own is the operator's, so no Update engine for it.
    await expect(button(h.page, 'Update engine')).toHaveCount(0)
  })

  test('Change engine chooses another one', async () => {
    const first = fakeEngine(join(h.userData, 'engine-one'))
    const second = fakeEngine(join(h.userData, 'engine-two'))
    await stubOpenDialog(h, [first])
    await button(engineRow(), 'Locate engine').click()
    await expect(engineRow().getByText(first, { exact: true })).toBeVisible()

    await stubOpenDialog(h, [second])
    await button(engineRow(), 'Change engine').click()
    await expect(engineRow().getByText(second, { exact: true })).toBeVisible()
    expect(await setting(h, 'transcription.localBinary')).toBe(second)
  })

  test('Clear forgets the chosen engine', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await stubOpenDialog(h, [mine])
    await button(engineRow(), 'Locate engine').click()
    await expect(button(engineRow(), 'Clear')).toBeVisible()

    await button(engineRow(), 'Clear').click()
    await expect(engineRow().getByText('Needed')).toBeVisible()
    await expect(button(engineRow(), 'Locate engine')).toBeVisible()
    expect(await setting(h, 'transcription.localBinary')).toBe('')
    expect(existsSync(mine), 'forgetting an engine must not delete the program').toBe(true)
  })

  test('a Clear that fails says so and keeps the engine', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await stubOpenDialog(h, [mine])
    await button(engineRow(), 'Locate engine').click()
    await expect(button(engineRow(), 'Clear')).toBeVisible()

    await failIpc(h, 'transcribe:clearLocalEngine', 1)
    await button(engineRow(), 'Clear').click()
    await expect(toastText(/Could not clear the engine\..*Simulated failure/)).toBeVisible()
    await expect(engineRow().getByText(mine, { exact: true })).toBeVisible()
    expect(await setting(h, 'transcription.localBinary')).toBe(mine)
  })

  test('an engine that was deleted since is reported as missing', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await stubOpenDialog(h, [mine])
    await button(engineRow(), 'Locate engine').click()
    await expect(engineRow().getByText(mine, { exact: true })).toBeVisible()

    rmSync(mine)
    await reopen()
    await expect(engineRow().getByText('The chosen engine is missing')).toBeVisible()
    await expect(engineRow().getByText('Needed')).toBeVisible()
    await expect(button(engineRow(), 'Locate engine')).toBeVisible()
  })
})

/* ---------------------------------------------------------------- models */

test.describe('the model list', () => {
  test('lists what is installed and what is not, with a size for each', async () => {
    haveModel('ggml-base.bin', BASE_BYTES)
    await reopen()
    await expect(modelRow('Base')).toContainText('Installed')
    await expect(modelRow('Base')).toContainText('141.1 MB')
    await expect(modelRow('Small')).toContainText('Not installed')
    await expect(modelRow('Small')).toContainText('465.0 MB')
    await expect(button(modelRow('Small'), 'Install')).toBeVisible()
    await expect(button(modelRow('Base'), 'Install')).toHaveCount(0)
  })

  test('offers NVIDIA’s 160 ms pairing after the default, as the fastest, and says when this computer is short of it', async () => {
    test.skip(nativeFor() === null, 'no NVIDIA engine for this computer')
    const quickDef = nvidiaModel('nvidia-nemotron-parakeet-160')!
    // The app and this runner are on the same computer.
    const short = cpus().length < quickDef.minThreads
    const rows = h.page.locator('[class*="listRow"]').filter({ hasText: /^NVIDIA/ })
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText('NVIDIA Nemotron + Parakeet')
    const quick = rows.nth(1)
    await expect(quick).toContainText(quickDef.name)
    await expect(quick).toContainText('fastest')
    await expect(quick).toContainText('Not installed')
    await expect(quick.getByText('Needs a faster computer')).toHaveCount(short ? 1 : 0)
    await expect(rows.nth(0).getByText('Needs a faster computer')).toHaveCount(0)
    await expect(button(quick, 'Install')).toBeVisible()
    // Not the one this computer should use: that stays the default, or a whisper model where the pair does not fit.
    await expect(quick.getByText('Recommended')).toHaveCount(0)
  })

  test('a file that is only part of a model is not taken for the model', async () => {
    haveModel('ggml-base.bin', Math.floor(BASE_BYTES * 0.5))
    await reopen()
    await expect(modelRow('Base')).toContainText('Not installed')
    await expect(button(modelRow('Base'), 'Install')).toBeVisible()
  })

  test('Use moves the model in use, and only a model not in use can be removed', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await invoke(h.page, 'settings:patch', { transcription: { localBinary: mine } })
    haveModel('ggml-base.bin', BASE_BYTES)
    haveModel('ggml-small.bin', SMALL_BYTES)
    await reopen()

    await expect(modelRow('Small').getByText('In use')).toBeVisible()
    await expect(button(modelRow('Small'), 'Selected')).toBeDisabled()
    await expect(button(modelRow('Small'), 'Remove')).toHaveCount(0)
    await expect(button(modelRow('Base'), 'Use')).toBeEnabled()
    await expect(button(modelRow('Base'), 'Remove')).toBeVisible()

    await button(modelRow('Base'), 'Use').click()
    await expect.poll(() => setting(h, 'transcription.localModel')).toBe('whisper-base')
    await expect(modelRow('Base').getByText('In use')).toBeVisible()
    await expect(button(modelRow('Base'), 'Selected')).toBeDisabled()
    await expect(modelRow('Small').getByText('In use')).toHaveCount(0)
    await expect(button(modelRow('Small'), 'Remove')).toBeVisible()
    await expect(button(modelRow('Base'), 'Remove')).toHaveCount(0)
  })

  test('Remove asks first, Cancel keeps the file, Remove deletes it', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await invoke(h.page, 'settings:patch', { transcription: { localBinary: mine } })
    haveModel('ggml-base.bin', BASE_BYTES)
    haveModel('ggml-small.bin', SMALL_BYTES)
    await reopen()

    await button(modelRow('Base'), 'Remove').click()
    const ask = dialog(h.page)
    await expect(ask.getByText('Remove Base?')).toBeVisible()
    await expect(ask.getByText('Frees 141.1 MB')).toBeVisible()
    await button(ask, 'Cancel').click()
    await expect(ask).toHaveCount(0)
    expect(existsSync(join(models(), 'ggml-base.bin'))).toBe(true)
    expect(await ipcCalls(h, 'transcribe:removeLocalModel')).toEqual([])

    await button(modelRow('Base'), 'Remove').click()
    await button(dialog(h.page), 'Remove').click()
    await expect(toastText('Base removed.')).toBeVisible()
    expect(await ipcCalls(h, 'transcribe:removeLocalModel')).toEqual([['whisper-base']])
    expect(existsSync(join(models(), 'ggml-base.bin'))).toBe(false)
    await expect(modelRow('Base')).toContainText('Not installed')
    await expect(button(modelRow('Base'), 'Install')).toBeVisible()
    expect(existsSync(join(models(), 'ggml-small.bin')), 'the model in use is left alone').toBe(true)
  })

  test('a Remove that main refuses says why', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await invoke(h.page, 'settings:patch', { transcription: { localBinary: mine } })
    haveModel('ggml-base.bin', BASE_BYTES)
    haveModel('ggml-small.bin', SMALL_BYTES)
    await reopen()

    await button(modelRow('Base'), 'Remove').click()
    // The model becomes the one in use while the question is open.
    await invoke(h.page, 'settings:patch', { transcription: { localModel: 'whisper-base' } })
    await button(dialog(h.page), 'Remove').click()
    await expect(toastText('Base is in use. Choose another model first.')).toBeVisible()
    expect(existsSync(join(models(), 'ggml-base.bin'))).toBe(true)
  })

  test('a list that cannot be read says so and Retry reads it again', async () => {
    haveModel('ggml-base.bin', BASE_BYTES)
    await openPage(h, 'recorder')
    await failIpc(h, 'transcribe:localModels', 1)
    await openPage(h, 'transcription')

    await expect(h.page.getByText(/Could not read the local model list\..*Simulated failure/)).toBeVisible()
    await button(h.page, 'Retry').click()
    await expect(modelRow('Base')).toContainText('Installed')
    await expect(h.page.getByText(/Could not read the local model list/)).toHaveCount(0)
  })
})

/* ------------------------------------------------------------ Check speed */

test.describe('Check speed', () => {
  test('needs an engine, and says so', async () => {
    haveModel('ggml-base.bin', BASE_BYTES)
    await reopen()
    const check = button(modelRow('Base'), 'Check speed')
    await expect(check).toBeDisabled()
    await expect(check).toHaveAttribute('title', 'Install the engine first')
  })

  test('with an engine that cannot transcribe it reports the check as failed', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await invoke(h.page, 'settings:patch', { transcription: { localBinary: mine } })
    haveModel('ggml-base.bin', BASE_BYTES)
    await reopen()

    await button(modelRow('Base'), 'Check speed').click()
    await expect(toastText('The speed check failed.')).toBeVisible()
    expect(await ipcCalls(h, 'transcribe:benchmarkModel')).toEqual([['whisper-base']])
    await expect(button(modelRow('Base'), 'Check speed')).toBeEnabled()
    expect(await setting<Record<string, unknown>>(h, 'transcription.modelSpeed')).not.toHaveProperty('whisper-base')
  })
})

/** Where this machine keeps the engine and models the other specs borrow (never the installed app's own). */
function borrowedModels(): string | null {
  if (process.env.AUTOSERMON_TEST_MODELS) return process.env.AUTOSERMON_TEST_MODELS
  for (let dir = __dirname, up = 0; up < 8; dir = resolve(dir, '..'), up += 1) {
    const found = join(dir, '.cache', 'profiles', 'dev', 'models')
    if (existsSync(join(found, 'bin')) && existsSync(join(found, 'ggml-small.bin'))) return found
  }
  return null
}

test.describe('Check speed with a real engine', () => {
  test('times ten seconds of audio, says whether it keeps up, and remembers the answer', async () => {
    const have = borrowedModels()
    test.skip(!have, 'no speech engine and model among this repository’s test models')
    cpSync(join(have!, 'bin'), join(models(), 'bin'), { recursive: true })
    copyFileSync(join(have!, 'ggml-small.bin'), join(models(), 'ggml-small.bin'))
    await reopen()
    test.skip((await engineOn()).path === null, 'the borrowed engine was not found')

    await button(modelRow('Small'), 'Check speed').click()
    await expect(button(modelRow('Small'), 'Timing…')).toBeDisabled()
    await expect(toastText(/\d+ ms for 10 seconds of audio\./)).toBeVisible({ timeout: 60_000 })
    await expect(toastText(/Runs comfortably here|Keeps up here|Only just keeps up here|Too slow here/)).toBeVisible()

    const saved = await setting<Record<string, { ms: number; seconds?: number; ratio: number }>>(h, 'transcription.modelSpeed')
    expect(saved['whisper-small'].seconds).toBe(10)
    expect(saved['whisper-small'].ms).toBeGreaterThan(0)
    // The verdict stays on the row, and Check speed is offered again.
    await expect(modelRow('Small')).toContainText(/Runs comfortably here|Keeps up here|Only just keeps up here|Too slow here/)
    await expect(button(modelRow('Small'), 'Check speed')).toBeEnabled()
    expect(readdirSync(models()).includes('ggml-small.bin')).toBe(true)
  })
})

/* ---------------------------------------------------------------- Install */

test.describe('Install', () => {
  const baseRule = (extra: Partial<FetchRule> = {}): FetchRule => ({ match: 'ggml-base\\.bin', bytes: BASE_BYTES, ...extra })

  test('downloads the model, shows it installing, and selects it when done', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await invoke(h.page, 'settings:patch', { transcription: { localBinary: mine } })
    haveModel('ggml-small.bin', SMALL_BYTES)
    await reopen()
    await stubFetch(h, [baseRule({ delayMs: 15 })])

    await button(modelRow('Base'), 'Install').click()
    await expect(button(modelRow('Base'), 'Installing…')).toBeDisabled()
    // One download at a time.
    // Both NVIDIA pairs, the default and the 160 ms one.
    for (const nvidiaInstall of await button(row(/^NVIDIA/), 'Install').all()) await expect(nvidiaInstall).toBeDisabled()
    await expect(button(modelRow('Small'), 'Remove')).toHaveCount(0)

    await expect(toastText('Model installed.')).toBeVisible({ timeout: 60_000 })
    expect(await ipcCalls(h, 'transcribe:installLocalModel')).toEqual([['whisper-base']])
    await expect.poll(() => setting(h, 'transcription.localModel')).toBe('whisper-base')
    await expect(modelRow('Base')).toContainText('Installed')
    await expect(button(modelRow('Base'), 'Selected')).toBeDisabled()
    expect(existsSync(join(models(), 'ggml-base.bin'))).toBe(true)
    // The model it replaced is now free to remove.
    await expect(button(modelRow('Small'), 'Remove')).toBeVisible()
  })

  test('with no internet it says so and the button comes back', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await invoke(h.page, 'settings:patch', { transcription: { localBinary: mine } })
    await reopen()

    await button(modelRow('Base'), 'Install').click()
    // Said twice, as the install and as the page's own answer to it.
    await expect(toastText('Could not install Base: Download failed. Check the internet connection.')).toBeVisible()
    await expect(toastText(/^Download failed\. Check the internet connection\./)).toBeVisible()
    await expect(button(modelRow('Base'), 'Install')).toBeEnabled()
    await expect(modelRow('Base')).toContainText('Not installed')
    expect(await setting(h, 'transcription.localModel'), 'a failed install must not change the model').toBe('whisper-small')
    expect(existsSync(join(models(), 'ggml-base.bin'))).toBe(false)
  })

  test('a download that stops short is not kept as a model', async () => {
    const mine = fakeEngine(join(h.userData, 'my-engine'))
    await invoke(h.page, 'settings:patch', { transcription: { localBinary: mine } })
    await reopen()
    await stubFetch(h, [{ match: 'ggml-base\\.bin', bytes: 3 * 1024 * 1024 }])

    await button(modelRow('Base'), 'Install').click()
    await expect(toastText('Could not install Base: The download was incomplete. Check the internet connection and try again.')).toBeVisible()
    await expect(toastText(/^The download was incomplete\. Check the internet connection and try again\./)).toBeVisible()
    await expect(modelRow('Base')).toContainText('Not installed')
    expect(existsSync(join(models(), 'ggml-base.bin'))).toBe(false)
    expect(existsSync(join(models(), 'ggml-base.bin.part'))).toBe(false)
  })

  test('with no engine it fetches the engine first, and the model still lands when that fails', async () => {
    test.skip(!(await installable()), 'the project publishes no engine build for this computer')
    await stubFetch(h, [baseRule()])
    await button(modelRow('Base'), 'Install').click()

    await expect(toastText('Model installed.')).toBeVisible({ timeout: 60_000 })
    await expect(toastText('Could not download the speech engine. Check the internet connection.')).toBeVisible()
    const asked = await fetched(h)
    expect(asked.findIndex((u) => /releases\/tags/.test(u)), 'the engine is asked for before the model').toBeGreaterThanOrEqual(0)
    expect(asked.findIndex((u) => /releases\/tags/.test(u))).toBeLessThan(asked.findIndex((u) => /ggml-base\.bin/.test(u)))
    await expect(modelRow('Base')).toContainText('Installed')
    await expect(engineRow().getByText('Needed')).toBeVisible()
  })
})

/* ------------------------------------------------------- the setup note */

test.describe('the setup note', () => {
  /** What the app shows when it has tried to fetch a model by itself, put in the store as main's events would. */
  const say = (state: 'failed' | 'manual', message: string): Promise<void> =>
    h.page.evaluate(
      ([s, m]) => {
        const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void; getState: () => { transcription: object } } }).__STORE__
        store.setState({
          transcription: { ...store.getState().transcription, setup: { state: s, model: 'whisper-small', name: 'Small', percent: 0, message: m } }
        })
      },
      [state, message]
    )

  test('a failed install shows its reason, and Retry tries the install again', async () => {
    await say('failed', 'Made-up reason for the spec')
    await expect(h.page.getByText('Made-up reason for the spec')).toBeVisible()

    await button(h.page, 'Retry').click()
    await expect.poll(async () => (await ipcCalls(h, 'transcribe:setupModel')).length).toBe(1)
    // The attempt really ran, without a network, and its own failure replaced the made-up one.
    await expect(h.page.getByText('Made-up reason for the spec')).toHaveCount(0)
    await expect(h.page.getByText(/Could not download the speech model\. Check the internet connection\./)).toBeVisible()
    await expect(button(h.page, 'Retry')).toBeVisible()
  })

  test('a note that something is left to do offers Check again', async () => {
    await say('manual', 'Install an engine to finish')
    await expect(h.page.getByText('Install an engine to finish')).toBeVisible()
    await expect(button(h.page, 'Retry')).toHaveCount(0)

    await button(h.page, 'Check again').click()
    await expect.poll(async () => (await ipcCalls(h, 'transcribe:setupModel')).length).toBe(1)
    await expect(h.page.getByText('Install an engine to finish')).toHaveCount(0)
  })
})
