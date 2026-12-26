/**
 * The speech model a new install fetches by itself (transcription/auto-model.ts).
 *
 * What these guard: a test run that downloads 1.3 GB every launch, an app that
 * fetches the model again after the operator removed it, a Mac told to wait
 * for an engine nobody publishes for it, and "fetch failed" shown to a church.
 * The download itself is proven end to end by spec 86.
 */
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  macEngineAdvice,
  noEngineAdvice,
  autoInstallEnabled,
  createModelSetup,
  engineAdvice,
  readRecord,
  setupFailure,
  wantsAutoInstall,
  type SetupRecord
} from '../../src/main/services/transcription/auto-model'
import { NVIDIA_DEFAULT, NVIDIA_MULTILINGUAL, componentDir, engineDir, fitsNvidia, nativeFor, nvidiaModel } from '../../src/main/services/transcription/nvidia/install'
import {
  anyLocalModelRunnable,
  findLocalBinary,
  listLocalModels,
  localModelWanted,
  modelRunnable
} from '../../src/main/services/transcription/modes'
import { defaultSettings } from '../../src/shared/defaults'
import type { ServiceContext } from '../../src/main/context'
import type { Settings } from '../../src/shared/types'

describe('whether the app installs a model by itself', () => {
  it('does for an operator, and not under the test harness unless asked', () => {
    expect(autoInstallEnabled({})).toBe(true)
    expect(autoInstallEnabled({ AUTOSERMON_E2E: '1' })).toBe(false)
    expect(autoInstallEnabled({ AUTOSERMON_E2E: '1', AUTOSERMON_AUTO_MODEL: '1' })).toBe(true)
    expect(autoInstallEnabled({ AUTOSERMON_AUTO_MODEL: '0' })).toBe(false)
  })

  const facts = {
    enabled: true,
    onboarded: true,
    mode: 'local' as const,
    anyRunnable: false,
    record: null as SetupRecord | null,
    language: 'en',
    hears: false
  }

  it('installs on a computer with no model, once setup is done', () => {
    expect(wantsAutoInstall(facts)).toBe(true)
    expect(wantsAutoInstall({ ...facts, onboarded: false })).toBe(false)
    expect(wantsAutoInstall({ ...facts, enabled: false })).toBe(false)
  })

  it('leaves a computer that has a model alone', () => {
    expect(wantsAutoInstall({ ...facts, anyRunnable: true })).toBe(false)
  })

  it('leaves a church transcribing in the cloud or from another computer alone', () => {
    expect(wantsAutoInstall({ ...facts, mode: 'cloud' })).toBe(false)
    expect(wantsAutoInstall({ ...facts, mode: 'remote' })).toBe(false)
  })

  it('tries again at a later launch only when the last attempt never finished', () => {
    expect(wantsAutoInstall({ ...facts, record: { state: 'started', at: 1 } })).toBe(true)
    expect(wantsAutoInstall({ ...facts, record: { state: 'done', at: 1 } })).toBe(false)
    expect(wantsAutoInstall({ ...facts, record: { state: 'declined', at: 1 } })).toBe(false)
  })
})

describe('when the sermon’s language changes', () => {
  const had = { state: 'done' as const, at: 1 }
  const spanish = { enabled: true, onboarded: true, mode: 'local' as const, anyRunnable: true, record: had as SetupRecord | null, language: 'es', hears: false }

  it('gets the model that hears it, though another can start', () => {
    expect(wantsAutoInstall(spanish)).toBe(true)
    // Installed before 1.0.19, which kept no language: English.
    expect(wantsAutoInstall({ ...spanish, record: { ...had, language: 'en' } })).toBe(true)
  })

  it('once', () => {
    expect(wantsAutoInstall({ ...spanish, record: { ...had, language: 'es' } })).toBe(false)
    expect(wantsAutoInstall({ ...spanish, anyRunnable: false, record: { state: 'declined', at: 1, language: 'es' } })).toBe(false)
  })

  it('not where the model that hears it is there already', () => {
    expect(wantsAutoInstall({ ...spanish, hears: true })).toBe(false)
  })

  it('nor in the cloud', () => {
    expect(wantsAutoInstall({ ...spanish, mode: 'cloud' })).toBe(false)
  })
})

describe('the model for the sermon’s language', () => {
  /** What is wanted with `localModel` in Settings, `ours` being what the app last got by itself. */
  const wanted = (language: string, localModel: string, ours?: string): string => {
    const settings = defaultSettings()
    settings.transcription = { ...settings.transcription, language, localModel }
    return localModelWanted({ settings: () => settings } as unknown as ServiceContext, ours)
  }
  const fits = fitsNvidia() && fitsNvidia(nvidiaModel(NVIDIA_MULTILINGUAL))

  it.runIf(fits)('is NVIDIA’s that hears it', () => {
    expect(wanted('en', NVIDIA_DEFAULT)).toBe(NVIDIA_DEFAULT)
    for (const l of ['es', 'pt', 'fr', 'de', 'it', 'nl', 'pl', 'ro', 'ru', 'ko', 'zh', 'ja', 'vi']) expect(wanted(l, NVIDIA_DEFAULT), l).toBe(NVIDIA_MULTILINGUAL)
  })

  it('is Whisper’s where neither of NVIDIA’s does', () => {
    for (const l of ['id', 'tl', 'sw']) {
      expect(wanted(l, NVIDIA_DEFAULT), l).toMatch(/^whisper-/)
      expect(wanted(l, NVIDIA_MULTILINGUAL), l).toMatch(/^whisper-/)
    }
  })

  it('is the one the church chose, wherever that hears it', () => {
    expect(wanted('es', 'whisper-small')).toBe('whisper-small')
    if (nativeFor() !== null) expect(wanted('en', NVIDIA_MULTILINGUAL)).toBe(NVIDIA_MULTILINGUAL)
  })

  it.runIf(fits)('is not one the app got for the language before', () => {
    // Swahili, then Spanish: the Whisper model was never the church's choice.
    expect(wanted('es', 'whisper-small', 'whisper-small')).toBe(NVIDIA_MULTILINGUAL)
    expect(wanted('en', NVIDIA_MULTILINGUAL, NVIDIA_MULTILINGUAL)).toBe(NVIDIA_DEFAULT)
  })
})

describe('what is left to do after the model is in place', () => {
  it('is nothing for NVIDIA’s pair, which brings its own engine', () => {
    const at = { model: NVIDIA_DEFAULT, whisperEngine: false, engineInstallable: false, platform: 'darwin' }
    expect(engineAdvice(at)).toBeNull()
  })

  it('is nothing for Whisper where there is an engine, or one to download', () => {
    expect(engineAdvice({ model: 'whisper-small', whisperEngine: true, engineInstallable: false, platform: 'darwin' })).toBeNull()
    expect(engineAdvice({ model: 'whisper-small', whisperEngine: false, engineInstallable: true, platform: 'win32' })).toBeNull()
  })

  it('sends a Mac to Homebrew, and anything else to Locate engine', () => {
    expect(engineAdvice({ model: 'whisper-small', whisperEngine: false, engineInstallable: false, platform: 'darwin' })).toBe(
      macEngineAdvice()
    )
    expect(macEngineAdvice()).toContain('brew install whisper.cpp')
    expect(engineAdvice({ model: 'whisper-base', whisperEngine: false, engineInstallable: false, platform: 'win32' })).toBe(
      noEngineAdvice()
    )
  })
})

describe('a failed download, as the operator reads it', () => {
  it('says what to do rather than what failed underneath', () => {
    expect(setupFailure('fetch failed')).toBe('Could not download the speech model. Check the internet connection.')
    expect(setupFailure('Could not download NVIDIA Nemotron + Parakeet (encoder.int8.onnx). Check the internet connection.')).toBe(
      'Could not download the speech model. Check the internet connection.'
    )
    expect(setupFailure('ENOSPC: no space left on device, write')).toMatch(/^Not enough disk space/)
    expect(setupFailure("EPERM: operation not permitted, open 'x'")).toMatch(/^Could not save the speech model/)
    expect(setupFailure('')).toMatch(/^Could not download the speech model/)
  })

  it('passes through a download already under way, which is not a failure to explain', () => {
    expect(setupFailure('Already downloading Small.')).toBe('Already downloading Small.')
  })
})

describe('the controller, without the network', () => {
  let dir = ''
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = ''
  })

  const fakeCtx = (settings: Settings): { ctx: ServiceContext; listeners: Array<(s: Settings) => void> } => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-auto-model-'))
    const listeners: Array<(s: Settings) => void> = []
    const ctx = {
      paths: { models: join(dir, 'models') },
      settings: () => settings,
      patchSettings: async () => settings,
      onSettingsChanged: (listener: (s: Settings) => void) => {
        listeners.push(listener)
        return () => listeners.splice(listeners.indexOf(listener), 1)
      },
      toast: () => undefined,
      emit: () => undefined
    } as unknown as ServiceContext
    return { ctx, listeners }
  }

  it('waits for setup to finish before choosing a model, and has nothing to show or wait for meanwhile', () => {
    const settings = defaultSettings()
    settings.ui.onboardingDone = false
    const { ctx, listeners } = fakeCtx(settings)
    const setup = createModelSetup(ctx, () => undefined)
    const was = process.env.AUTOSERMON_AUTO_MODEL
    process.env.AUTOSERMON_AUTO_MODEL = '1'
    try {
      setup.arm()
    } finally {
      if (was === undefined) delete process.env.AUTOSERMON_AUTO_MODEL
      else process.env.AUTOSERMON_AUTO_MODEL = was
    }
    expect(listeners).toHaveLength(1)
    expect(setup.current()).toBeNull()
    expect(setup.pending()).toBeNull()
    setup.dispose()
    expect(listeners).toHaveLength(0)
  })

  it('does not even listen when it is switched off', () => {
    const settings = defaultSettings()
    settings.ui.onboardingDone = false
    const { ctx, listeners } = fakeCtx(settings)
    const setup = createModelSetup(ctx, () => undefined)
    const was = process.env.AUTOSERMON_AUTO_MODEL
    process.env.AUTOSERMON_AUTO_MODEL = '0'
    try {
      setup.arm()
    } finally {
      if (was === undefined) delete process.env.AUTOSERMON_AUTO_MODEL
      else process.env.AUTOSERMON_AUTO_MODEL = was
    }
    expect(listeners).toHaveLength(0)
  })

  it('remembers that the operator removed the last model', async () => {
    const { ctx } = fakeCtx(defaultSettings())
    const setup = createModelSetup(ctx, () => undefined)
    expect(await readRecord(ctx)).toBeNull()
    await setup.declined()
    expect((await readRecord(ctx))?.state).toBe('declined')
  })
})

/*
 * Files are not a model Local mode can start. A profile holding NVIDIA's
 * weights and no sherpa-onnx was listed Installed, so the automatic install
 * never fetched the engine and Start failed with "is not installed" — spec 86
 * found it by copying the weights into a new profile.
 */
describe('weights without their engine', () => {
  it('are not runnable, for either engine', () => {
    const none = { files: true, nvidiaEngine: false, whisperEngine: false }
    expect(modelRunnable(NVIDIA_DEFAULT, none)).toBe(false)
    expect(modelRunnable('whisper-small', none)).toBe(false)
    // Each needs its own engine, and never the other's.
    expect(modelRunnable(NVIDIA_DEFAULT, { ...none, whisperEngine: true })).toBe(false)
    expect(modelRunnable(NVIDIA_DEFAULT, { ...none, nvidiaEngine: true })).toBe(true)
    expect(modelRunnable('whisper-small', { ...none, nvidiaEngine: true })).toBe(false)
    expect(modelRunnable('whisper-small', { ...none, whisperEngine: true })).toBe(true)
    expect(modelRunnable(NVIDIA_DEFAULT, { files: false, nvidiaEngine: true, whisperEngine: true })).toBe(false)
  })

  let dir = ''
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = ''
  })

  const profile = (): ServiceContext => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-runnable-'))
    const settings = defaultSettings()
    return { paths: { models: join(dir, 'models') }, settings: () => settings } as unknown as ServiceContext
  }

  /** A file of the exact size a model lists, without writing a byte of it: truncate leaves it sparse or lazily allocated. */
  const placeholder = (file: string, size: number): void => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, '')
    truncateSync(file, size)
  }
  const touch = (file: string): void => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'x')
  }

  it.runIf(nativeFor() !== null)('leave NVIDIA’s pair not installed until its engine is there', async () => {
    const ctx = profile()
    const def = nvidiaModel(NVIDIA_DEFAULT)!
    for (const c of [def.stream, def.settle]) for (const [name, size] of c.files) placeholder(join(componentDir(ctx, c), name), size)
    const listed = async (): Promise<boolean | undefined> =>
      (await listLocalModels(ctx)).find((m) => m.id === NVIDIA_DEFAULT)?.installed

    expect(await anyLocalModelRunnable(ctx), 'weights alone counted as a model that can start').toBe(false)
    expect(await listed(), 'weights alone were listed Installed').toBe(false)
    // So the automatic install goes ahead, and fetches the engine.
    expect(wantsAutoInstall({ enabled: true, onboarded: true, mode: 'local', anyRunnable: false, record: null, language: 'en', hears: false })).toBe(true)

    const native = nativeFor()!
    for (const file of ['sherpa-onnx-node/sherpa-onnx.js', `${native.package.name}/sherpa-onnx.node`, `${native.package.name}/${native.runtime}`]) {
      touch(join(engineDir(ctx), file))
    }
    expect(await anyLocalModelRunnable(ctx)).toBe(true)
    expect(await listed()).toBe(true)
  })

  it('leave a Whisper model unable to start until there is a Whisper engine', async () => {
    const ctx = profile()
    // A build of whisper.cpp this machine already has would make the profile runnable from the start.
    const found = await findLocalBinary(ctx)
    placeholder(join(ctx.paths.models, 'ggml-base.bin'), 147_951_465)
    if (!found) expect(await anyLocalModelRunnable(ctx), 'a Whisper model alone counted as one that can start').toBe(false)
    touch(join(ctx.paths.models, 'bin', process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'))
    expect(await anyLocalModelRunnable(ctx)).toBe(true)
  })
})
