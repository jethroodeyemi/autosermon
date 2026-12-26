/**
 * The speech model a new install gets without being asked for it.
 *
 * A church that had just installed AutoSermon pressed Start and was told the
 * model was not installed and to go and install it in Settings: a download of
 * over a gigabyte that nothing had mentioned. Now the model Local mode will
 * run is fetched in the background as soon as setup is finished or skipped —
 * NVIDIA's pair where it fits (English, an engine for this computer, the
 * memory and cores for it), otherwise the Whisper model the computer can
 * carry, with the engine it needs — and the transcription panel and Settings
 * show how far it has got. A Start pressed meanwhile waits for it. The same
 * goes for a language the models here do not hear, whenever the sermon is put
 * in it: a church that changed it in Settings had English words written for
 * its Spanish sermon until it found the model to install.
 *
 * At most once for a language, and never once it has finished: a record beside the
 * models says whether an attempt is outstanding, done, or was undone by the
 * operator removing the last model. A failure is said once, with Retry, and
 * tried again at the next launch only because it never finished. Off under the
 * E2E harness, which launches hundreds of empty profiles, unless
 * AUTOSERMON_AUTO_MODEL=1 asks for it.
 *
 * Nothing here is on the audio path: it downloads files, and the driver that
 * reads them is made exactly as before.
 */
import { tr } from '../../../shared/i18n'
import { baseLanguage, sermonLanguage } from '../../../shared/languages'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ServiceContext } from '../../context'
import type { ModelSetup, Settings, TranscriptionMode } from '../../../shared/types'
import { log } from '../../log'
import {
  anyLocalModelRunnable,
  engineInstallable,
  findLocalBinary,
  installLocalEngine,
  installLocalModel,
  localModelBytes,
  localModelName,
  localModelRunnable,
  localModelWanted,
  resolveModelId
} from './modes'
import { ENGINE_BYTES, engineInstalled as nvidiaEngineInstalled, isNvidia, type InstallProgress } from './nvidia/install'

/* ------------------------------------------------------------ the rules */

/**
 * Whether this process installs a model by itself.
 *
 * AUTOSERMON_AUTO_MODEL=1 turns it on and =0 off, whatever else is set; with
 * neither it is on, except under the E2E harness, where every spec would
 * otherwise start a 1.3 GB download into a profile it throws away.
 */
export const autoInstallEnabled = (env: Record<string, string | undefined> = process.env): boolean => {
  if (env.AUTOSERMON_AUTO_MODEL === '1') return true
  if (env.AUTOSERMON_AUTO_MODEL === '0') return false
  return env.AUTOSERMON_E2E !== '1'
}

/** What happened to the last automatic install, kept beside the models. */
export interface SetupRecord {
  /**
   * started: begun and not finished — a failure, or the app closed during it;
   * done: finished, so a model the operator later deletes stays deleted;
   * declined: the operator removed the last model.
   */
  state: 'started' | 'done' | 'declined'
  model?: string
  at: number
  /** The sermon's language the models here were last got for; English before 1.0.19, which got no other. */
  language?: string
}

/**
 * Whether this launch should fetch a model without being asked.
 *
 * Only in Local mode, which is the default: a church transcribing through a
 * cloud provider or another AutoSermon has no use for a gigabyte on its disk.
 */
export const wantsAutoInstall = (facts: {
  enabled: boolean
  /** Setup finished or skipped; it is where the sermon language is chosen. */
  onboarded: boolean
  mode: TranscriptionMode
  /**
   * A model that can start, engine and all (modes.ts modelRunnable). Weights
   * without their engine do not count: the install then fetches the engine.
   */
  anyRunnable: boolean
  record: SetupRecord | null
  /** The sermon's language, and whether the model for it (modes.ts localModelWanted) can start. */
  language: string
  hears: boolean
}): boolean =>
  facts.enabled &&
  facts.onboarded &&
  facts.mode === 'local' &&
  (facts.language === (facts.record?.language ?? 'en')
    ? !facts.anyRunnable && (facts.record === null || facts.record.state === 'started')
    : !facts.hears)

/** Said where the Whisper engine cannot be downloaded, once the model is in place. */
export const macEngineAdvice = (): string => tr('Install the speech engine from Homebrew: run “brew install whisper.cpp” in Terminal.')
export const noEngineAdvice = (): string => tr(
  'No speech engine to download for this computer. Use “Locate engine” in Settings → Transcription.'
)

/**
 * What the operator still has to do after the model is in place, or null.
 *
 * NVIDIA's pair brings its own engine. Whisper's comes from whisper.cpp's
 * releases, which publish nothing runnable for a Mac: there, and on any
 * computer with no build, the engine is the one part that cannot be fetched.
 */
export const engineAdvice = (facts: {
  model: string
  /** A Whisper engine is already on this computer. */
  whisperEngine: boolean
  engineInstallable: boolean
  platform: string
}): string | null => {
  if (isNvidia(facts.model) || facts.whisperEngine || facts.engineInstallable) return null
  return facts.platform === 'darwin' ? macEngineAdvice() : noEngineAdvice()
}

/**
 * A failed download, said the way an operator can act on.
 *
 * What comes back from below is whatever failed: "fetch failed" offline,
 * "ENOSPC: no space left on device" on a full disk. Neither says what to do.
 */
export const setupFailure = (raw: string): string => {
  // The installer's own words (modes.ts), in whichever language the app is in, around the model's name.
  const already = tr('Already downloading {name}.', { name: '\n' }).split('\n')
  if (already.every((part) => raw.includes(part.trim()))) return raw
  if (/ENOSPC|no space|disk (is )?full/i.test(raw)) return tr('Not enough disk space for the speech model. Free up space and try again.')
  if (/EACCES|EPERM|EROFS|permission/i.test(raw)) {
    return tr('Could not save the speech model. Check that AutoSermon can write to its data folder.')
  }
  return tr('Could not download the speech model. Check the internet connection.')
}

/** A list of languages stepped through with the arrow keys comes to rest before anything is downloaded. */
const LANGUAGE_SETTLES_MS = 3_000

/** The whisper.cpp processor build is about eight megabytes; a guess for the bar until its size is known. */
const WHISPER_ENGINE_BYTES = 10_000_000

/* ------------------------------------------------------------ the record */

const RECORD_FILE = 'auto-install.json'
const recordPath = (ctx: ServiceContext): string => path.join(ctx.paths.models, RECORD_FILE)

export const readRecord = async (ctx: ServiceContext): Promise<SetupRecord | null> => {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(recordPath(ctx), 'utf8'))
    if (!parsed || typeof parsed !== 'object') return null
    const state = (parsed as { state?: unknown }).state
    return state === 'started' || state === 'done' || state === 'declined' ? (parsed as SetupRecord) : null
  } catch {
    return null
  }
}

const writeRecord = async (ctx: ServiceContext, record: SetupRecord): Promise<void> => {
  try {
    await fs.mkdir(ctx.paths.models, { recursive: true })
    await fs.writeFile(recordPath(ctx), JSON.stringify(record))
  } catch (err) {
    // Only costs an attempt at the next launch that was not needed.
    log.warn('transcription: could not record the automatic model install', err)
  }
}

/* -------------------------------------------------------- the controller */

export interface ModelSetupController {
  /** What the panel and Settings show, or null when there is nothing to say. */
  current: () => ModelSetup | null
  /** Begins now if this launch should, or as soon as setup is finished or skipped. */
  arm: () => void
  /** Installs the model Local mode will run, whatever the record says (Retry). True once it is in place. */
  run: () => Promise<boolean>
  /** The download a Start should wait for: the one under way, or a fresh attempt after one failed. */
  pending: () => Promise<boolean> | null
  /** Whether a Start is waiting for the download, which the panel says. */
  setWaiting: (waiting: boolean) => void
  /** Clears a failure or a note that something else has since put right. */
  refresh: () => Promise<void>
  /** The operator removed the last model: never fetch one again by ourselves. */
  declined: () => Promise<void>
  dispose: () => void
}

export const createModelSetup = (ctx: ServiceContext, onChange: () => void): ModelSetupController => {
  let setup: ModelSetup | null = null
  let active: Promise<boolean> | null = null
  let waiting = false
  let armed = false
  let unsubscribe: (() => void) | null = null

  const show = (next: ModelSetup | null): void => {
    setup = next
    onChange()
  }

  const fail = (model: string, name: string, raw: string | undefined): false => {
    log.warn(`transcription: the automatic install of ${model} failed: ${raw ?? 'no reason given'}`)
    show({ state: 'failed', model, name, percent: 0, message: setupFailure(raw ?? '') })
    return false
  }

  const spoken = (): string => baseLanguage(sermonLanguage(ctx.settings()))

  const install = async (): Promise<boolean> => {
    const last = await readRecord(ctx)
    const model = localModelWanted(ctx, last?.model)
    const language = spoken()
    const name = localModelName(model)
    const nvidia = isNvidia(model)
    const whisperEngine = nvidia ? false : Boolean(await findLocalBinary(ctx))
    const canFetchEngine = !nvidia && !whisperEngine && engineInstallable()
    const engineBytes = nvidia
      ? (await nvidiaEngineInstalled(ctx))
        ? 0
        : ENGINE_BYTES
      : canFetchEngine
        ? WHISPER_ENGINE_BYTES
        : 0
    const total = Math.max(1, localModelBytes(model) + engineBytes)

    show({ state: 'downloading', model, name, percent: 0 })
    // In the language before until this one is here, so the next launch still has it to get.
    await writeRecord(ctx, { state: 'started', model: last?.model ?? model, at: Date.now(), language: last?.language ?? 'en' })
    log.info(`transcription: installing ${model}, which hears ${language}`)

    let seen = 0
    const progress: InstallProgress = {
      quiet: true,
      onBytes: (bytes) => {
        seen += bytes
        // Never 100 until it is in place: the bar is partly a guess about the engine.
        const percent = Math.min(99, Math.floor((seen / total) * 100))
        if (setup?.state === 'downloading' && setup.model === model && percent !== setup.percent) {
          show({ ...setup, percent })
        }
      }
    }

    // Whisper's engine first, as installLocalModel does, so a retry after the model landed still fetches it.
    if (canFetchEngine) {
      const engine = await installLocalEngine(ctx, false, false, progress)
      if (!engine.ok) return fail(model, name, engine.error)
    }
    const res = await installLocalModel(ctx, model, progress)
    if (!res.ok) return fail(model, name, res.error)

    await writeRecord(ctx, { state: 'done', model, at: Date.now(), language })
    // Selected once installed, as Settings does, so a later change of language cannot strand it.
    if (resolveModelId(ctx.settings().transcription.localModel) !== model) {
      await ctx.patchSettings({ transcription: { localModel: model } })
    }
    const advice = engineAdvice({
      model,
      whisperEngine: nvidia || Boolean(await findLocalBinary(ctx)),
      engineInstallable: engineInstallable(),
      platform: process.platform
    })
    log.info(`transcription: ${model} installed by itself${advice ? '; the engine is still needed' : ''}`)
    if (advice) {
      show({ state: 'manual', model, name, percent: 100, message: advice })
    } else {
      show(null)
      // Not for Check again finding a model that was already there.
      if (seen > 0) ctx.toast('success', tr('{name} installed.', { name }))
    }
    return true
  }

  const run = (): Promise<boolean> => {
    if (active) return active
    const attempt = install()
      .catch((err: unknown) => {
        const model = setup?.model ?? ''
        return fail(model, setup?.name ?? localModelName(model), err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (active === attempt) active = null
      })
    active = attempt
    return attempt
  }

  const facts = async (): Promise<Parameters<typeof wantsAutoInstall>[0]> => {
    const settings = ctx.settings()
    const record = await readRecord(ctx)
    return {
      enabled: autoInstallEnabled(),
      onboarded: settings.ui.onboardingDone,
      mode: settings.transcription.mode,
      anyRunnable: await anyLocalModelRunnable(ctx),
      record,
      language: spoken(),
      hears: await localModelRunnable(ctx, localModelWanted(ctx, record?.model))
    }
  }

  /** Gets the model the sermon's language needs, if this is a time to; and again when the language has moved on meanwhile. */
  const begin = async (): Promise<void> => {
    if (active) await active
    const language = spoken()
    if (!wantsAutoInstall(await facts())) return
    if ((await run()) && spoken() !== language) await begin()
  }

  let timer: NodeJS.Timeout | null = null
  let looked = ''
  /** Looks whether a model is to be fetched, once for each language the sermon is put in after setup. */
  const look = (settings: Settings): void => {
    const language = baseLanguage(sermonLanguage(settings))
    if (!settings.ui.onboardingDone || language === looked) return
    const first = looked === ''
    looked = language
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      void begin().catch((err: unknown) => log.warn('transcription: could not check for a speech model', err))
    }, first ? 0 : LANGUAGE_SETTLES_MS)
  }

  return {
    current: () =>
      setup && waiting && setup.state === 'downloading' ? { ...setup, startsAfter: true } : setup,

    arm: () => {
      if (armed || !autoInstallEnabled()) return
      armed = true
      // First launch: the sermon language is chosen in setup, and it decides the model.
      look(ctx.settings())
      unsubscribe = ctx.onSettingsChanged(look)
    },

    run,

    pending: () => {
      if (active) return active
      if (setup?.state === 'failed') return run()
      return null
    },

    setWaiting: (next) => {
      if (waiting === next) return
      waiting = next
      onChange()
    },

    refresh: async () => {
      if (active || !setup) return
      if (setup.state === 'failed' && !wantsAutoInstall({ ...(await facts()), enabled: true, onboarded: true, mode: 'local' })) show(null)
      else if (setup.state === 'manual' && (await findLocalBinary(ctx))) show(null)
    },

    declined: async () => {
      if (active) return
      await writeRecord(ctx, { state: 'declined', at: Date.now(), language: spoken() })
      if (setup && setup.state !== 'downloading') show(null)
    },

    dispose: () => {
      if (timer) clearTimeout(timer)
      timer = null
      unsubscribe?.()
      unsubscribe = null
    }
  }
}
