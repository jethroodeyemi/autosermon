/**
 * Every assistant action that needs the real app, run once each: the system.
 *
 * Transcription (with the detections and requests it raises), recording,
 * data in and out, settings, the local server and sync, MIDI and shortcuts,
 * the account, and the app itself — down to quitting it, which ends the
 * spec. As in 108, each is a request typed into the drawer and answered by a
 * scripted model calling `act`, and each is checked by reading the app back,
 * never by the action's own word.
 *
 * Stand-ins: the model (fake-model.ts, also answering the app's own AI
 * features), another AutoSermon's transcript (startFakeAsr), the account and
 * its billing (cloud-gateway.ts), Chromium's fake microphone and camera, a
 * scratch ProPresenter workspace written from scratch (the church's own is
 * never touched), the speech engine and Small model borrowed from the dev
 * profile (helpers.devModels), and the operating system — links, folders and
 * file pickers — captured where the app hands them over. The update feed is
 * the one thing a test build cannot reach: it has no updater, and the actions
 * are checked for the answer it gives (a real update needs two packaged
 * builds; see the update-restart notes). Base is downloaded from Hugging Face
 * for real.
 */
import { expect, test } from '@playwright/test'
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, normalize } from 'node:path'
import { NO_AI_KEYS, devModels, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { act, startFakeModel, type ChatRequest, type FakeModel, type ScriptedReply } from './fake-model'
import { signedInProfile, startCloudGateway, type CloudGateway } from './cloud-gateway'
import { drive, resultFor, type Drive } from './assistant-drive'
import { writeBulkLibrary, writeWorkspace } from './propresenter-fixture'
import type { AccountState } from '../../src/shared/entitlements'
import type { SwitcherView } from '../../src/shared/switcher'
import type { Detection, Folder, HeardRequest, ProgramState, RecorderStatus, Schedule, ServiceItem, Settings, StreamState, TranscriptionStatus, UpdateStatus } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: Harness
let model: FakeModel
let gw: CloudGateway
let asr: FakeAsr
let d: Drive
let files = ''
let profile = ''

const ROOT = join(__dirname, '..', '..')
const UNIT_FIXTURES = join(ROOT, 'tests', 'unit', 'fixtures')

/* ------------------------------------------------- the app's own AI asks */

const systemOf = (req: ChatRequest): string => String(req.messages.find((m) => m.role === 'system')?.content ?? '')

/**
 * The app's own AI features ask the model the assistant uses; they are
 * answered here so the assistant's script is left alone. A recap's polish
 * gets bullets; anything else of the app's gets an empty answer, which each
 * feature treats as having nothing to add.
 */
const answerFeatures = (req: ChatRequest): ScriptedReply | null => {
  const system = systemOf(req)
  if (system.startsWith('You are the AutoSermon Assistant')) return null
  if (system.startsWith('You rewrite sermon notes')) return { content: 'God so loved the world\nHe gave his only Son' }
  return { content: '{}' }
}

/* --------------------------------------------------------------- reading */

const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const parts = async <T>(key: string): Promise<T[]> => ((await invoke<Record<string, unknown>>(h.page, 'library:parts', [key], null))[key] as T[]) ?? []
const items = (): Promise<ServiceItem[]> => parts<ServiceItem>('items')
const named = async (name: string): Promise<ServiceItem> => {
  const found = (await items()).find((i) => i.name === name)
  if (!found) throw new Error(`no item ${name}`)
  return found
}
const sessions = (): Promise<Array<{ id: string; title: string; lines: number }>> => invoke(h.page, 'transcribe:sessions')
const localModels = (): Promise<Array<{ id: string; installed: boolean; active: boolean }>> => invoke(h.page, 'transcribe:localModels')
const recorder = (): Promise<RecorderStatus> => invoke<RecorderStatus>(h.page, 'recorder:status')
const sameFile = (a: string, b: string): boolean => normalize(a).toLowerCase() === normalize(b).toLowerCase()

/** Where the engine and the Small model come from instead of a download: the dev profile's. */
const borrowed = (): { engine: string; small: string } | null => {
  const root = devModels()
  const engine = ['whisper-cli.exe', 'whisper-cli'].map((n) => join(root, 'bin', n)).find((p) => existsSync(p))
  const small = join(root, 'ggml-small.bin')
  return engine && existsSync(small) ? { engine, small } : null
}

test.beforeAll(async () => {
  model = await startFakeModel()
  model.answer = answerFeatures
  gw = await startCloudGateway('pro')
  asr = await startFakeAsr()
  files = mkdtempSync(join(tmpdir(), 'exercise-109-'))
  profile = signedInProfile(gw)
  // The Small model in place before the app starts, as a church that has it does (linked, not copied).
  const stand = borrowed()
  if (stand) {
    mkdirSync(join(profile, 'models'), { recursive: true })
    try {
      linkSync(stand.small, join(profile, 'models', 'ggml-small.bin'))
    } catch {
      cpSync(stand.small, join(profile, 'models', 'ggml-small.bin'))
    }
  }
  h = await launch({
    userData: profile,
    fakeAudio: true,
    env: {
      ...NO_AI_KEYS,
      OPENAI_API_KEY: 'exercise-not-a-real-key',
      AUTOSERMON_GATEWAY: gw.url,
      AUTOSERMON_NO_POWERPOINT: '1',
      AUTOSERMON_NO_OCR: '1',
      // The pretend ATEM Mini Extreme (atem-fake.ts): Blackmagic offers no emulator.
      AUTOSERMON_FAKE_ATEM: '1'
    }
  })
  await invoke<Settings>(h.page, 'settings:patch', {
    ai: { defaultProvider: 'openai', assistantEnabled: true, providers: { openai: { baseUrl: `${model.url}/v1`, defaultModel: 'fake-assistant' } } },
    bible: { aiNotes: { enabled: false } },
    voice: { requests: { mode: 'suggest' } }
  })
  d = await drive(h, model)
})

test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'recorder:stop').catch(() => undefined)
  await invoke(h?.page, 'server:stop').catch(() => undefined)
  await h?.close()
  await model?.close()
  await gw?.close()
  await asr?.close()
  rmSync(files, { recursive: true, force: true })
})

test.beforeEach(async () => {
  await d.newConversation()
})

/* -------------------------------------------------------- transcription */

test.describe('transcription, and what it raises', () => {
  test('set_transcription_mode, test_remote_transcription, set_transcription_language', async () => {
    await d.exercise('set_transcription_mode', { mode: 'remote', remoteUrl: asr.url })
    expect((await settings()).transcription).toMatchObject({ mode: 'remote', remoteUrl: asr.url })

    const ran = await d.exercise('test_remote_transcription', { url: asr.url })
    const direct = await invoke<{ ok: boolean }>(h.page, 'transcribe:testRemote', asr.url)
    expect(direct.ok).toBe(true)
    expect(ran.result.done).toMatch(/Reached/)

    await d.exercise('set_transcription_language', { language: 'es' })
    expect((await settings()).transcription.language).toBe('es')
    await invoke(h.page, 'settings:patch', { transcription: { language: 'en' } })
  })

  test('start_transcription; a request from the room: accept_request, undo_request; a detection: star_detection, show_detection', async () => {
    await d.exercise('start_transcription', { mode: 'remote' })
    await asr.connected()
    expect((await invoke<TranscriptionStatus>(h.page, 'transcribe:status')).state).toBe('listening')

    asr.say('Media, can you please give us John chapter 3 verse 16.', true)
    await expect.poll(async () => (await storeState<HeardRequest[]>(h.page, 'requests')).find((r) => r.decision === 'offered')?.id, { timeout: 15_000 }).toBeTruthy()
    const offered = (await storeState<HeardRequest[]>(h.page, 'requests')).find((r) => r.decision === 'offered') as HeardRequest
    expect((await program()).content).toBeNull()

    await d.exercise('accept_request', { requestId: offered.id }, { explicit: true })
    await expect.poll(async () => ((await program()).content as { ref?: string } | null)?.ref).toBe('John 3:16')

    await d.exercise('undo_request', { requestId: offered.id }, { explicit: true })
    await expect.poll(async () => ((await program()).content as { ref?: string } | null)?.ref ?? null).not.toBe('John 3:16')

    await expect.poll(async () => (await storeState<Detection[]>(h.page, 'detections')).find((x) => x.ref.startsWith('John 3:16'))?.id, { timeout: 15_000 }).toBeTruthy()
    const detection = (await storeState<Detection[]>(h.page, 'detections')).find((x) => x.ref.startsWith('John 3:16')) as Detection
    await d.exercise('star_detection', { detectionId: detection.id })
    expect((await storeState<Detection[]>(h.page, 'detections')).find((x) => x.id === detection.id)?.starred).toBe(true)

    await invoke(h.page, 'program:clear')
    await d.exercise('show_detection', { detectionId: detection.id }, { explicit: true })
    expect((await program()).content).toMatchObject({ type: 'scripture', ref: detection.ref })
    await invoke(h.page, 'program:clear')
  })

  test('recap_slides makes an item of the transcript; new_transcript, stop_transcription, export_transcript, delete_transcript', async () => {
    const made = await d.exercise('recap_slides', { name: 'Ex recap' })
    const recap = (await items()).find((i) => i.id === made.result.itemId)
    expect(recap?.name).toBe('Ex recap')
    expect(JSON.stringify(recap?.slides)).toMatch(/John 3:16/)

    const kept = (await sessions()).length
    await d.exercise('new_transcript')
    await expect.poll(async () => (await sessions()).length).toBeGreaterThan(kept)

    await d.exercise('stop_transcription')
    await expect.poll(async () => (await invoke<TranscriptionStatus>(h.page, 'transcribe:status')).state).toBe('idle')

    const spoken = (await sessions()).find((s) => s.lines > 0) as { id: string }
    expect(spoken, 'the transcript that heard the request is not in history').toBeTruthy()
    const exported = await d.exercise('export_transcript', { sessionId: spoken.id, format: 'txt' })
    const path = String(exported.result.path)
    expect(existsSync(path)).toBe(true)
    expect(readFileSync(path, 'utf8')).toMatch(/John chapter 3 verse 16/)

    const deleted = await d.exercise('delete_transcript', { sessionId: spoken.id })
    expect(deleted.card).toMatch(/Delete the transcript/)
    expect((await sessions()).some((s) => s.id === spoken.id)).toBe(false)
  })

  test('set_auto_live, set_auto_live_kinds, set_microphone', async () => {
    await d.exercise('set_auto_live', { on: true }, { explicit: true })
    expect(await storeState<boolean>(h.page, 'autoLive')).toBe(true)
    await d.exercise('set_auto_live', { on: false }, { explicit: true })
    expect(await storeState<boolean>(h.page, 'autoLive')).toBe(false)

    await d.exercise('set_auto_live_kinds', { kinds: ['point', 'quote'] })
    expect((await settings()).bible.general.autoLiveKinds).toEqual(['point', 'quote'])

    const mics = await h.page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).filter((x) => x.kind === 'audioinput').map((x) => ({ id: x.deviceId, label: x.label })))
    const fake = mics.find((m) => /Fake Audio Input 1/.test(m.label)) ?? mics[0]
    await d.exercise('set_microphone', { deviceId: fake.id })
    expect((await settings()).transcription.microphoneId).toBe(fake.id)
  })

  test('set_speech_model, choose_speech_engine, install_speech_engine, benchmark_speech_model, setup_speech_model, clear_speech_engine', async () => {
    const stand = borrowed()
    test.skip(!stand, 'there is no whisper engine and Small model in the dev profile (helpers.devModels) to stand in for downloads')
    await d.exercise('set_speech_model', { model: 'whisper-small' })
    expect((await settings()).transcription.localModel).toBe('whisper-small')

    // The operator picks the engine in the file picker; the picker answers with the borrowed one.
    await d.answerOpenDialog(stand!.engine)
    await d.exercise('choose_speech_engine')
    expect(sameFile((await settings()).transcription.localBinary, stand!.engine)).toBe(true)

    // With an engine in place there is nothing to download: install finds it and says so.
    await d.exercise('install_speech_engine')
    const engine = await invoke<{ path: string | null }>(h.page, 'transcribe:localEngine')
    expect(sameFile(engine.path ?? '', stand!.engine)).toBe(true)

    await d.exercise('benchmark_speech_model', { model: 'whisper-small' }, { timeout: 180_000 })
    const speed = (await settings()).transcription.modelSpeed['whisper-small']
    expect(speed?.ms).toBeGreaterThan(0)

    await d.exercise('setup_speech_model')
    await expect.poll(async () => (await invoke<TranscriptionStatus>(h.page, 'transcribe:status')).setup ?? null, { timeout: 30_000 }).toBeNull()
    const record = JSON.parse(readFileSync(join(h.userData, 'models', 'auto-install.json'), 'utf8')) as { state: string; model: string }
    expect(record).toMatchObject({ state: 'done', model: 'whisper-small' })

    await d.exercise('clear_speech_engine')
    expect((await settings()).transcription.localBinary).toBe('')
  })

  test('install_speech_model downloads Base; remove_speech_model deletes it', async () => {
    const online = await fetch('https://huggingface.co', { method: 'HEAD', signal: AbortSignal.timeout(8000) })
      .then((r) => r.status < 500)
      .catch(() => false)
    test.skip(!online, 'Hugging Face cannot be reached from this machine, so the Base model cannot be downloaded')
    await d.exercise('install_speech_model', { model: 'whisper-base' }, { timeout: 300_000 })
    expect((await localModels()).find((m) => m.id === 'whisper-base')?.installed).toBe(true)
    expect(statSync(join(h.userData, 'models', 'ggml-base.bin')).size).toBeGreaterThan(100_000_000)

    /*
     * Where the NVIDIA pair cannot run (a CPU it does not support, a language
     * other than English), Local runs the Whisper model installed instead, and
     * that model is not deleted from under it.
     */
    if ((await localModels()).find((m) => m.id === 'whisper-base')?.active) {
      const refused = await d.exercise('remove_speech_model', { model: 'whisper-base' }, { refuses: true })
      expect(refused.result).toMatchObject({ ok: false, error: expect.stringMatching(/Base is in use\. Choose another model first\./) })
      expect(existsSync(join(h.userData, 'models', 'ggml-base.bin'))).toBe(true)
      return
    }
    const removed = await d.exercise('remove_speech_model', { model: 'whisper-base' })
    expect(removed.card).toMatch(/Delete the speech model whisper-base/)
    expect((await localModels()).find((m) => m.id === 'whisper-base')?.installed).toBe(false)
    expect(existsSync(join(h.userData, 'models', 'ggml-base.bin'))).toBe(false)
  })
})

/* ------------------------------------------------------------ recording */

test.describe('recording', () => {
  test('start_recording, pause_recording, stop_recording, open_recordings_folder', async () => {
    await d.exercise('start_recording', {}, { timeout: 60_000 })
    expect((await recorder()).video.state).toBe('recording')

    await d.exercise('pause_recording')
    expect((await recorder()).video.state).toBe('paused')
    await d.exercise('pause_recording')
    expect((await recorder()).video.state).toBe('recording')
    await expect.poll(async () => (await recorder()).video.elapsed, { timeout: 15_000 }).toBeGreaterThan(1)

    const file = (await recorder()).video.file
    await d.exercise('stop_recording', {}, { timeout: 60_000 })
    await expect.poll(async () => (await recorder()).video.state).toBe('idle')
    expect(file && existsSync(file) && statSync(file).size > 0, 'no recording was saved').toBe(true)

    await d.exercise('open_recordings_folder')
    const info = await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')
    const opened = (await d.opened()).filter((o) => o.kind === 'path').at(-1)
    expect(sameFile(opened?.target ?? '', (await settings()).recorder.outputFolder || info.paths.recordings)).toBe(true)
  })
})

/* ------------------------------------------------------- data in and out */

test.describe('data in and out', () => {
  test('backup, restore_backup', async () => {
    const backup = await d.exercise('backup')
    const file = String(backup.result.path)
    expect(statSync(file).size).toBeGreaterThan(1000)

    await invoke(h.page, 'library:saveItem', { id: `ex-after-${Date.now()}`, kind: 'presentation', name: 'Ex after the backup', color: '#8b9cf5', slides: [], tags: [], arrangement: null, folderId: null, createdAt: Date.now(), updatedAt: Date.now() })
    expect((await items()).some((i) => i.name === 'Ex after the backup')).toBe(true)

    const [attachment] = await d.attach([file])
    const restored = await d.exercise('restore_backup', { attachmentId: attachment }, { timeout: 120_000 })
    expect(restored.card).toMatch(/Restore the backup/)
    await expect.poll(async () => (await items()).some((i) => i.name === 'Ex after the backup'), { timeout: 30_000 }).toBe(false)
    expect((await items()).some((i) => i.name === 'Amazing Grace')).toBe(true)
  })

  test('export, export_slide_images, show_in_folder', async () => {
    const grace = await named('Amazing Grace')
    const exported = await d.exercise('export', { kind: 'item', ids: [grace.id] })
    const file = String(exported.result.path)
    expect(statSync(file).size).toBeGreaterThan(100)

    const pictures = await d.exercise('export_slide_images', { itemId: grace.id }, { timeout: 120_000 })
    const folder = String(pictures.result.path)
    const pngs = (existsSync(folder) && statSync(folder).isDirectory() ? readdirSync(folder) : []).filter((f) => f.endsWith('.png'))
    expect(pngs.length).toBe(grace.slides.length)

    // In the same conversation, which keeps the files it saved.
    await d.exercise('show_in_folder', { path: file })
    const shown = (await d.opened()).filter((o) => o.kind === 'folder').at(-1)
    expect(sameFile(shown?.target ?? '', file)).toBe(true)
  })

  test('import_text, import_files, import_service_documents', async () => {
    await d.exercise('import_text', { text: 'Harvest supper\n\nSaturday at six', name: 'Ex pasted', folderId: null }, { said: 'Make slides of these words as a new item, in no folder.' })
    expect((await named('Ex pasted')).slides).toHaveLength(2)

    const presentations = (await parts<Folder>('folders')).find((f) => f.name === 'Presentations') as Folder
    const notice = join(files, 'Ex notice.txt')
    writeFileSync(notice, 'Ex notice\n\nBring a friend next week')
    const [noticeId] = await d.attach([notice])
    await d.exercise('import_files', { attachmentIds: [noticeId], folderId: presentations.id }, { said: 'Import this as a new item in Presentations.' })
    const imported = (await items()).find((i) => i.name.startsWith('Ex notice'))
    expect(imported?.folderId).toBe(presentations.id)

    const before = { schedules: (await parts<Schedule>('schedules')).length, items: (await items()).length }
    const documents = ['order-of-service.pdf', 'praise-worship.docx', 'songs-first-service.pdf'].map((n) => join(UNIT_FIXTURES, n))
    const ids = await d.attach(documents)
    await d.exercise('import_service_documents', { attachmentIds: ids }, { timeout: 120_000 })
    expect((await parts<Schedule>('schedules')).length).toBeGreaterThan(before.schedules)
    expect((await items()).length).toBeGreaterThan(before.items)
  })

  test('scan_propresenter, import_propresenter, cancel_propresenter_import', async () => {
    const ws = writeWorkspace(files)
    const scanned = await d.exercise('scan_propresenter', { path: ws })
    const direct = await invoke<{ libraries: Array<{ name: string }> }>(h.page, 'propresenter:scan', ws)
    expect((scanned.result.libraries as Array<{ name: string }>).map((l) => l.name).sort()).toEqual(direct.libraries.map((l) => l.name).sort())

    await d.exercise('import_propresenter', { path: ws, libraries: ['Songs'], playlists: false }, { said: 'Import the Songs library from ProPresenter, without its playlists.', timeout: 120_000 })
    const songs = (await parts<Folder>('folders')).find((f) => f.name === 'Songs') as Folder
    expect((await items()).find((i) => i.name === 'Hark Test')?.folderId).toBe(songs.id)

    // A big library, still being read when the operator says stop.
    writeBulkLibrary(ws, 400)
    const syncing = invoke<{ cancelled: boolean }>(h.page, 'propresenter:sync', ws, { libraries: ['Bulk'], mediaFolders: [], playlists: false })
    await d.exercise('cancel_propresenter_import')
    expect((await syncing).cancelled).toBe(true)
  })
})

/* ------------------------------------------------------------- settings */

test.describe('settings', () => {
  test('set_setting, test_ai_provider, remove_ai_key', async () => {
    await d.exercise('set_setting', { path: 'recovery.retentionDays', value: 14 })
    expect((await settings()).recovery.retentionDays).toBe(14)

    const tested = await d.exercise('test_ai_provider', { provider: 'openai' })
    const direct = await invoke<{ ok: boolean; models: number }>(h.page, 'ai:testProvider', 'openai')
    expect(direct.ok).toBe(true)
    expect(tested.result.done).toContain(`${direct.models} models`)

    await invoke(h.page, 'settings:setSecret', 'groq', 'gsk_exercise_not_a_real_key_0123456789')
    expect((await settings()).ai.providers.groq.hasKey).toBe(true)
    const removed = await d.exercise('remove_ai_key', { provider: 'groq' })
    expect(removed.card).toMatch(/Forget the stored groq key/)
    expect((await settings()).ai.providers.groq.hasKey).toBe(false)
  })

  test('export_settings, import_settings', async () => {
    const exported = await d.exercise('export_settings')
    const file = String(exported.result.path)
    expect(JSON.stringify(JSON.parse(readFileSync(file, 'utf8')))).toContain('"retentionDays":14')

    await invoke(h.page, 'settings:patch', { recovery: { retentionDays: 21 } })
    const [attachment] = await d.attach([file])
    const imported = await d.exercise('import_settings', { attachmentId: attachment })
    expect(imported.card).toMatch(/Replace the settings/)
    expect((await settings()).recovery.retentionDays).toBe(14)
  })
})

/* ------------------------------------------------- the server and sync */

test.describe('the local server and sync', () => {
  test('start_server, copy_link, set_sync, schedule_from_peer, stop_server', async () => {
    await d.exercise('start_server')
    const status = await invoke<{ running: boolean; url: string; displayUrl: string }>(h.page, 'server:status')
    expect(status.running).toBe(true)

    await d.exercise('copy_link', { which: 'display' })
    expect(await invoke<string>(h.page, 'system:clipboardRead')).toBe(status.displayUrl)

    // This computer, by the address its server answers on, as the other desk would list it.
    const self = new URL(status.url).hostname
    await d.exercise('set_sync', { mode: 'peer', peers: [self] })
    expect((await settings()).network).toMatchObject({ syncMode: 'peer', syncPeers: [self] })

    // This computer as the other one: its own server, which now lists it as a peer.
    const before = (await parts<Schedule>('schedules')).map((s) => s.id)
    const loaded = await storeState<Schedule | null>(h.page, 'schedule')
    const copied = await d.exercise('schedule_from_peer', { url: status.url, name: 'Ex desk', load: false })
    const made = (await parts<Schedule>('schedules')).find((s) => s.id === copied.result.scheduleId)
    expect(before).not.toContain(made?.id)
    expect(made?.sessions.map((s) => s.name)).toEqual(loaded?.sessions.map((s) => s.name))

    await d.exercise('stop_server')
    expect((await invoke<{ running: boolean }>(h.page, 'server:status')).running).toBe(false)
  })
})

/* -------------------------------------------------- MIDI and shortcuts */

test.describe('MIDI and keyboard shortcuts', () => {
  test('add_midi_binding, remove_midi_binding, set_hotkey', async () => {
    const made = await d.exercise('add_midi_binding', { kind: 'note', number: 60, channel: 1, action: 'nextSlide' })
    expect((await settings()).midi.bindings.find((b) => b.id === made.result.bindingId)).toMatchObject({ kind: 'note', number: 60, channel: 1, action: 'nextSlide' })

    const removed = await d.exercise('remove_midi_binding', { bindingId: made.result.bindingId })
    expect(removed.card).toMatch(/Remove the MIDI binding: note 60 → nextSlide/)
    expect((await settings()).midi.bindings.some((b) => b.id === made.result.bindingId)).toBe(false)

    await d.exercise('set_hotkey', { action: 'toggleRecording', key: 'Shift+F9' })
    expect((await settings()).hotkeys.toggleRecording).toMatchObject({ key: 'Shift+F9', enabled: true })
  })
})

/* ----------------------------------------------------------- the account */

test.describe('the account', () => {
  test('refresh_account, rename_device, sign_in, open_workspace, open_billing, upgrade_plan, sign_out', async () => {
    const reports = gw.reports.length
    gw.snapshot.plan = 'standard'
    const ran = await d.exercise('refresh_account')
    expect(gw.reports.length).toBeGreaterThan(reports)
    expect((await invoke<AccountState>(h.page, 'account:state')).plan).toBe('standard')
    expect(ran.result.plan).toBe('standard')

    await d.exercise('rename_device', { name: 'Exercise desk' })
    expect((await settings()).account.deviceName).toBe('Exercise desk')

    await d.exercise('sign_in')
    expect(await storeState<string>(h.page, 'screen')).toBe('settings')
    expect(await storeState<string>(h.page, 'settingsPage')).toBe('account')

    await d.exercise('open_workspace', { page: 'billing' })
    expect((await d.opened()).map((o) => o.target)).toContain(`${gw.url}/workspace/billing`)

    await d.exercise('open_billing')
    expect(gw.billing.at(-1)).toEqual({ kind: 'portal' })
    expect((await d.opened()).map((o) => o.target)).toContain('https://billing.stripe.test/portal')

    await d.exercise('upgrade_plan', { plan: 'pro' })
    expect(gw.billing.at(-1)).toEqual({ kind: 'checkout', plan: 'pro' })
    expect((await d.opened()).map((o) => o.target)).toContain('https://checkout.stripe.test/plan/pro')

    const out = await d.exercise('sign_out')
    expect(out.card).toMatch(/Sign this computer out/)
    expect((await invoke<AccountState>(h.page, 'account:state')).signedIn).toBe(false)
  })
})

/* ----------------------------------------------------------- the Live page */

test.describe('the Live page', () => {
  const stream = (): Promise<StreamState> => invoke<StreamState>(h.page, 'stream:state')
  const panel = async (): Promise<SwitcherView> => (await stream()).switcher
  const keyOf = async (name: string): Promise<string> => {
    const found = (await panel()).sources.find((s) => s.long === name)
    if (!found) throw new Error(`no source ${name}`)
    return found.key
  }

  test('preview_source, take_preview, cut_to_source, and the panel of this computer’s switcher', async () => {
    const cam = await h.page.evaluate(async () => {
      await navigator.mediaDevices.getUserMedia({ video: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
      return (await navigator.mediaDevices.enumerateDevices()).find((x) => x.kind === 'videoinput')!.label
    })
    await invoke(h.page, 'settings:patch', { inputs: { video: [], audio: [] }, stream: { switcher: 'app', sender: 'app', inputsAdded: true, auto: { mode: 'off' } } })
    // Its cameras are the video inputs.
    await d.exercise('add_input', { kind: 'video', device: cam, name: 'Ex pulpit' })
    await d.exercise('add_input', { kind: 'video', device: cam, name: 'Ex wide' })
    await expect.poll(async () => (await panel()).sources.filter((s) => s.kind === 'input').map((s) => s.long)).toEqual(['Ex pulpit', 'Ex wide'])

    const wide = await keyOf('Ex wide')
    const pulpit = await keyOf('Ex pulpit')
    await d.exercise('preview_source', { source: 'Ex wide' })
    expect((await panel()).preview).toBe(wide)
    await d.exercise('take_preview', { how: 'cut' }, { explicit: true })
    expect((await panel()).program).toBe(wide)
    await d.exercise('cut_to_source', { source: 'Ex pulpit', transition: true }, { explicit: true })
    await expect.poll(async () => (await panel()).program).toBe(pulpit)

    // The lyrics over the cameras: a screen in downstream key 1.
    const outputs = await invoke<Array<{ id: string; name: string; role?: string }>>(h.page, 'program:outputs')
    const screen = outputs.find((o) => o.role !== 'stage')!
    await d.exercise('switcher_dsk', { source: screen.name, action: 'on' }, { explicit: true })
    expect((await panel()).dsks[0]).toMatchObject({ fill: `screen:${screen.id}`, onAir: true })
    await d.exercise('switcher_dsk', { action: 'off' }, { explicit: true })
    expect((await panel()).dsks[0].onAir).toBe(false)
    await d.exercise('picture_in_picture', { source: 'Ex wide', position: 'topRight', on: true }, { explicit: true })
    expect((await panel()).keys[0]).toMatchObject({ onAir: true, type: 'dve', fill: wide })
    await d.exercise('picture_in_picture', { on: false }, { explicit: true })
    await d.exercise('switcher_transition', { pattern: 'circle', seconds: 0.5 })
    expect((await panel()).transition).toMatchObject({ style: 'wipe', rateMs: 500, wipe: { pattern: 'circle' } })
    await d.exercise('switcher_transition', { style: 'mix' })
    await d.exercise('camera_control', { camera: 'Ex pulpit', control: 'gain', step: 4 }, { explicit: true })
    expect((await settings()).inputs.video[0].picture?.gain).toBeCloseTo(0.6)
    await d.exercise('camera_control', { camera: 'Ex pulpit', reset: true }, { explicit: true })
    await d.exercise('super_source', { layout: 'sideBySide', background: 'Color 1', box: 1, source: 'Ex pulpit' })
    expect((await panel()).super?.boxes[0]).toMatchObject({ on: true, source: pulpit })
    await d.exercise('live_audio', { channel: 'master', levelDb: -3 }, { explicit: true })
    expect((await panel()).audio?.masterDb).toBe(-3)
    await d.exercise('fade_to_black', { on: true, seconds: 0.2 }, { explicit: true })
    await expect.poll(async () => (await panel()).fade.black).toBe(true)
    await d.exercise('fade_to_black', { on: false }, { explicit: true })
    await expect.poll(async () => (await panel()).fade.black).toBe(false)
  })

  test('set_auto_switching, add_switch_rule, update_switch_rule, move_switch_rule, remove_switch_rule, take_suggestion', async () => {
    const pulpit = await keyOf('Ex pulpit')
    await invoke(h.page, 'settings:patch', { stream: { auto: { lead: pulpit, media: 'slides', minShotSeconds: 1, manualHoldSeconds: 0 } } })
    const rulesBefore = (await settings()).stream.auto.rules.length

    await d.exercise('add_switch_rule', { kind: 'event', event: 'scripture', to: 'media', holdSeconds: 8 })
    const rules = (await settings()).stream.auto.rules
    expect(rules).toHaveLength(rulesBefore + 1)
    expect(rules.at(-1)).toMatchObject({ kind: 'event', event: 'scripture', to: '@media', holdSeconds: 8, enabled: true })
    await d.exercise('update_switch_rule', { rule: String(rules.length), enabled: false, holdSeconds: 20 })
    expect((await settings()).stream.auto.rules.at(-1)).toMatchObject({ enabled: false, holdSeconds: 20 })
    await d.exercise('move_switch_rule', { rule: String(rules.length), to: 1 })
    expect((await settings()).stream.auto.rules[0]).toMatchObject({ kind: 'event', holdSeconds: 20 })
    await d.exercise('remove_switch_rule', { rule: '1' })
    expect((await settings()).stream.auto.rules).toHaveLength(rulesBefore)

    // The slides on air and the lead camera in the room: Assist offers the lead.
    await invoke(h.page, 'stream:program', 'slides')
    await d.exercise('set_auto_switching', { mode: 'assist' })
    expect((await settings()).stream.auto.mode).toBe('assist')
    await expect.poll(async () => (await stream()).auto.suggestion?.source, { timeout: 15_000 }).toBe(pulpit)
    await d.exercise('take_suggestion', {}, { explicit: true })
    // Taken with the transition, so it is on air once that has run.
    await expect.poll(async () => (await panel()).program).toBe(pulpit)
    await d.exercise('set_auto_switching', { mode: 'off' })
    expect((await settings()).stream.auto.mode).toBe('off')
  })

  test('connect_atem, its panel, start_stream and end_stream on the ATEM, forget_stream_key, disconnect_atem', async () => {
    await d.exercise('connect_atem', { address: '10.9.9.9' })
    await expect.poll(async () => (await panel()).status).toBe('connected')
    expect((await settings()).stream).toMatchObject({ switcher: 'atem', sender: 'atem', atem: { address: '10.9.9.9' } })
    expect((await panel()).model).toBe('ATEM Mini Extreme')

    await d.exercise('switcher_transition', { style: 'dip', seconds: 1, key: 1, keyOn: true })
    await expect.poll(async () => (await panel()).transition).toMatchObject({ style: 'dip', rateMs: 1000, next: { background: true, keys: [true, false, false, false] } })
    // The fader by hand: held half way, then taken to air, after which the bar goes home and Preview is on Program.
    const cut = await panel()
    await d.exercise('switcher_fader', { percent: 50 }, { explicit: true })
    await expect.poll(async () => (await panel()).transition.position).toBeCloseTo(0.5, 2)
    await d.exercise('switcher_fader', { percent: 100 }, { explicit: true })
    await expect.poll(async () => (await panel()).program, { timeout: 5000 }).toBe(cut.preview)
    await expect.poll(async () => (await panel()).transition.position).toBe(0)
    await d.exercise('switcher_fader', { percent: 140 }, { refuses: true, explicit: true })
    await d.exercise('switcher_key', { key: 2, on: true }, { explicit: true })
    await expect.poll(async () => (await panel()).keys[1]?.onAir).toBe(true)
    await d.exercise('switcher_dsk', { dsk: 1, action: 'on' }, { explicit: true })
    await expect.poll(async () => (await panel()).dsks[0]?.onAir).toBe(true)
    await d.exercise('switcher_dsk', { dsk: 2, action: 'tie' }, { explicit: true })
    await expect.poll(async () => (await panel()).dsks[1]?.tie).toBe(true)
    await d.exercise('fade_to_black', {}, { explicit: true })
    await expect.poll(async () => (await panel()).fade.black, { timeout: 5000 }).toBe(true)
    await d.exercise('fade_to_black', {}, { explicit: true })
    await expect.poll(async () => (await panel()).fade.black, { timeout: 5000 }).toBe(false)
    const macro = await d.exercise('switcher_macro', { macro: 'Wide shot' }, { explicit: true })
    expect(JSON.stringify(macro.result)).toContain('Wide shot')
    await invoke(h.page, 'settings:patch', { recorder: { where: 'atem' } })
    await d.exercise('start_recording')
    await expect.poll(async () => (await panel()).recording?.state).toBe('recording')
    await d.exercise('stop_recording')
    await expect.poll(async () => (await panel()).recording?.state).toBe('idle')
    await d.exercise('live_audio', { channel: 'Cam2', mix: 'on', levelDb: -6 }, { explicit: true })
    await expect.poll(async () => (await panel()).audio?.channels.find((c) => c.source === 'atem:2')).toMatchObject({ mix: 'on', gainDb: -6 })
    await d.exercise('atem_multiview_window', { window: 9, source: 'Cam8' })
    await expect.poll(async () => (await panel()).multiview?.windows.find((w) => w.index === 8)?.source).toBe('atem:8')
    await d.exercise('cut_to_source', { source: 'Cam4' }, { explicit: true })
    await expect.poll(async () => (await panel()).program).toBe('atem:4')

    // The key is typed by the operator, never through the assistant.
    await invoke(h.page, 'stream:setKey', 'exercise-stream-key')
    const started = await d.exercise('start_stream', {}, { explicit: true })
    expect(started.card).toMatch(/Start streaming to YouTube, sent by the ATEM/)
    await expect.poll(async () => (await stream()).status, { timeout: 5000 }).toBe('live')
    expect((await panel()).streaming).toMatchObject({ state: 'streaming', service: 'YouTube' })
    const ended = await d.exercise('end_stream', {}, { explicit: true })
    expect(ended.card).toMatch(/End the live stream/)
    await expect.poll(async () => (await stream()).status).toBe('idle')
    const forgot = await d.exercise('forget_stream_key', {})
    expect(forgot.card).toMatch(/Forget the stored stream key/)
    expect((await settings()).stream.hasKey).toBe(false)

    await d.exercise('disconnect_atem', {})
    expect((await panel()).status).toBe('off')
  })

  test('install_stream_encoder', async () => {
    test.setTimeout(240_000)
    const installed = await d.exercise('install_stream_encoder', {})
    expect(installed.card).toMatch(/Download the stream encoder/)
    await expect.poll(async () => (await stream()).ffmpeg.state, { timeout: 200_000 }).toBe('ready')
  })
})

/* ---------------------------------------------------------------- the app */

test.describe('the app', () => {
  test('window, open_url, open_app_folder, request_permission, copy_text', async () => {
    const maximised = (): Promise<boolean> => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isMaximized()))
    const was = await maximised()
    await d.exercise('window', { op: 'maximize' })
    await expect.poll(maximised).toBe(!was)
    await invoke(h.page, 'window:maximize')

    await d.exercise('open_url', { url: 'https://autosermon.app/docs' })
    expect((await d.opened()).map((o) => o.target)).toContain('https://autosermon.app/docs')

    await d.exercise('open_app_folder', { which: 'logs' })
    const info = await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')
    expect(sameFile((await d.opened()).filter((o) => o.kind === 'path').at(-1)?.target ?? '', info.paths.logs)).toBe(true)

    await d.exercise('request_permission', { what: 'microphone' })
    if (process.platform === 'win32') expect((await d.opened()).at(-1)?.target).toMatch(/privacy-microphone/)

    await d.exercise('copy_text', { text: 'Exercise copied this' })
    expect(await invoke<string>(h.page, 'system:clipboardRead')).toBe('Exercise copied this')
  })

  test('check_updates, download_update, install_update: a test build answers that it has no updater', async () => {
    const update = (): Promise<UpdateStatus> => storeState<UpdateStatus>(h.page, 'update')
    const unpackaged = !(await h.app.evaluate(({ app }) => app.isPackaged))
    test.skip(!unpackaged, 'a packaged build checks a real feed; this spec runs the unpackaged one')

    await h.page.evaluate(() => (window as unknown as { __STORE__: { setState: (s: unknown) => void } }).__STORE__.setState({ update: { state: 'idle' } }))
    await d.exercise('check_updates')
    await expect.poll(async () => (await update()).message).toBe('Updates are disabled in development builds.')

    await h.page.evaluate(() => (window as unknown as { __STORE__: { setState: (s: unknown) => void } }).__STORE__.setState({ update: { state: 'idle' } }))
    await d.exercise('download_update')
    await expect.poll(async () => (await update()).message).toBe('Updates are disabled in development builds.')

    await h.page.evaluate(() => (window as unknown as { __STORE__: { setState: (s: unknown) => void } }).__STORE__.setState({ update: { state: 'idle' } }))
    const install = await d.exercise('install_update')
    expect(install.card).toMatch(/Install the update now/)
    await expect.poll(async () => (await update()).message).toBe('Updates are disabled in development builds.')
  })

  test('reset_settings puts every setting back', async () => {
    await invoke(h.page, 'settings:patch', { recovery: { retentionDays: 3 } })
    const issued = model.issued.length
    model.script.push({ calls: [act('reset_settings')] }, { content: 'Done.' })
    await d.ask('Reset all the settings.')
    await d.drawer().getByRole('group', { name: 'Confirm' }).last().getByRole('button', { name: 'Confirm' }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'assistantBusy'), { timeout: 30_000 }).toBe(false)
    const defaults = await settings()
    expect(defaults.recovery.retentionDays).not.toBe(3)
    expect(defaults.ai.defaultProvider).toBe('')

    // The assistant's provider was reset with everything else: given back, the model is sent the result.
    await invoke<Settings>(h.page, 'settings:patch', {
      ai: { defaultProvider: 'openai', assistantEnabled: true, providers: { openai: { baseUrl: `${model.url}/v1`, defaultModel: 'fake-assistant' } } },
      ui: { onboardingDone: true, tourDone: true }
    })
    // Settings at their defaults are a first run: the setup opened, as it does for one. Closed here, as finished.
    await h.page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: Record<string, boolean>) => void } } }).__STORE__.getState().setOverlay({ onboardingOpen: false, tourOpen: false })
    )
    model.script.length = 0
    model.script.push({ content: 'It is done.' })
    await d.ask('Is that done?')
    const call = model.issued[issued]
    expect(call.args.action).toBe('reset_settings')
    expect(resultFor(model.requests, call.id)).toMatchObject({ ok: true })
  })

  test('restart_app asks first, then relaunches and quits', async () => {
    await h.app.evaluate(({ app }) => {
      const box = globalThis as unknown as { __LIFECYCLE__?: string[]; __QUIT__?: () => void }
      box.__LIFECYCLE__ = []
      box.__QUIT__ = app.quit.bind(app)
      app.relaunch = () => void box.__LIFECYCLE__!.push('relaunch')
      app.quit = () => void box.__LIFECYCLE__!.push('quit')
    })
    try {
      const restart = await d.exercise('restart_app')
      expect(restart.card).toMatch(/Restart AutoSermon now/)
      await expect.poll(() => h.app.evaluate(() => (globalThis as unknown as { __LIFECYCLE__?: string[] }).__LIFECYCLE__ ?? [])).toEqual(['relaunch', 'quit'])
    } finally {
      // Quitting is real again, for the next test and for closing the app.
      await h.app.evaluate(({ app }) => {
        app.quit = (globalThis as unknown as { __QUIT__: () => void }).__QUIT__
      })
    }
  })

  test('quit_app asks first, then the app quits', async () => {
    const exited = new Promise<number | null>((resolve) => h.app.process().once('exit', (code) => resolve(code)))
    model.script.push({ calls: [act('quit_app')] }, { content: 'Done.' })
    await d.ask('Quit AutoSermon.')
    const card = d.drawer().getByRole('group', { name: 'Confirm' }).last()
    await expect(card).toContainText('Quit AutoSermon now')
    await card.getByRole('button', { name: 'Confirm' }).click()
    // The process ends, as a quit from the menu ends it; a crash on the way out is kept for reading.
    const code = await exited
    if (code !== 0) {
      const kept = join(ROOT, 'test-results', `quit-${Date.now()}`)
      cpSync(join(h.userData, 'logs'), join(kept, 'logs'), { recursive: true })
      if (existsSync(join(h.userData, 'Crashpad'))) cpSync(join(h.userData, 'Crashpad'), join(kept, 'Crashpad'), { recursive: true })
    }
    expect(code).toBe(0)
  })
})
