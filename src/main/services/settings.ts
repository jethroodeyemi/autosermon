/**
 * Settings and secret storage.
 *
 * `settings.json` is the single persisted blob for user preferences. It is
 * always read back through a deep merge over `defaultSettings()` so a file
 * written by an older build gains new keys instead of breaking the renderer.
 * API keys never live in that file: they go into `secrets.json`, encrypted
 * with the OS keychain via `safeStorage`, and only a boolean `hasKey` ever
 * crosses IPC.
 */
import { APP_LANGUAGES, tr } from '../../shared/i18n'
import { dialog, safeStorage } from 'electron'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from '../../shared/cloud'
import { DECK_SIZES, REFLOW_SIZES, defaultSettings } from '../../shared/defaults'
import { POWERPOINT_IMPORTS } from '../../shared/import-files'
import { coerceSongGroups } from '../../shared/songGroups'
import { coerceStreamSettings } from '../../shared/stream'
import { coerceInputs } from '../../shared/inputs'
import { OVERLAY_TRANSITIONS, TRANSITION_MAX_MS, TRANSITION_SIDES } from '../../shared/overlay-transition'
import type { SaveDialogResult } from '../../shared/ipc'
import type { AiProviderId, Settings } from '../../shared/types'
import type { AppPaths, ServiceContext, ServiceModule } from '../context'
import { keychainAvailable } from '../keychain'
import { log } from '../log'
import { renameWhenFree } from '../rename'

/** Cross-service surface published as `ctx.services.secrets`. */
export interface SecretsApi {
  /** Decrypted key for a provider, or null when none is stored. */
  get: (provider: AiProviderId) => string | null
  set: (provider: AiProviderId, key: string) => Promise<void>
  clear: (provider: AiProviderId) => Promise<void>
  /** Providers that currently have a key on disk. */
  list: () => AiProviderId[]
  /** A secret that is not an AI key, such as the stream key, kept the same way. */
  getNamed: (name: NamedSecret) => string | null
  setNamed: (name: NamedSecret, value: string) => Promise<void>
  clearNamed: (name: NamedSecret) => Promise<void>
}

/** Secrets kept beside the AI keys: the stream key. */
export type NamedSecret = 'stream-key'

declare module '../context' {
  interface Services {
    secrets?: SecretsApi
  }
}

/** Bump when `migrations` gains a step; must match `defaultSettings().version`. */
const SETTINGS_VERSION = 9
const WRITE_DEBOUNCE_MS = 250

const PROVIDERS: AiProviderId[] = ['cloud', 'openai', 'anthropic', 'gemini', 'groq', 'ollama']

interface SecretsFile {
  version: number
  /** false means the keys are stored as plain text because no keychain exists. */
  encrypted: boolean
  /** provider id -> base64 ciphertext (encrypted) or the raw key (plaintext). */
  providers: Record<string, string>
}

export interface SettingsStore {
  get: () => Settings
  patch: (patch: unknown) => Promise<Settings>
  replace: (next: unknown) => Promise<Settings>
  reset: () => Promise<Settings>
  onChange: (listener: (settings: Settings) => void) => () => void
  secrets: SecretsApi
  /** Force any debounced write to disk and wait for it. */
  flush: () => Promise<void>
}

/* ------------------------------------------------------------------ state */

let paths: AppPaths | null = null
let secretsPath = ''
let current: Settings = defaultSettings()
let secrets: SecretsFile = { version: 1, encrypted: false, providers: {} }
let store: SettingsStore | null = null
let ctxRef: ServiceContext | null = null
let warnedPlaintext = false

const listeners = new Set<(settings: Settings) => void>()
let writeTimer: NodeJS.Timeout | null = null
let writeChain: Promise<void> = Promise.resolve()

/* ----------------------------------------------------------- primitives */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isMissing = (err: unknown): boolean =>
  (err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'

/** The same settings, branch for branch. A merge shares the branches it did not touch, so most compare by identity. */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
  if (!isRecord(a) || !isRecord(b)) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => key in b && sameValue(a[key], b[key]))
}

/** Merge `patch` into `base`. Objects recurse; arrays and scalars replace. */
function deepMerge<T>(base: T, patch: unknown): T {
  if (!isRecord(patch)) return base
  if (!isRecord(base)) return patch as T
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    const existing = out[key]
    if (isRecord(value) && isRecord(existing)) out[key] = deepMerge(existing, value)
    else if (Array.isArray(value)) out[key] = value.slice()
    else out[key] = value
  }
  return out as T
}

/** A file's text exactly as it is written, so a launch can tell whether writing it again would change anything. */
const jsonText = (data: unknown): string => `${JSON.stringify(data, null, 2)}\n`

async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  const tmp = `${file}.tmp`
  const text = jsonText(data)
  try {
    await writeFile(tmp, text, 'utf8')
    await renameWhenFree(tmp, file)
  } catch (err) {
    await unlink(tmp).catch(() => undefined)
    throw err
  }
}

/* ---------------------------------------------------------- migrations */

type Migration = (data: Record<string, unknown>) => Record<string, unknown>

/**
 * Keyed by the version being migrated *from*. Version 0 covers every file
 * written before `version` existed.
 */
const migrations: Record<number, Migration> = {
  0: (data) => {
    // Pre-1.0 builds kept provider API keys inline in settings.json. Strip
    // them here; `loadSecrets` has already harvested them into the keychain.
    const ai = isRecord(data.ai) ? data.ai : null
    const providers = ai && isRecord(ai.providers) ? ai.providers : null
    if (providers) {
      for (const config of Object.values(providers)) {
        if (!isRecord(config)) continue
        if (typeof config.apiKey === 'string') {
          config.hasKey = config.apiKey.length > 0
          delete config.apiKey
        }
      }
    }
    return data
  },
  1: (data) => {
    /*
     * The notes guidance that told the model to lift the speaker's words.
     *
     * "Prefer the speaker's own wording" is an instruction to cut a run of
     * words out of a transcript that arrives mid-sentence and full of the
     * recogniser's mistakes, and what reached the congregation was fragments.
     * Changing the shipped default fixes nothing for anyone who already has a
     * settings file, because theirs is written down.
     *
     * Only replaced when it is still word for word what shipped: a church that
     * has written its own guidance keeps it.
     */
    const bible = isRecord(data.bible) ? data.bible : null
    const notes = bible && isRecord(bible.aiNotes) ? bible.aiNotes : null
    if (notes && typeof notes.guidance === 'string' && notes.guidance.trim() === OLD_NOTES_GUIDANCE) {
      notes.guidance = defaultSettings().bible.aiNotes.guidance
    }
    return data
  },
  2: (data) => {
    /*
     * One recording-name choice instead of two.
     *
     * "Naming pattern" offered Session + timestamp or Timestamp only, and an
     * "Include session name in filename" switch beside it did the same job:
     * off, it made Session + timestamp write timestamp-only names. The switch
     * is gone, so a church that had turned it off keeps the names it chose.
     */
    const recorder = isRecord(data.recorder) ? data.recorder : null
    if (recorder) {
      if (recorder.includeSessionName === false && recorder.naming === 'session-timestamp') {
        recorder.naming = 'timestamp'
      }
      delete recorder.includeSessionName
    }
    return data
  },
  3: (data) => {
    /*
     * A saved "AutoSermon Cloud" default is the old shipped default, not a
     * choice.
     *
     * 1.0.0 shipped with Cloud as the default provider when Cloud did not
     * exist, and nobody could have picked it since. Now that Cloud AI is live
     * and spends the plan's credits, keeping that value would send a church
     * that has connected its own key to Cloud instead. Cleared to "none", the
     * church's own provider is used first and Cloud only when it has none.
     */
    const ai = isRecord(data.ai) ? data.ai : null
    if (ai && ai.defaultProvider === 'cloud') {
      ai.defaultProvider = ''
      ai.defaultModel = ''
    }
    return data
  },
  4: (data) => {
    /*
     * Songs joined Auto live's list, and the notes left its default.
     *
     * Song slides went up whatever the list said, so a church's saved list
     * says nothing about them: it is given Songs, and songs keep going up
     * until the church takes them off. A list still exactly as it shipped
     * (verses, points, applications, quotes) was never chosen, and becomes
     * the new default, songs and verses; one a church changed keeps its
     * choices.
     */
    const bible = isRecord(data.bible) ? data.bible : null
    const general = bible && isRecord(bible.general) ? bible.general : null
    if (general && Array.isArray(general.autoLiveKinds)) {
      const kinds = general.autoLiveKinds as unknown[]
      const shipped = ['verse', 'point', 'application', 'quote']
      const untouched = kinds.length === shipped.length && shipped.every((k) => kinds.includes(k))
      if (untouched) general.autoLiveKinds = ['song', 'verse']
      else if (!kinds.includes('song')) general.autoLiveKinds = ['song', ...kinds]
    }
    return data
  },
  5: (data) => {
    /*
     * The clears moved to ProPresenter's function keys (13 Dec): F1 Clear
     * All, F2 Slide, F3 Media, F4 Props, F5 Audio, F6 Messages. A key still
     * the one that shipped was never chosen, and moves; one a church changed
     * stays, and so does any whose new key the church already gave to
     * something else (another shortcut, or a song section), which would
     * otherwise do two things. On or off stays as it was.
     */
    const hotkeys = isRecord(data.hotkeys) ? data.hotkeys : null
    if (!hotkeys) return data
    const songs = isRecord(data.songs) ? data.songs : null
    const taken = new Set<string>()
    for (const binding of Object.values(hotkeys)) if (isRecord(binding) && typeof binding.key === 'string') taken.add(binding.key)
    if (songs && Array.isArray(songs.groups)) {
      for (const group of songs.groups) if (isRecord(group) && typeof group.key === 'string') taken.add(group.key)
    }
    for (const [id, [shipped, now]] of Object.entries(FUNCTION_KEY_CLEARS)) {
      const binding = hotkeys[id]
      if (!isRecord(binding) || binding.key !== shipped || taken.has(now)) continue
      binding.key = now
      taken.add(now)
    }
    return data
  },
  6: (data) => {
    /*
     * The settings retired on 22 Dec: what each shipped as is now simply how
     * the app works. Taken out of the file too, so an export or a backup no
     * longer carries them. A model chosen for the default provider becomes
     * that provider's own.
     */
    const ai = isRecord(data.ai) ? data.ai : null
    const model = typeof ai?.defaultModel === 'string' ? ai.defaultModel.trim() : ''
    if (ai && model && typeof ai.defaultProvider === 'string' && isRecord(ai.providers)) {
      const config = ai.providers[ai.defaultProvider]
      if (isRecord(config)) config.defaultModel = model
    }
    for (const path of RETIRED) dropAt(data, path)
    /*
     * The slides left Auto live's list: linking them to a session is what
     * sends them. A church that had taken them off keeps the songs no session
     * is linked to off its screens, which is now the other switch.
     */
    const bible = isRecord(data.bible) ? data.bible : null
    const general = bible && isRecord(bible.general) ? bible.general : null
    if (general && Array.isArray(general.autoLiveKinds)) {
      const kinds = general.autoLiveKinds as unknown[]
      if (!kinds.includes('song') && general.followOutsideSession === true) general.followOutsideSession = false
      general.autoLiveKinds = kinds.filter((kind) => kind !== 'song')
    }
    const midi = isRecord(data.midi) ? data.midi : null
    if (midi && Array.isArray(midi.bindings)) {
      midi.bindings = midi.bindings.filter((b) => !(isRecord(b) && b.action === 'blackout'))
    }
    const display = isRecord(data.display) ? data.display : null
    if (display && Array.isArray(display.outputs)) {
      for (const output of display.outputs) {
        if (!isRecord(output)) continue
        delete output.showTimer
        delete output.blackout
      }
    }
    return data
  },
  7: (data) => {
    // One length of fade was all there was to choose, for both. Each has a transition of its own now, and starts out with that.
    const props = isRecord(data.props) ? data.props : null
    if (!props || typeof props.fadeMs !== 'number' || !Number.isFinite(props.fadeMs)) return data
    const transition = props.fadeMs > 0 ? { kind: 'fade', duration: props.fadeMs } : { kind: 'none' }
    data.props = { transition }
    data.messages = { transition: { ...transition } }
    return data
  },
  8: (data) => {
    /*
     * The Recorder and Stream pages became one, Live (24 Dec), and its
     * switcher takes its cameras and sound from Settings → Inputs, where the
     * screens already had theirs. The stream's own list joins that one, first
     * in it, so each camera keeps its button: one that was on both is the one
     * already there, and the lead camera, the media feed and the rules name
     * it. The screen over the cameras is downstream key 1.
     */
    const stream = isRecord(data.stream) ? data.stream : {}
    const inputs = isRecord(data.inputs) ? data.inputs : {}
    const list = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter(isRecord) : [])
    const device = (v: Record<string, unknown>, name = 'device'): string =>
      `${typeof v[name] === 'string' ? v[name] : ''}#${typeof v[`${name}Index`] === 'number' ? v[`${name}Index`] : 0}`
    const video = list(inputs.video)
    const audio = list(inputs.audio)

    const renamed = new Map<string, string>()
    const first: Array<Record<string, unknown>> = []
    for (const camera of list(stream.cameras)) {
      if (typeof camera.id !== 'string' || typeof camera.device !== 'string' || !camera.device) continue
      const there = video.find((v) => device(v) === device(camera))
      if (there) {
        renamed.set(`cam:${camera.id}`, `cam:${String(there.id)}`)
        if (!first.includes(there)) first.push(there)
        continue
      }
      const id = video.some((v) => v.id === camera.id) ? `${camera.id}-live` : camera.id
      renamed.set(`cam:${camera.id}`, `cam:${id}`)
      first.push({ ...camera, id, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false })
    }

    const channels: Record<string, unknown> = {}
    for (const a of audio) if (typeof a.id === 'string') channels[a.id] = { mix: 'off', gainDb: 0, delayMs: 0 }
    if (typeof stream.audioDevice === 'string' && stream.audioDevice) {
      let sound = audio.find((a) => device(a) === device(stream, 'audioDevice'))
      if (!sound) {
        sound = {
          id: audio.some((a) => a.id === 'live-sound') ? 'live-sound-2' : 'live-sound',
          name: stream.audioDevice,
          device: stream.audioDevice,
          ...(typeof stream.audioDeviceIndex === 'number' ? { deviceIndex: stream.audioDeviceIndex } : {})
        }
        audio.push(sound)
      }
      channels[String(sound.id)] = { mix: 'on', gainDb: 0, delayMs: 0 }
      // It went with the ATEM's program too, when this computer sent that.
      stream.atem = { ...(isRecord(stream.atem) ? stream.atem : {}), programAudio: sound.id }
    }

    const named = (v: unknown): unknown => (typeof v === 'string' ? (renamed.get(v) ?? v) : v)
    const auto = isRecord(stream.auto) ? stream.auto : null
    if (auto) {
      auto.lead = named(auto.lead)
      auto.media = named(auto.media)
      for (const rule of list(auto.rules)) {
        for (const field of ['watch', 'to']) if (field in rule) rule[field] = named(rule[field])
        if (Array.isArray(rule.sources)) rule.sources = rule.sources.map(named)
      }
    }

    const was = isRecord(stream.transition) ? stream.transition : {}
    const { cameras: _cameras, audioDevice: _sound, audioDeviceIndex: _index, overlayOutputId, transition: _transition, ...kept } = stream
    // A file that said nothing of either still says nothing: the defaults are what it means.
    if (isRecord(data.inputs) || first.length + audio.length > 0) data.inputs = { ...inputs, video: [...first, ...video.filter((v) => !first.includes(v))], audio }
    if (isRecord(data.stream) || isRecord(data.inputs)) {
      data.stream = {
        ...kept,
        inputsAdded: first.length + video.length > 0,
        panel: {
          ...(isRecord(stream.panel) ? stream.panel : {}),
          ...(typeof was.durationMs === 'number' ? { rates: { mix: was.durationMs } } : {}),
          ...(typeof overlayOutputId === 'string' && overlayOutputId ? { dsks: [{ fill: `screen:${overlayOutputId}`, onAir: true }] } : {}),
          audio: { ...(isRecord(stream.panel) && isRecord(stream.panel.audio) ? stream.panel.audio : {}), channels }
        }
      }
    }
    // The camera and microphones the Recorder had were kept by ids only its page could read.
    const recorder = isRecord(data.recorder) ? data.recorder : null
    if (recorder) for (const key of ['cameraId', 'videoAudioId', 'audioId']) delete recorder[key]
    const features = isRecord(data.features) ? data.features : null
    if (features) {
      features.live = features.recorder !== false || features.stream !== false
      delete features.recorder
      delete features.stream
    }
    return data
  }
}

/** Settings that are gone (migration 6). */
const RETIRED: string[][] = [
  ['transcription', 'sampleRate'],
  ['transcription', 'silenceTimeout'],
  ...['mode', 'model', 'strict', 'minChunkWords', 'maxChunkWords', 'priorChunks'].map((key) => ['bible', 'paraphrase', key]),
  ...[
    'followNewDetections',
    'addDetectedToHistory',
    'addDetectedToChatOnGoLive',
    'followLiveInBibleTab',
    'openBibleOnGoLive',
    'goLiveOnEnter',
    'hoverPreview',
    'directColor',
    'paraphraseColor'
  ].map((key) => ['bible', 'general', key]),
  ...['scripture', 'deck', 'translation', 'holdTimer', 'takeDown', 'followReader', 'song', 'deskWords', 'holdRenewals'].map(
    (key) => ['voice', 'requests', key]
  ),
  ['display', 'timer'],
  ['songs', 'onlyWhenLyricDeck'],
  ['recorder', 'naming'],
  ...['deviceId', 'channel', 'note', 'velocity'].map((key) => ['midi', key]),
  ['ai', 'defaultModel'],
  ['hotkeys', 'blackout']
]

/** The clears' keys before ProPresenter's function keys, and after (migration 5). */
const FUNCTION_KEY_CLEARS: Record<string, [string, string]> = {
  clearOutput: ['Shift+X', 'F1'],
  clearSlideLayer: ['Shift+C', 'F2'],
  clearMediaLayer: ['Shift+M', 'F3'],
  clearPropsLayer: ['Shift+P', 'F4'],
  clearAudioLayer: ['Shift+U', 'F5'],
  clearMessagesLayer: ['Shift+E', 'F6']
}

/** The notes guidance shipped before it asked for whole sentences. */
const OLD_NOTES_GUIDANCE =
  'Capture concise, quotable notes as the sermon unfolds. Prefer the speaker’s own wording. ' +
  'One idea per note, at most 18 words. Skip filler, greetings and repetition.'

/** Pull any plaintext keys out of a legacy settings blob. */
function harvestLegacyKeys(data: Record<string, unknown>): Array<[AiProviderId, string]> {
  const found: Array<[AiProviderId, string]> = []
  const ai = isRecord(data.ai) ? data.ai : null
  const providers = ai && isRecord(ai.providers) ? ai.providers : null
  if (!providers) return found
  for (const [name, config] of Object.entries(providers)) {
    if (!isRecord(config)) continue
    const key = config.apiKey
    if (typeof key === 'string' && key.trim() && isProvider(name)) found.push([name, key.trim()])
  }
  return found
}

/**
 * Brings a settings file forward to the current version.
 *
 * Exported because what it does is a decision about somebody's saved data —
 * whose guidance gets replaced and whose is left alone — and that is worth
 * pinning down in a test rather than only in a comment.
 */
export function migrateSettings(raw: Record<string, unknown>): Record<string, unknown> {
  let data = raw
  let version = typeof data.version === 'number' && Number.isFinite(data.version) ? data.version : 0
  while (version < SETTINGS_VERSION) {
    const step = migrations[version]
    if (!step) break
    try {
      data = step(data)
    } catch (err) {
      log.error(`settings: migration ${version} -> ${version + 1} failed`, err)
      break
    }
    version += 1
  }
  data.version = SETTINGS_VERSION
  return data
}

/** Takes one key out of a settings file, wherever its section is there to hold it. */
function dropAt(data: Record<string, unknown>, path: string[]): void {
  let node: unknown = data
  for (const key of path.slice(0, -1)) node = isRecord(node) ? node[key] : null
  if (isRecord(node)) delete node[path[path.length - 1]]
}

function isProvider(value: string): value is AiProviderId {
  return (PROVIDERS as string[]).includes(value)
}

/* -------------------------------------------------------------- secrets */

function encode(value: string, encrypted: boolean): string {
  // Plaintext keys are stored verbatim: obfuscating them would imply a
  // protection that does not exist, and the warning already says so.
  if (!encrypted) return value
  return safeStorage.encryptString(value).toString('base64')
}

function decode(value: string, encrypted: boolean): string | null {
  if (!encrypted) return value
  try {
    if (!safeStorage.isEncryptionAvailable()) {
      log.warn('settings: an encrypted key exists but the OS keychain is unavailable')
      return null
    }
    return safeStorage.decryptString(Buffer.from(value, 'base64'))
  } catch (err) {
    log.error('settings: could not decrypt a stored secret', err)
    return null
  }
}

function warnPlaintextOnce(): void {
  if (warnedPlaintext) return
  warnedPlaintext = true
  log.warn('settings: OS encryption unavailable — API keys are stored unencrypted')
  ctxRef?.toast('warn', tr('No secure keychain is available. AI keys are stored unencrypted.'))
}

/** Re-encode every stored value when the encryption mode changes. */
function alignEncryptionMode(): boolean {
  const available = keychainAvailable()
  if (!available) warnPlaintextOnce()
  if (available === secrets.encrypted) return available

  const migrated: Record<string, string> = {}
  for (const [name, value] of Object.entries(secrets.providers)) {
    const plain = decode(value, secrets.encrypted)
    if (plain === null) continue
    migrated[name] = encode(plain, available)
  }
  secrets = { version: 1, encrypted: available, providers: migrated }
  log.info(`settings: secrets re-encoded (encrypted=${available})`)
  return available
}

/** One write at a time: two at once share the temp file, and one of the keys was not saved. */
let writingSecrets: Promise<void> = Promise.resolve()

async function persistSecrets(): Promise<void> {
  try {
    const write = writingSecrets.then(() => writeJsonAtomic(secretsPath, secrets))
    writingSecrets = write.catch(() => undefined)
    await write
  } catch (err) {
    log.error('settings: could not write secrets.json', err)
    ctxRef?.toast('error', tr('Could not save the API key to disk.'))
    throw new Error(tr('Could not save the API key to disk.'))
  }
}

async function loadSecrets(file: string): Promise<SecretsFile> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (isRecord(parsed)) {
      // `values` was the field name used by the first 2.0 betas.
      const bag = isRecord(parsed.providers)
        ? parsed.providers
        : isRecord(parsed.values)
          ? parsed.values
          : null
      if (bag) {
        const providers: Record<string, string> = {}
        for (const [name, value] of Object.entries(bag)) {
          if (typeof value === 'string' && value.length > 0) providers[name] = value
        }
        return { version: 1, encrypted: parsed.encrypted === true, providers }
      }
    }
  } catch (err) {
    if (!isMissing(err)) log.warn('settings: secrets.json is unreadable, starting empty', err)
  }
  return { version: 1, encrypted: false, providers: {} }
}

const secretsApi: SecretsApi = {
  get(provider) {
    const stored = secrets.providers[provider]
    if (!stored) return null
    const value = decode(stored, secrets.encrypted)
    return value && value.length > 0 ? value : null
  },
  async set(provider, key) {
    const trimmed = typeof key === 'string' ? key.trim() : ''
    if (!trimmed) {
      await secretsApi.clear(provider)
      return
    }
    const encrypted = alignEncryptionMode()
    secrets.providers[provider] = encode(trimmed, encrypted)
    await persistSecrets()
    // Announced even when it replaces a key, which leaves hasKey as it was.
    await applyPatch({ ai: { providers: { [provider]: { hasKey: true } } } }, true)
    log.info(`settings: stored an API key for "${provider}"`)
  },
  async clear(provider) {
    if (!(provider in secrets.providers)) {
      await applyPatch({ ai: { providers: { [provider]: { hasKey: false } } } })
      return
    }
    delete secrets.providers[provider]
    await persistSecrets()
    await applyPatch({ ai: { providers: { [provider]: { hasKey: false } } } }, true)
    log.info(`settings: cleared the API key for "${provider}"`)
  },
  list() {
    return PROVIDERS.filter((provider) => Boolean(secrets.providers[provider]))
  },
  getNamed(name) {
    const stored = secrets.providers[name]
    if (!stored) return null
    const value = decode(stored, secrets.encrypted)
    return value && value.length > 0 ? value : null
  },
  async setNamed(name, value) {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (!trimmed) return secretsApi.clearNamed(name)
    const encrypted = alignEncryptionMode()
    secrets.providers[name] = encode(trimmed, encrypted)
    await persistSecrets()
    await applyPatch({}, true)
    log.info(`settings: stored the secret "${name}"`)
  },
  async clearNamed(name) {
    const had = name in secrets.providers
    if (had) {
      delete secrets.providers[name]
      await persistSecrets()
      log.info(`settings: cleared the secret "${name}"`)
    }
    await applyPatch({}, had)
  }
}

/* --------------------------------------------------------- persistence */

function saveNow(): Promise<void> {
  const file = paths?.settingsFile
  if (!file) return writeChain
  const snapshot = current
  writeChain = writeChain
    .then(() => writeJsonAtomic(file, snapshot))
    .catch((err) => {
      log.error('settings: could not write settings.json', err)
      ctxRef?.toast('error', tr('Could not save settings to disk.'))
    })
  return writeChain
}

function scheduleSave(): void {
  if (writeTimer) clearTimeout(writeTimer)
  writeTimer = setTimeout(() => {
    writeTimer = null
    void saveNow()
  }, WRITE_DEBOUNCE_MS)
  writeTimer.unref?.()
}

async function flush(): Promise<void> {
  if (writeTimer) {
    clearTimeout(writeTimer)
    writeTimer = null
    await saveNow()
  }
  await writeChain
}

function notify(): void {
  for (const listener of listeners) {
    try {
      listener(current)
    } catch (err) {
      log.error('settings: a change listener threw', err)
    }
  }
}

/** `hasKey` is derived from the secret store — never trusted from a patch. */
function syncHasKey(settings: Settings): Settings {
  // Rebuild rather than mutate: deepMerge shares untouched branches with the
  // previous snapshot, and a pending disk write must not change underneath us.
  const providers = {} as Settings['ai']['providers']
  for (const provider of PROVIDERS) {
    const config = settings.ai.providers[provider] ?? { hasKey: false }
    providers[provider] = { ...config, hasKey: Boolean(secrets.providers[provider]) }
  }
  const stream = { ...settings.stream, hasKey: Boolean(secrets.providers['stream-key']) }
  return { ...settings, ai: { ...settings.ai, providers }, stream }
}

/* ----------------------------------------------------------- validation */

const clampNum = (value: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(hi, Math.max(lo, n))
}

/** Numeric fields with a range that must hold, whatever wrote them. */
const RANGES: Array<{ path: string[]; lo: number; hi: number }> = [
  { path: ['bible', 'threshold'], lo: 0, hi: 100 },
  { path: ['bible', 'paraphrase', 'threshold'], lo: 0, hi: 100 },
  { path: ['transcription', 'historyDays'], lo: 0, hi: 3650 },
  // Matches Settings → Outputs › Automatic slides; unbounded let the LAN API
  // or an import store a negative value, which behaved as "never clears".
  { path: ['display', 'autoClearSeconds'], lo: 0, hi: 3600 },
  { path: ['network', 'port'], lo: 1024, hi: 65535 },
  { path: ['props', 'transition', 'duration'], lo: 0, hi: TRANSITION_MAX_MS },
  { path: ['messages', 'transition', 'duration'], lo: 0, hi: TRANSITION_MAX_MS },
  { path: ['recovery', 'retentionDays'], lo: 0, hi: 3650 },
  // Up to the Size slider's right end, which saves one slide across (DECK_SIZES.fill).
  { path: ['ui', 'thumbWidth'], lo: 120, hi: DECK_SIZES.fill },
  // The reflow editor's sliders' own ends.
  { path: ['ui', 'reflowTextSize'], lo: REFLOW_SIZES.textSize.min, hi: REFLOW_SIZES.textSize.max },
  { path: ['ui', 'reflowThumbWidth'], lo: REFLOW_SIZES.thumbWidth.min, hi: REFLOW_SIZES.thumbWidth.max },
  { path: ['display', 'mediaSound', 'volume'], lo: 0, hi: 1 }
]

/** String fields that may only hold one of a fixed set. */
const ENUMS: Array<{ path: string[]; values: readonly string[] }> = [
  { path: ['appLanguage'], values: ['system', ...APP_LANGUAGES.map((l) => l.value)] },
  { path: ['libraryLanguage'], values: ['', ...APP_LANGUAGES.map((l) => l.value)] },
  { path: ['ui', 'theme'], values: ['dark', 'light'] },
  { path: ['ui', 'view'], values: ['grid', 'list'] },
  { path: ['ui', 'powerPointImport'], values: POWERPOINT_IMPORTS },
  ...['props', 'messages'].flatMap((layer) => [
    { path: [layer, 'transition', 'kind'], values: OVERLAY_TRANSITIONS.map((t) => t.kind) },
    { path: [layer, 'transition', 'side'], values: TRANSITION_SIDES }
  ]),
  { path: ['transcription', 'mode'], values: ['cloud', 'local', 'remote'] },
  // An unknown request mode used to behave as 'act', the one that changes the screens.
  { path: ['voice', 'requests', 'mode'], values: ['off', 'suggest', 'act'] },
  {
    path: ['transcription', 'cloudProvider'],
    // Deepgram and AssemblyAI were listed but never usable, and Cloud only counts
    // while it is live; a file naming any of them falls back to the default.
    values: [...(CLOUD_TRANSCRIPTION_LIVE ? ['autosermon'] : []), 'openai', 'groq', 'gemini']
  },
  { path: ['bible', 'searchMode'], values: ['online', 'offline'] },
  { path: ['bible', 'general', 'verseNumbers'], values: ['superscript', 'inline', 'hidden'] },
  /*
   * '' is "no provider chosen". Cloud is only a value while Cloud AI is live:
   * a file that names it then falls back to '' here, on load and on every
   * patch. (A file from before Cloud AI went live named it as the shipped
   * default, not as a choice; migration 3 clears that once.)
   */
  {
    path: ['ai', 'defaultProvider'],
    values: ['', ...(CLOUD_AI_LIVE ? ['cloud'] : []), 'openai', 'anthropic', 'gemini', 'groq', 'ollama']
  },
  { path: ['network', 'syncMode'], values: ['off', 'master', 'slave', 'peer'] },
  { path: ['display', 'videoPlayback'], values: ['auto', '720', 'original'] }
]

const at = (obj: unknown, path: string[]): unknown =>
  path.reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], obj)

const setAt = (obj: Record<string, unknown>, path: string[], value: unknown): void => {
  let node = obj
  for (const key of path.slice(0, -1)) {
    const child = node[key]
    if (!child || typeof child !== 'object') return
    node = child as Record<string, unknown>
  }
  node[path[path.length - 1]] = value
}

/**
 * Coerces anything out of range or off-list back to something usable.
 *
 * Patches arrive from the renderer, the LAN HTTP API, an imported settings
 * file and a sync peer. A threshold of 5000 would make every search return
 * nothing, and a transcription mode no driver implements would fail every
 * attempt to start — both silently, and both on a Sunday morning. The
 * defaults are the fallback, so the app is always in a state it can run in.
 */
/**
 * Forces every value to the type its default has.
 *
 * RANGES and ENUMS below only cover numbers and known string sets, which left
 * booleans and whole sections unchecked: `display.web.enabled` could be set to
 * the string "yes", which persisted to disk and — being truthy — turned the
 * browser display on from a value no control can produce. An entire section
 * could be replaced by a string and survive a restart.
 *
 * That matters beyond a misbehaving renderer, because settings also arrive
 * from an imported file, the LAN API and a restored backup, none of which this
 * app wrote.
 *
 * A list is a list: a value that is not one is the default. What is inside a
 * list varies by key (sanitize checks the lists of text); null-valued defaults
 * are left alone.
 */
function conform(value: unknown, base: unknown): unknown {
  if (Array.isArray(base)) return Array.isArray(value) ? value : base
  if (base === null) return value
  if (typeof base === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return base
    const out = value as Record<string, unknown>
    for (const [key, fallback] of Object.entries(base as Record<string, unknown>)) {
      if (key in out) out[key] = conform(out[key], fallback)
    }
    return out
  }
  return typeof value === typeof base ? value : base
}

/**
 * Lists of text. A list of anything else is the empty list, and an entry that
 * is not text is dropped, so a reader can walk one without checking each.
 */
const TEXT_LISTS: string[][] = [
  ['network', 'syncPeers'],
  ['bible', 'starred']
]

/**
 * The digits of a PIN, and nothing else, up to eight. A phone page's PIN
 * field takes digits only, so a PIN with a letter in it could never be typed.
 */
const digitsOf = (value: unknown): string => (typeof value === 'string' ? value.replace(/\D/g, '').slice(0, 8) : '')

function sanitize(next: Settings, previous?: Settings): Settings {
  const base = defaultSettings() as unknown as Record<string, unknown>
  const out = conform(next, base) as Record<string, unknown>

  for (const path of TEXT_LISTS) {
    const list = at(out, path)
    if (list === undefined) continue
    const kept = Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string') : []
    setAt(out, path, kept)
  }

  /*
   * A phone PIN is 4 to 8 digits.
   *
   * The Settings page holds the line, but the same value arrives from the
   * assistant, an imported file and a restored backup. A remote PIN too short
   * to hold keeps the one it had; the upload page's PIN has no minimum.
   */
  {
    const remote = at(out, ['network', 'remote'])
    if (remote && typeof remote === 'object') {
      const pin = digitsOf((remote as Record<string, unknown>).pin)
      ;(remote as Record<string, unknown>).pin = pin.length >= 4 ? pin : pin.length === 0 ? '' : (previous?.network.remote.pin ?? '')
    }
    const media = at(out, ['network', 'remoteMedia'])
    if (media && typeof media === 'object') {
      ;(media as Record<string, unknown>).pin = digitsOf((media as Record<string, unknown>).pin)
    }
  }

  for (const { path, lo, hi } of RANGES) {
    const current = at(out, path)
    if (current === undefined) continue
    const fallback = clampNum(at(base, path), lo, hi, lo)
    setAt(out, path, clampNum(current, lo, hi, fallback))
  }

  for (const { path, values } of ENUMS) {
    const current = at(out, path)
    if (current === undefined) continue
    if (typeof current !== 'string' || !values.includes(current)) {
      setAt(out, path, at(base, path))
    }
  }

  // Cameras and switching rules are lists the checks above do not look inside.
  out.stream = coerceStreamSettings(out.stream)
  // So are the video and audio inputs.
  out.inputs = coerceInputs(out.inputs)

  // Song groups are a list too: a colour that is not one, or a key switched on with nothing to press.
  const songs = out.songs
  if (typeof songs === 'object' && songs !== null) {
    ;(songs as Record<string, unknown>).groups = coerceSongGroups((songs as Record<string, unknown>).groups)
  }

  return out as unknown as Settings
}

/**
 * A patch that changes nothing, such as a field committed as it was or a
 * phone sending what is already set, is neither written nor announced: every
 * window, phone and service would otherwise redo its work for it. `always`
 * announces it anyway, for a secret changed behind a `hasKey` that reads the same.
 */
async function applyPatch(patch: unknown, always = false): Promise<Settings> {
  const next = sanitize(deepMerge(current, patch), current)
  next.version = SETTINGS_VERSION
  const synced = syncHasKey(next)
  if (!always && sameValue(synced, current)) return current
  current = synced
  scheduleSave()
  notify()
  return current
}

/**
 * The account block names this machine, not the file.
 *
 * An imported settings file used to be able to carry a device id and take it
 * over, which is how one computer could occupy another's seat against the
 * device cap. Its name and its check-in choice are this machine's too: a file
 * from another computer must not rename this one, or turn a check-in its
 * operator switched off back on. The file's id is only used when there is
 * nothing to keep, as on a first run.
 */
function keepMachine(next: Settings): Settings {
  const own = current.account
  return { ...next, account: { ...own, deviceId: own.deviceId || next.account.deviceId } }
}

async function replaceAll(next: unknown): Promise<Settings> {
  const merged = sanitize(deepMerge(defaultSettings(), next))
  merged.version = SETTINGS_VERSION
  current = syncHasKey(keepMachine(merged))
  scheduleSave()
  notify()
  return current
}

/* ------------------------------------------------------------- bootstrap */

/**
 * Load settings + secrets from disk. Called once from `src/main/index.ts`
 * before any service registers, because `ctx.settings()` must already work.
 */
export async function initSettings(appPaths: AppPaths): Promise<SettingsStore> {
  paths = appPaths
  secretsPath = join(appPaths.root, 'secrets.json')
  secrets = await loadSecrets(secretsPath)

  let stored: Record<string, unknown> | null = null
  let storedText: string | null = null
  try {
    storedText = await readFile(appPaths.settingsFile, 'utf8')
    const parsed: unknown = JSON.parse(storedText)
    if (isRecord(parsed)) stored = parsed
    else log.warn('settings: settings.json is not an object, using defaults')
  } catch (err) {
    if (isMissing(err)) log.info('settings: no settings.json yet, writing defaults')
    else log.error('settings: settings.json is unreadable, falling back to defaults', err)
  }

  if (stored) {
    // Rescue plaintext keys from pre-1.0 files before the migration deletes them.
    const legacy = harvestLegacyKeys(stored)
    if (legacy.length > 0) {
      const encrypted = alignEncryptionMode()
      for (const [provider, key] of legacy) secrets.providers[provider] = encode(key, encrypted)
      await persistSecrets().catch((err) => log.error('settings: legacy key rescue failed', err))
      log.info(`settings: moved ${legacy.length} legacy API key(s) into secure storage`)
    }
    // Sanitize what came off disk, not just what arrives through a patch.
    // A file written by an older build, edited by hand, or restored from a
    // backup can hold values this build no longer accepts — a transcription
    // mode that has been removed, say — and those would otherwise start the
    // app in a state no control can produce.
    const loaded = sanitize(deepMerge(defaultSettings(), migrateSettings(stored)))
    current = syncHasKey(loaded)
  } else {
    current = syncHasKey(defaultSettings())
  }

  // The E2E harness drives the app itself, so the first-run overlays would
  // only ever sit in front of what a spec is trying to click. Specs that want
  // them set the flag to 0 and get a genuine first run.
  if (process.env.AUTOSERMON_SKIP_ONBOARDING === '1') {
    current = { ...current, ui: { ...current.ui, onboardingDone: true, tourDone: true } }
  }

  /*
   * Write immediately so a first run leaves a complete file behind, as does a
   * launch that migrated, tidied or rescued what it read. A file that reads
   * back exactly as it would be written is left alone: rewriting it on every
   * launch cost the start a disk write for nothing.
   */
  if (storedText === null || storedText !== jsonText(current)) await saveNow()

  store = {
    get: () => current,
    patch: applyPatch,
    replace: replaceAll,
    reset: async () => {
      current = syncHasKey(keepMachine(defaultSettings()))
      scheduleSave()
      notify()
      log.info('settings: reset to defaults')
      return current
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    secrets: secretsApi,
    flush
  }
  return store
}

/* ---------------------------------------------------------- import/export */

function looksLikeSettings(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    isRecord(value.ui) &&
    isRecord(value.display) &&
    isRecord(value.bible) &&
    isRecord(value.transcription)
  )
}

function exportPayload(): Record<string, unknown> {
  // Deliberately excludes secrets.json — an exported file is safe to email.
  return {
    app: 'AutoSermon',
    kind: 'settings',
    format: SETTINGS_VERSION,
    exportedAt: Date.now(),
    settings: current
  }
}

async function exportSettings(ctx: ServiceContext): Promise<SaveDialogResult> {
  const stamp = new Date().toISOString().slice(0, 10)
  const options = {
    title: tr('Export settings'),
    defaultPath: `autosermon-settings-${stamp}.json`,
    filters: [{ name: tr('AutoSermon settings'), extensions: ['json'] }]
  }
  // Under the E2E harness nobody can answer an OS dialog, so it would block
  // the main process until the test timed out. Write somewhere deterministic
  // instead, matching what library.ts does for its own exports.
  let target: string
  if (process.env.AUTOSERMON_E2E === '1') {
    const dir = join(tmpdir(), 'autosermon-e2e-out')
    await mkdir(dir, { recursive: true })
    target = join(dir, `autosermon-settings-${stamp}.json`)
  } else {
    const win = ctx.mainWindow()
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { canceled: true, path: null }
    target = result.filePath
  }

  try {
    await writeJsonAtomic(target, exportPayload())
    ctx.toast('success', tr('Settings exported.'))
    return { canceled: false, path: target }
  } catch (err) {
    log.error('settings: export failed', err)
    ctx.toast('error', tr('Could not write the settings file.'))
    return { canceled: true, path: null }
  }
}

async function importSettings(
  ctx: ServiceContext,
  fromPath?: string
): Promise<{ ok: boolean; error?: string }> {
  let file = fromPath?.trim()

  if (!file) {
    const options = {
      title: tr('Import settings'),
      properties: ['openFile' as const],
      filters: [{ name: tr('AutoSermon settings'), extensions: ['json'] }]
    }
    const win = ctx.mainWindow()
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    file = result.filePaths[0]
    if (result.canceled || !file) return { ok: false, error: 'Cancelled' }
  }

  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    const candidate = isRecord(parsed) && looksLikeSettings(parsed.settings) ? parsed.settings : parsed
    if (!looksLikeSettings(candidate)) {
      const error = tr('That is not an AutoSermon settings file.')
      ctx.toast('error', error)
      return { ok: false, error }
    }
    await replaceAll(migrateSettings({ ...candidate }))
    await flush()
    ctx.toast('success', tr('Settings imported.'))
    log.info(`settings: imported from ${file}`)
    return { ok: true }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    log.error('settings: import failed', err)
    ctx.toast('error', tr('Could not read that settings file.'))
    return { ok: false, error }
  }
}

/* --------------------------------------------------------------- module */

const mod: ServiceModule = {
  name: 'settings',

  register(ctx) {
    if (!store) {
      throw new Error('settings: initSettings() must run before the service registers')
    }
    const active = store
    ctxRef = ctx
    ctx.services.secrets = secretsApi

    ctx.handle('settings:get', async () => current)

    ctx.handle('settings:patch', async (patch) => applyPatch(patch))

    ctx.handle('settings:reset', async () => {
      const next = await active.reset()
      ctx.toast('success', tr('Settings restored to defaults.'))
      return next
    })

    ctx.handle('settings:setSecret', async (provider, key) => {
      if (!isProvider(provider)) throw new Error(`Unknown AI provider "${String(provider)}"`)
      await secretsApi.set(provider, key)
    })

    ctx.handle('settings:clearSecret', async (provider) => {
      if (!isProvider(provider)) throw new Error(`Unknown AI provider "${String(provider)}"`)
      await secretsApi.clear(provider)
    })

    ctx.handle('settings:export', async () => exportSettings(ctx))

    ctx.handle('settings:import', async (path?: string) => importSettings(ctx, path))
  },

  async dispose() {
    await flush()
  }
}

export default mod
