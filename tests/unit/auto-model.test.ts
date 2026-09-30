/**
 * The speech model a new install fetches by itself (transcription/auto-model.ts).
 *
 * What these guard: a test run that downloads 1.3 GB every launch, an app that
 * fetches the model again after the operator removed it, a Mac told to wait
 * for an engine nobody publishes for it, and "fetch failed" shown to a church.
 * The download itself is proven end to end by spec 86.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  MAC_ENGINE_ADVICE,
  NO_ENGINE_ADVICE,
  autoInstallEnabled,
  createModelSetup,
  engineAdvice,
  readRecord,
  setupFailure,
  wantsAutoInstall,
  type SetupRecord
} from '../../src/main/services/transcription/auto-model'
import { NVIDIA_DEFAULT } from '../../src/main/services/transcription/nvidia/install'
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
    anyInstalled: false,
    record: null as SetupRecord | null
  }

  it('installs on a computer with no model, once setup is done', () => {
    expect(wantsAutoInstall(facts)).toBe(true)
    expect(wantsAutoInstall({ ...facts, onboarded: false })).toBe(false)
    expect(wantsAutoInstall({ ...facts, enabled: false })).toBe(false)
  })

  it('leaves a computer that has a model alone', () => {
    expect(wantsAutoInstall({ ...facts, anyInstalled: true })).toBe(false)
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
      MAC_ENGINE_ADVICE
    )
    expect(MAC_ENGINE_ADVICE).toContain('brew install whisper-cpp')
    expect(engineAdvice({ model: 'whisper-base', whisperEngine: false, engineInstallable: false, platform: 'win32' })).toBe(
      NO_ENGINE_ADVICE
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
