/**
 * What the assistant asks the window to do.
 *
 * Most of the assistant's actions run in the main process through the same
 * handlers the screens use. These are the ones only this window can do: see
 * the microphones and cameras, record (the encoder lives here), move between
 * screens and open editors, act on what only the store holds (detected
 * verses, notes, Auto live), and keep the Schedule screen in step with a
 * schedule the main process saved. Each call answers with what happened, which
 * goes back to the model.
 */
import type { AssistantTarget, AssistantUiCall, Id, Schedule } from '@shared/types'
import { BUNDLED_FONTS } from '@shared/fonts'
import { RAIL_TABS, assistantWindowFacts, useStore, type RailTab, type Screen } from '@/store'
import { saveUnsavedWork } from '@/hooks/useUnsavedWork'
import { readInstalledFonts } from '@/lib/fonts'
import { deckEntry } from '@/lib/runningOrder'
import { pickMimeType, stopTakes } from '@/screens/recorder/useMediaCapture'

export interface UiOutcome {
  ok: boolean
  result?: Record<string, unknown>
  error?: string
}

const api = (): Window['autosermon'] => window.autosermon
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const done = (summary: string, extra: Record<string, unknown> = {}): UiOutcome => ({ ok: true, result: { summary, ...extra } })
const fail = (error: string): UiOutcome => ({ ok: false, error })
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const SCREEN_NAMES: Record<Screen, string> = { service: 'Presentation', verses: 'Bible', timer: 'Schedule', recorder: 'Recorder', stream: 'Stream', settings: 'Settings' }

/* ------------------------------------------------------------- devices */

interface DeviceLists {
  microphones: Array<{ id: string; label: string }>
  cameras: Array<{ id: string; label: string }>
}

const listDevices = async (): Promise<DeviceLists> => {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return { microphones: [], cameras: [] }
  const all = await navigator.mediaDevices.enumerateDevices()
  const map = (kind: MediaDeviceKind, noun: string): Array<{ id: string; label: string }> =>
    all
      .filter((d) => d.kind === kind)
      .map((d, i) => ({ id: d.deviceId || 'default', label: d.label || `${noun} ${i + 1}` }))
  return { microphones: map('audioinput', 'Microphone'), cameras: map('videoinput', 'Camera') }
}

type MidiAccess = { inputs: Map<string, { id: string; name?: string | null }>; outputs: Map<string, { id: string; name?: string | null }> }

const listMidi = async (): Promise<{ inputs: Array<{ id: string; label: string }>; outputs: Array<{ id: string; label: string }> } | null> => {
  const nav = navigator as unknown as { requestMIDIAccess?: () => Promise<MidiAccess> }
  if (typeof nav.requestMIDIAccess !== 'function') return null
  try {
    const access = await Promise.race([nav.requestMIDIAccess(), wait(1500).then(() => null)])
    if (!access) return null
    return {
      inputs: Array.from(access.inputs.values()).map((i) => ({ id: i.id, label: i.name ?? i.id })),
      outputs: Array.from(access.outputs.values()).map((o) => ({ id: o.id, label: o.name ?? o.id }))
    }
  } catch {
    return null
  }
}

/** A device by id, or by a label only one device has ("USB" for "USB Audio Device"). */
const pickDevice = (list: Array<{ id: string; label: string }>, ref: string, noun: string): { id: string; label: string } => {
  if (ref === 'default') return { id: 'default', label: `Default system ${noun}` }
  const byId = list.find((d) => d.id === ref)
  if (byId) return byId
  const key = ref.trim().toLowerCase()
  const named = list.filter((d) => d.label.toLowerCase().includes(key))
  if (named.length === 1) return named[0]
  const listed = list.map((d) => `${d.label} (${d.id})`).join('; ')
  throw new Error(named.length > 1 ? `More than one ${noun} matches "${ref}": ${listed}.` : `There is no ${noun} "${ref}". This computer has: ${listed || 'none'}.`)
}

const setDevice = async (
  section: 'transcription' | 'recorder',
  key: 'microphoneId' | 'cameraId' | 'videoAudioId' | 'audioId',
  device: { id: string; label: string },
  what: string
): Promise<UiOutcome> => {
  const st = useStore.getState()
  const settings = st.settings
  if (!settings) return fail('Settings are not loaded yet.')
  const before = (settings[section] as unknown as Record<string, unknown>)[key]
  await st.patchSettings({ [section]: { [key]: device.id } })
  return done(`${what} is now ${device.label}`, {
    deviceId: device.id,
    undo: { path: `${section}.${key}`, before: { [section]: { [key]: before } } }
  })
}

/* --------------------------------------------------------------- reads */

const readUi = (): Record<string, unknown> => {
  const st = useStore.getState()
  const item = st.items.find((i) => i.id === st.activeItemId)
  const playlist = st.playlists.find((p) => p.id === st.activePlaylistId)
  // Where the deck shows the open item: among the open playlist (its entry there), or on its own.
  const openEntry = deckEntry(playlist, item?.id ?? null, st.activeEntry, st.shownAlone)
  // The item the operator has scrolled the deck to, to read: highlighted in the library, though another is open.
  const readId = openEntry >= 0 && st.deckReading !== null ? playlist?.itemIds[st.deckReading] : undefined
  const read = readId ? st.items.find((i) => i.id === readId) : undefined
  return {
    screen: st.screen,
    ...(st.screen === 'settings' ? { settingsPage: st.settingsPage, settingsTab: st.settingsTab } : {}),
    activeItem: item ? { id: item.id, name: item.name, slides: item.slides.length } : null,
    selectedSlide: st.selectedSlideIndex,
    openPlaylist: playlist ? { id: playlist.id, name: playlist.name } : null,
    deck: openEntry >= 0 ? 'playlist' : 'item',
    ...(openEntry >= 0 ? { openEntry } : {}),
    ...(read ? { scrolledTo: { id: read.id, name: read.name, entry: st.deckReading } } : {}),
    libraryView: st.libraryView,
    bibleTab: st.verseTab,
    chapter: st.bibleRef,
    ...assistantWindowFacts(st),
    open: {
      ...(st.editorOpen ? { editor: st.editorThemeId ? { themeId: st.editorThemeId } : { itemId: st.editorItemId } } : {}),
      ...(st.overlayEditor ? { overlayEditor: st.overlayEditor } : {}),
      ...(st.reflow ? { reflowEditor: { itemId: st.reflow.itemId } } : {}),
      ...(st.stageEditor ? { stageEditor: st.stageEditor } : {}),
      ...(st.mediaModal ? { mediaWindow: st.mediaModal } : {})
    }
  }
}

const read = async (scope: string): Promise<UiOutcome> => {
  const st = useStore.getState()
  switch (scope) {
    case 'devices': {
      const [devices, midi] = await Promise.all([listDevices(), listMidi()])
      const s = st.settings
      return {
        ok: true,
        result: {
          ...devices,
          ...(midi ? { midi } : {}),
          chosen: s
            ? { transcriptionMicrophone: s.transcription.microphoneId, camera: s.recorder.cameraId, videoSound: s.recorder.videoAudioId, audioOnlyMicrophone: s.recorder.audioId, midiInput: s.midi.inputId }
            : null,
          ...(devices.microphones.every((m) => /^Microphone \d+$/.test(m.label)) && devices.microphones.length
            ? { note: 'Names are hidden until microphone permission is given (request_permission).' }
            : {})
        }
      }
    }
    case 'fonts':
      return { ok: true, result: { included: BUNDLED_FONTS, installed: await readInstalledFonts() } }
    case 'ui':
      return { ok: true, result: readUi() }
    case 'detections':
      return {
        ok: true,
        result: {
          detections: st.detections.slice(0, 20).map((d) => ({ id: d.id, ref: d.ref, version: d.verses[0]?.translation, kind: d.kind, confidence: d.confidence, starred: d.starred, wentLive: d.wentLive, ...(d.chapterOpening ? { heldBack: 'only the chapter was heard; its first verse, not sent by Auto live' } : d.outsidePassage ? { heldBack: 'quoted in passing, outside the passage being read; not sent by Auto live' } : d.overtaken ? { heldBack: 'the screens moved on while it waited for the words after it; not sent by Auto live' } : {}), heard: d.sourceText.slice(0, 160) }))
        }
      }
    case 'notes':
      return { ok: true, result: { notes: st.aiNotes.slice(0, 20).map((n) => ({ id: n.id, type: n.type, text: n.text, starred: n.starred })) } }
    case 'requests':
      return { ok: true, result: { requests: st.requests.slice(0, 20) } }
    case 'updates':
      return { ok: true, result: { update: st.update } }
    default:
      return fail(`The window cannot read "${scope}".`)
  }
}

/* ------------------------------------------------------------ recording */

const startRecording = async (what: 'video' | 'audio' | 'both'): Promise<UiOutcome> => {
  const st = useStore.getState()
  const kinds = what === 'both' ? (['video', 'audio'] as const) : ([what] as const)
  const running = kinds.filter((k) => st.recorder[k].state !== 'idle')
  if (running.length === kinds.length) return done(`Already recording ${what}`)
  await api()['recorder:start'](what, { ...(what !== 'audio' ? { video: pickMimeType('video') } : {}), ...(what !== 'video' ? { audio: pickMimeType('audio') } : {}) })
  /*
   * The capture follows the take: it opens the device and starts the
   * encoder, or closes the take again when the device cannot be opened. So
   * the take is watched for a moment after it starts, and an answer of
   * "recording" is only given for one that stayed up.
   */
  for (let i = 0; i < 15 && !kinds.every((k) => useStore.getState().recorder[k].state === 'recording'); i++) await wait(200)
  await wait(2000)
  const now = useStore.getState().recorder
  const stopped = kinds.filter((k) => now[k].state === 'idle')
  if (stopped.length) {
    return fail(`The ${stopped.map((k) => (k === 'video' ? 'camera' : 'microphone')).join(' and ')} could not be opened, so nothing is being recorded.`)
  }
  return done(`Started recording ${what === 'both' ? 'video and audio' : what === 'audio' ? 'audio only' : 'video'}`, { files: kinds.map((k) => now[k].file) })
}

const stopRecording = async (what?: string): Promise<UiOutcome> => {
  const st = useStore.getState()
  const kinds = (['video', 'audio'] as const).filter((k) => st.recorder[k].state !== 'idle' && (!what || what === 'both' || what === k))
  if (!kinds.length) return done('Nothing was recording')
  const files = kinds.map((k) => st.recorder[k].file).filter((f): f is string => Boolean(f))
  await stopTakes([...kinds])
  for (let i = 0; i < 40; i++) {
    if (kinds.every((k) => useStore.getState().recorder[k].state === 'idle')) break
    await wait(150)
  }
  return done(`Stopped recording and saved ${files.length ? files.map((f) => f.split(/[\\/]/).pop()).join(', ') : 'the file'}`, { files })
}

/* ------------------------------------------------------------- the rest */

/** Keeps the Schedule screen on the schedule the main process loaded (null: none loaded). */
const loadSchedule = async (id: Id | null): Promise<void> => {
  if (!id) {
    useStore.setState({ schedule: null })
    return
  }
  const parts = await api()['library:parts'](['schedules'], null)
  const schedules: Schedule[] = parts.schedules ?? []
  useStore.setState({ schedules, schedule: schedules.find((s) => s.id === id) ?? useStore.getState().schedule })
}

/**
 * Loads a schedule, as main has it now: the assistant may have
 * just changed it. Nothing is written to the library.
 */
const showSchedule = async (id: Id): Promise<void> => {
  const parts = await api()['library:parts'](['schedules'], null)
  const found = (parts.schedules ?? []).find((s) => s.id === id)
  if (!found) throw new Error('It was deleted.')
  await api()['timer:setSchedule'](found)
  useStore.setState({ schedule: found })
}

const openWindow = (which: string): UiOutcome => {
  const st = useStore.getState()
  switch (which) {
    case 'media':
      st.setOverlay({ mediaModal: 'media' })
      return done('Opened the media window')
    case 'translations':
      st.setOverlay({ translationsModal: true })
      return done('Opened the translations window')
    case 'import_text':
      st.setOverlay({ quickImportOpen: true })
      return done('Opened Import text')
    case 'ai_slides':
      st.setOverlay({ quickImportOpen: 'ai' })
      return done('Opened the AI slide builder')
    case 'transcript_history':
      st.setOverlay({ transcriptHistoryOpen: true })
      return done('Opened transcript history')
    case 'shortcuts':
      st.setOverlay({ shortcutsOpen: true })
      return done('Opened the shortcuts')
    case 'quick_timer':
      st.setOverlay({ quickTimerOpen: true })
      return done('Opened Quick timer')
    case 'recovered_changes':
      st.setOverlay({ draftRecoveryOpen: true })
      return done('Opened Recovered changes')
    case 'tour':
      st.setOverlay({ tourOpen: true })
      return done('Started the tour')
    case 'whats_new':
      st.setOverlay({ updateOpen: true })
      // With no release found, the window says so and offers a check.
      return done(st.update.version ? 'Opened What’s new' : 'Opened What’s new; no update is on offer')
    case 'search':
      st.setOverlay({ searchOpen: true })
      return done('Opened search')
    default:
      return fail(`There is no window "${which}".`)
  }
}

/** Carries out one call from the assistant; never throws. */
export async function runAssistantCall(call: AssistantUiCall): Promise<UiOutcome> {
  const a = call.args ?? {}
  const st = useStore.getState()
  try {
    if (call.name.startsWith('read:')) return await read(call.name.slice(5))
    switch (call.name) {
      /* navigation */
      case 'navigate': {
        const screen = str(a.screen) as Screen
        if (screen === 'settings' && typeof a.page === 'string') {
          st.setSettingsPage(a.page)
          return done('Opened Settings')
        }
        if (!SCREEN_NAMES[screen]) return fail(`There is no screen "${screen}".`)
        st.setScreen(screen)
        if (screen === 'service') st.showPlaylist()
        return done(`Opened ${SCREEN_NAMES[screen]}`)
      }
      case 'open_screen': {
        const screen = str(a.screen) as Screen
        if (!SCREEN_NAMES[screen]) return fail(`There is no screen "${screen}".`)
        st.setScreen(screen)
        if (screen === 'service') st.showPlaylist()
        return done(`Opened ${SCREEN_NAMES[screen]}`)
      }
      case 'open_settings':
        st.setSettingsPage(str(a.page) || 'account', typeof a.tab === 'string' ? a.tab : null)
        return done(`Opened Settings → ${str(a.page)}`)
      case 'sign_in':
        st.setSettingsPage('account')
        return done('Opened Settings → Account for signing in')
      case 'open_item': {
        const item = st.items.find((i) => i.id === a.itemId)
        if (!item) return fail('That presentation is not in the library.')
        const playlist = st.playlists.find((p) => p.id === st.activePlaylistId)
        const entry = typeof a.entry === 'number' ? a.entry : null
        if (entry !== null && playlist?.itemIds[entry] !== item.id) {
          return fail(`${item.name} is not at entry ${entry} of the open playlist.`)
        }
        st.revealItem(item.id, typeof a.slide === 'number' ? a.slide : 0, entry)
        if (a.alone === true) st.showOpenItem(true)
        return done(`Opened ${item.name}${a.alone === true ? ' on its own' : ''}`)
      }
      case 'select_slide': {
        const item = st.items.find((i) => i.id === st.activeItemId)
        const slide = Number(a.slide)
        if (!item) return fail('No presentation is open.')
        if (!Number.isInteger(slide) || slide < 0 || slide >= item.slides.length) return fail(`${item.name} has slides 0 to ${item.slides.length - 1}.`)
        st.selectSlide(slide)
        return done(`Selected slide ${slide + 1} of ${item.name}`)
      }
      case 'open_editor': {
        const id = str(a.itemId)
        if (!st.items.some((i) => i.id === id)) return fail('That presentation is not in the library.')
        // One editor on the words at a time, and what the one open holds is saved before another takes its place.
        if (!(await saveUnsavedWork('reflow-editor'))) return fail('The reflow editor could not save its changes.')
        if (!(await saveUnsavedWork('slide-editor'))) return fail('The slide editor could not save its changes.')
        if (useStore.getState().reflow) st.setOverlay({ reflow: null })
        st.setScreen('service')
        st.setActiveItem(id)
        st.openEditor(id, typeof a.slide === 'number' ? a.slide : 0)
        return done('Opened the slide editor')
      }
      case 'open_reflow_editor': {
        const id = str(a.itemId)
        const item = st.items.find((i) => i.id === id)
        if (!item) return fail('That presentation is not in the library.')
        const slide = typeof a.slide === 'number' ? a.slide : undefined
        const already = st.reflow?.itemId === id
        // Another item's words in place of the operator's: theirs are saved first.
        if (!already && !(await saveUnsavedWork('reflow-editor'))) return fail('The reflow editor could not save its changes.')
        if (!(await saveUnsavedWork('slide-editor'))) return fail('The slide editor could not save its changes.')
        if (useStore.getState().editorOpen) st.setOverlay({ editorOpen: false, editorThemeId: null })
        st.setScreen('service')
        // Open on this item already: its draft stays, and only a slide asked for moves it.
        if (already && slide === undefined) return done(`The reflow editor is already open on ${item.name}`)
        st.openReflowEditor(id, slide)
        return done(already ? `Moved to slide ${(slide ?? 0) + 1} in the reflow editor` : 'Opened the reflow editor')
      }
      case 'open_prop_editor':
      case 'open_message_theme_editor': {
        if (!(await saveUnsavedWork('overlay-editor'))) return fail('The editor could not save its changes.')
        if (call.name === 'open_prop_editor') st.openOverlayEditor('prop', str(a.propId))
        else st.openOverlayEditor('messageTheme', str(a.messageThemeId))
        return done(call.name === 'open_prop_editor' ? 'Opened the prop in the editor' : 'Opened the message theme in the editor')
      }
      case 'open_theme_editor':
        if (!(await saveUnsavedWork('slide-editor'))) return fail('The slide editor could not save its changes.')
        st.openThemeEditor(str(a.themeId))
        return done('Opened the theme editor')
      case 'open_template_editor':
        st.openTemplateEditor(str(a.templateId))
        return done('Opened the template in its editor')
      case 'open_stage_layout_editor':
        st.openStageEditor((a.layoutId as string | null) ?? null, (a.outputId as string | null) ?? null)
        return done('Opened the stage layout editor')
      case 'open_playlist':
        st.setScreen('service')
        st.showPlaylist(str(a.playlistId))
        return done('Opened the playlist')
      case 'open_folder':
        st.setScreen('service')
        st.setLeftTab('library')
        st.setLibraryView({ kind: 'folder', id: str(a.folderId) })
        return done('Opened the folder')
      case 'open_window':
        return openWindow(str(a.window))
      case 'close_windows': {
        // Each editor saves what it holds first. One that cannot stays open: closing it is the operator's to confirm.
        for (const key of st.unsavedWork) await saveUnsavedWork(key)
        const now = useStore.getState()
        const held = now.unsavedWork
        const kept = held.some(
          (k) =>
            (k === 'slide-editor' && now.editorOpen) ||
            (k === 'overlay-editor' && !!now.overlayEditor) ||
            (k === 'reflow-editor' && !!now.reflow) ||
            (k === 'stage-editor' && !!now.stageEditor)
        )
        st.closeOverlays('unsaved')
        if (!held.includes('overlay-editor')) st.closeOverlayEditor()
        if (!held.includes('stage-editor')) st.closeStageEditor()
        return done(kept ? 'Closed the open windows, except an editor whose changes could not be saved' : 'Closed the open windows')
      }
      case 'set_view':
        if (a.view === 'grid' || a.view === 'list') st.setView(a.view)
        if (typeof a.thumbnailWidth === 'number') st.setThumbWidth(a.thumbnailWidth)
        return done('Changed the slide view')
      case 'show_rail_tab': {
        const tab = str(a.tab)
        if (!(RAIL_TABS as readonly string[]).includes(tab)) return fail(`There is no tab "${tab}".`)
        // The column is on the Presentation and Bible screens.
        if (st.screen !== 'service' && st.screen !== 'verses') st.setScreen('service')
        st.setRailTab(tab as RailTab)
        return done(`Opened ${tab[0].toUpperCase()}${tab.slice(1)}`)
      }
      case 'set_bible_tab':
        st.setScreen('verses')
        st.setVerseTab(a.tab === 'chat' ? 'chat' : 'bible')
        return done(`Opened the Bible ${a.tab === 'chat' ? 'chat' : 'browser'}`)
      case 'open_chapter': {
        st.setScreen('verses')
        st.setVerseTab('bible')
        await st.loadChapter(str(a.ref))
        const now = useStore.getState()
        return now.bibleRef === str(a.ref) ? done(`Opened ${str(a.ref)}`, { verses: now.chapterVerses.length }) : fail(`"${str(a.ref)}" could not be opened.`)
      }
      case 'step_verse': {
        const before = st.program.content
        const wasUp = before?.type === 'scripture' ? before.ref : null
        await st.stepVerse(a.direction === 'previous' ? -1 : 1)
        const now = useStore.getState()
        // What is up, from the program itself: this window hears of the change a moment after it is made.
        const shown = (await api()['program:state']()).content
        const up = shown?.type === 'scripture' ? shown.ref : null
        if (!wasUp) {
          const selected = now.chapterVerses[now.currentVerseIndex]
          return selected ? done(`No verse is up; selected ${selected.ref}`) : fail('No verse is up and no chapter is open.')
        }
        return up && up !== wasUp ? done(`Showed ${up}`) : fail(`${wasUp} has no ${a.direction === 'previous' ? 'previous' : 'next'} verse.`)
      }

      /* the screens */
      case 'next_slide':
        await st.nextSlide()
        return done('Went to the next slide')
      case 'previous_slide':
        await st.prevSlide()
        return done('Went back a slide')
      case 'show_detection': {
        const d = st.detections.find((x) => x.id === a.detectionId)
        if (!d) return fail('That detection is no longer in the panel. read scope "detections" lists them.')
        if (!d.verses.length) return fail(`${d.ref} has no verse text.`)
        await st.goLive({ type: 'scripture', verses: d.verses, ref: d.ref, translation: d.verses[0].translation || st.translation }, null)
        return done(`Showed ${d.ref}`)
      }
      case 'show_ai_note': {
        const note = st.aiNotes.find((n) => n.id === a.noteId)
        if (!note) return fail('That note is no longer in the panel. read scope "notes" lists them.')
        await st.goLive({ type: 'note', note }, null)
        return done('Showed the note')
      }
      case 'star_detection': {
        const d = st.detections.find((x) => x.id === a.detectionId)
        if (!d) return fail('That detection is no longer in the panel.')
        st.starDetection(d.id)
        return done(`${d.starred ? 'Unstarred' : 'Starred'} ${d.ref}`)
      }
      case 'set_auto_live': {
        const on = a.on === true
        st.setAutoLive(on)
        if (!on && st.director?.enabled) return done('Auto live is off: the service is still followed, and nothing goes up by itself')
        return done(`Auto live is ${on ? 'on' : 'off'}`)
      }
      case 'new_transcript':
        await st.newTranscriptSession()
        return done('Started a new transcript')

      /* devices and recording */
      case 'set_microphone': {
        const device = pickDevice((await listDevices()).microphones, str(a.deviceId), 'microphone')
        return await setDevice('transcription', 'microphoneId', device, 'The transcription microphone')
      }
      case 'set_camera': {
        const device = pickDevice((await listDevices()).cameras, str(a.deviceId), 'camera')
        return await setDevice('recorder', 'cameraId', device, 'The camera')
      }
      case 'set_recording_microphone': {
        const device = pickDevice((await listDevices()).microphones, str(a.deviceId), 'microphone')
        return await setDevice('recorder', a.for === 'audio' ? 'audioId' : 'videoAudioId', device, a.for === 'audio' ? 'The audio-only microphone' : 'The video’s sound')
      }
      case 'start_recording':
        return await startRecording(a.what === 'video' || a.what === 'audio' ? a.what : 'both')
      case 'stop_recording':
        return await stopRecording(typeof a.what === 'string' ? a.what : undefined)

      /* imports */
      case 'import_propresenter': {
        await st.runProPresenterSync(str(a.path), {
          libraries: Array.isArray(a.libraries) ? a.libraries.map(String) : [],
          mediaFolders: Array.isArray(a.mediaFolders) ? a.mediaFolders.map(String) : [],
          playlists: a.playlists === true
        })
        const result = useStore.getState().proPresenter.result
        if (!result?.ok) return fail(result?.reason ?? 'The import did not finish.')
        return done(`Imported from ProPresenter: ${result.itemsCreated} new, ${result.itemsUpdated} updated, ${result.playlistsCreated} playlists`, { result })
      }

      /* steps that keep the window in step (effects) */
      case 'load_schedule':
        await loadSchedule((a.id as string | null) ?? null)
        return done('The Schedule page shows it')
      default:
        return fail(`The window does not know how to ${call.name.replace(/_/g, ' ')}.`)
    }
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
}

/** Opens what an assistant log entry points at. `say` shows what could not be opened as asked. */
export function openAssistantTarget(target: AssistantTarget, say?: (level: 'warn' | 'error', message: string) => void): void {
  const st = useStore.getState()
  switch (target.kind) {
    case 'item':
      void runAssistantCall({ name: 'open_item', args: { itemId: target.id, slide: target.slide ?? 0 } })
      return
    case 'editor':
      void runAssistantCall({ name: 'open_editor', args: { itemId: target.id, slide: target.slide ?? 0 } })
      return
    case 'prop':
      st.openOverlayEditor('prop', target.id)
      return
    case 'messageTheme':
      st.openOverlayEditor('messageTheme', target.id)
      return
    case 'theme':
      st.openThemeEditor(target.id)
      return
    case 'stageLayout':
      st.openStageEditor(target.id, target.outputId ?? null)
      return
    case 'layout':
      // A scripture or AI notes layout of before 1.0.14 (a link in an older conversation) is the theme of the same id.
      if (target.id) st.openThemeEditor(target.id)
      else st.setSettingsPage('display')
      return
    case 'playlist':
      st.setScreen('service')
      st.showPlaylist(target.id)
      return
    case 'folder':
      st.setScreen('service')
      st.setLeftTab('library')
      st.setLibraryView({ kind: 'folder', id: target.id })
      return
    case 'schedule': {
      /*
       * The page shows the schedule that is loaded, and the assistant can make
       * or change one without loading it: bring the one named up first, as the
       * palette does. One with a session running stays.
       */
      const id = target.id && target.id !== st.schedule?.id ? target.id : null
      const name = st.schedules.find((x) => x.id === id)?.name
      if (id && st.timer.running && st.timer.label) {
        say?.('warn', `Another schedule is running. Stop its timer to show ${name ? `“${name}”` : 'this one'}.`)
      } else if (id) {
        void showSchedule(id).catch((err: unknown) =>
          say?.('error', `Could not open the schedule. ${err instanceof Error ? err.message : ''}`.trim())
        )
      }
      st.setScreen('timer')
      return
    }
    case 'screen':
      st.setScreen(target.screen)
      return
    case 'rail':
      void runAssistantCall({ name: 'show_rail_tab', args: { tab: target.tab } })
      return
    case 'settings':
      st.setSettingsPage(target.page, target.tab ?? null)
      return
    case 'media':
      st.setOverlay({ mediaModal: 'media' })
      return
    case 'file':
      void api()['app:showItemInFolder'](target.path)
      return
  }
}
