/**
 * Every assistant action that needs the real app, run once each: the desk.
 *
 * The window and its editors, the Bible, what the screens show (with the
 * outputs open), the stage, props and messages on the screens, the Timer and
 * running a service, and what leaves for the browser or the file manager.
 * Each is a request typed into the drawer and answered by a scripted model
 * calling `act`, so it goes through the assistant exactly as an operator's
 * request does; each is checked by reading the app back — its IPC, its window
 * state, the output windows — never by what the action said it did.
 *
 * The library's own actions run in tests/unit/assistant-exercise.test.ts,
 * against the real services; transcription, recording, settings, data, the
 * network, MIDI, the account and the app itself in 109. Between them every
 * action in the catalog runs (assistant-catalog.test.ts checks).
 *
 * Stand-ins: the model (fake-model.ts, which also answers the app's own AI
 * features), the account and the Bible store (cloud-gateway.ts), and the
 * operating system — a link opened, a file shown — captured where the app
 * hands it over (assistant-drive.ts). Stock media is searched on Wikimedia
 * Commons itself.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { NO_AI_KEYS, invoke, launch, storeState, type Harness } from './helpers'
import { refuseSaves } from './saving'
import { startFakeModel, type ChatRequest, type FakeModel, type ScriptedReply } from './fake-model'
import { signedInProfile, startCloudGateway, type CloudGateway } from './cloud-gateway'
import { drive, type Drive } from './assistant-drive'
import { solidPng } from './pptx-fixture'
import { silentWav } from './audio-fixture'
import type {
  BibleTranslation,
  DirectorState,
  DisplayInfo,
  Folder,
  MediaAsset,
  Message,
  MessageTheme,
  Output,
  Playlist,
  ProgramState,
  Schedule,
  ServiceItem,
  Settings,
  StageLayout,
  TextTemplate,
  TimerState
} from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: Harness
let model: FakeModel
let gw: CloudGateway
let d: Drive
let files = ''

/* ------------------------------------------------- the app's own AI asks */

const systemOf = (req: ChatRequest): string => String(req.messages.find((m) => m.role === 'system')?.content ?? '')
const userOf = (req: ChatRequest): string => String(req.messages.filter((m) => m.role === 'user').at(-1)?.content ?? '')

/**
 * The app's AI features ask the same model the assistant does; they are
 * answered here, as a model would, and the assistant's script is left alone.
 */
const answerFeatures = (req: ChatRequest): ScriptedReply | null => {
  const system = systemOf(req)
  if (system.startsWith('You are the AutoSermon Assistant')) return null
  if (system.startsWith('You are a careful copy editor')) {
    const text = userOf(req).replace(/\bTeh\b/g, 'The').replace(/shepard/g, 'shepherd')
    return { content: JSON.stringify({ text, changes: ['Teh → The', 'shepard → shepherd'] }) }
  }
  if (system.startsWith('You read a photo or screenshot')) {
    return {
      content: JSON.stringify({
        sessions: [
          { name: 'Welcome', start: '18:00', durationMinutes: 5 },
          { name: 'Sermon', start: '18:05', durationMinutes: 30, minister: 'Pastor' }
        ]
      })
    }
  }
  return null
}

/* --------------------------------------------------------------- reading */

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const outputs = (): Promise<Output[]> => invoke<Output[]>(h.page, 'program:outputs')
const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const parts = async <T>(key: string): Promise<T[]> => ((await invoke<Record<string, unknown>>(h.page, 'library:parts', [key], null))[key] as T[]) ?? []
const named = async (name: string): Promise<ServiceItem> => {
  const found = (await parts<ServiceItem>('items')).find((i) => i.name === name)
  if (!found) throw new Error(`no item ${name}`)
  return found
}
const translations = (): Promise<BibleTranslation[]> => invoke<BibleTranslation[]>(h.page, 'bible:translations')
const timer = (): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:state')
const director = (): Promise<DirectorState> => invoke<DirectorState>(h.page, 'director:state')
const projections = (): number => h.app.windows().filter((w) => w.url().includes('projection.html')).length

test.beforeAll(async () => {
  model = await startFakeModel({ models: ['fake-assistant', 'gpt-4o-mini'] })
  model.answer = answerFeatures
  gw = await startCloudGateway('pro')
  files = mkdtempSync(join(tmpdir(), 'exercise-108-'))
  h = await launch({
    userData: signedInProfile(gw),
    fakeAudio: true,
    env: { ...NO_AI_KEYS, OPENAI_API_KEY: 'exercise-not-a-real-key', AUTOSERMON_GATEWAY: gw.url, AUTOSERMON_NO_POWERPOINT: '1', AUTOSERMON_NO_OCR: '1' }
  })
  await invoke<Settings>(h.page, 'settings:patch', {
    ai: { defaultProvider: 'openai', assistantEnabled: true, providers: { openai: { baseUrl: `${model.url}/v1`, defaultModel: 'fake-assistant' } } },
    bible: { aiNotes: { enabled: false } }
  })
  d = await drive(h, model)
})

test.afterAll(async () => {
  await invoke(h?.page, 'director:stop').catch(() => undefined)
  await invoke(h?.page, 'program:setLive', false).catch(() => undefined)
  await h?.close()
  await model?.close()
  await gw?.close()
  rmSync(files, { recursive: true, force: true })
})

test.beforeEach(async () => {
  await d.newConversation()
})

/* -------------------------------------------------- the window, editors */

test.describe('the window and its editors', () => {
  const ui = <T>(path: string): Promise<T> => storeState<T>(h.page, path)

  test('open_screen, open_settings, set_bible_tab, set_view', async () => {
    await d.exercise('open_screen', { screen: 'timer' })
    expect(await ui<string>('screen')).toBe('timer')

    await d.exercise('open_settings', { page: 'network' })
    expect(await ui<string>('screen')).toBe('settings')
    expect(await ui<string>('settingsPage')).toBe('network')

    await d.exercise('set_bible_tab', { tab: 'chat' })
    expect(await ui<string>('screen')).toBe('verses')
    expect(await ui<string>('verseTab')).toBe('chat')

    await d.exercise('set_view', { view: 'list', thumbnailWidth: 200 })
    expect(await ui<string>('view')).toBe('list')
    expect(await ui<number>('thumbWidth')).toBe(200)
  })

  test('open_item, select_slide, open_editor, open_reflow_editor, close_windows', async () => {
    const grace = await named('Amazing Grace')
    await d.exercise('open_item', { itemId: grace.id, slide: 1 })
    expect(await ui<string>('screen')).toBe('service')
    expect(await ui<string>('activeItemId')).toBe(grace.id)
    expect(await ui<number>('selectedSlideIndex')).toBe(1)

    // In the open playlist: at the entry named, among the rest of it; and on its own, as from a library folder.
    const openId = await ui<string | null>('activePlaylistId')
    const order = (await ui<Array<{ id: string; itemIds: string[] }>>('playlists')).find((p) => p.id === openId)
    const entry = order?.itemIds.indexOf(grace.id) ?? -1
    if (entry >= 0) {
      await d.exercise('open_item', { itemId: grace.id, entry })
      expect(await ui<number>('activeEntry')).toBe(entry)
      await expect(h.page.locator(`[data-tour="slides"] [data-section-entry="${entry}"][data-section-open]`)).toHaveCount(1)
    }
    await d.exercise('open_item', { itemId: grace.id, alone: true })
    expect(await ui<string | null>('shownAlone')).toBe(grace.id)
    await expect(h.page.locator('[data-tour="slides"][data-deck="playlist"]')).toHaveCount(0)

    await d.exercise('select_slide', { slide: 2 })
    expect(await ui<number>('selectedSlideIndex')).toBe(2)

    await d.exercise('open_editor', { itemId: grace.id, slide: 0 })
    expect(await ui<boolean>('editorOpen')).toBe(true)
    expect(await ui<string>('editorItemId')).toBe(grace.id)

    await d.exercise('close_windows')
    expect(await ui<boolean>('editorOpen')).toBe(false)

    await d.exercise('open_reflow_editor', { itemId: grace.id, slide: 1 })
    expect(await ui<{ itemId: string; slide: number }>('reflow')).toEqual({ itemId: grace.id, slide: 1 })
    const reflow = h.page.locator('[data-screen-label="Reflow editor"]')
    await expect(reflow).toBeVisible()
    await d.exercise('close_windows')
    expect(await ui<unknown>('reflow')).toBeNull()

    // Words the library will not take: another item is refused, the same one moves to the slide asked for.
    // The words alone: a slide saved again comes back with its fields in another order and its defaults written out.
    const savedWords = async (): Promise<string> =>
      (await named('Amazing Grace')).slides[1].layers.map((l) => (l.kind === 'text' ? l.text : '')).join('|')
    const wordsBefore = await savedWords()
    await d.exercise('open_reflow_editor', { itemId: grace.id, slide: 1 })
    const words = reflow.locator('[data-reflow-slide][data-index="1"] textarea')
    await refuseSaves(h, true)
    await words.fill('108 zib zab')
    await expect.poll(() => ui<string[]>('unsavedWork')).toContain('reflow-editor')
    const other = (await parts<ServiceItem>('items')).find((i) => i.id !== grace.id && i.slides.length > 0)!
    const refused = await d.exercise('open_reflow_editor', { itemId: other.id }, { refuses: true })
    expect(refused.result).toMatchObject({ ok: false, error: 'The reflow editor could not save its changes.' })
    expect(await ui<{ itemId: string }>('reflow')).toMatchObject({ itemId: grace.id })
    await expect(words).toHaveValue('108 zib zab')

    await d.exercise('open_reflow_editor', { itemId: grace.id, slide: 2 })
    expect(await ui<{ itemId: string; slide: number }>('reflow')).toEqual({ itemId: grace.id, slide: 2 })
    await expect(reflow.locator('[data-reflow-thumb]').nth(2)).toHaveAttribute('data-selected', 'true')
    await expect(words, 'moving to another slide dropped the draft').toHaveValue('108 zib zab')

    // close_windows leaves an editor whose edits cannot be saved.
    await d.exercise('close_windows')
    expect(await ui<{ itemId: string }>('reflow')).toMatchObject({ itemId: grace.id })
    expect(await savedWords()).toBe(wordsBefore)

    // Once they can be, opening another item saves them and goes to it; so does close_windows.
    await refuseSaves(h, false)
    await d.exercise('open_reflow_editor', { itemId: other.id })
    expect(await ui<{ itemId: string }>('reflow')).toMatchObject({ itemId: other.id })
    expect(await savedWords(), 'opening another item dropped the words').toContain('108 zib zab')
    await d.exercise('open_reflow_editor', { itemId: grace.id, slide: 1 })
    await words.fill('108 zib zab zoo')
    await d.exercise('close_windows')
    expect(await ui<unknown>('reflow')).toBeNull()
    expect(await savedWords(), 'close_windows dropped the words').toContain('108 zib zab zoo')

    // The song as it was, for the tests that follow.
    await invoke(h.page, 'library:saveItem', grace)
    await expect.poll(savedWords).toBe(wordsBefore)
  })

  test('open_prop_editor, open_message_theme_editor, open_theme_editor, open_template_editor, open_stage_layout_editor, open_window', async () => {
    const close = (): Promise<void> =>
      h.page.evaluate(() => {
        const st = (window as unknown as { __STORE__: { getState: () => { closeOverlays: () => void; closeOverlayEditor: () => void; closeStageEditor: () => void } } }).__STORE__.getState()
        st.closeOverlays()
        st.closeOverlayEditor()
        st.closeStageEditor()
      })

    await d.exercise('open_prop_editor', { propId: 'prop-announcements' })
    expect(await ui<{ kind: string; id: string }>('overlayEditor')).toEqual({ kind: 'prop', id: 'prop-announcements' })
    await close()

    const messageTheme = (await parts<MessageTheme>('messageThemes'))[0]
    await d.exercise('open_message_theme_editor', { messageThemeId: messageTheme.id })
    expect(await ui<{ kind: string; id: string }>('overlayEditor')).toEqual({ kind: 'messageTheme', id: messageTheme.id })
    await close()

    await d.exercise('open_theme_editor', { themeId: 'theme-clean' })
    expect(await ui<string>('editorThemeId')).toBe('theme-clean')
    await close()

    // The Templates page takes the template into its editor and lets the store's note of it go.
    const template = (await parts<TextTemplate>('templates'))[0]
    await d.exercise('open_template_editor', { templateId: template.id })
    expect(await ui<string>('settingsPage')).toBe('templates')
    await expect(h.page.getByRole('heading', { name: 'Edit template' })).toBeVisible()
    await expect(h.page.getByText(`· ${template.name}`, { exact: true })).toBeVisible()
    await expect.poll(() => ui<string | null>('templateEditId')).toBeNull()

    const stage = (await parts<StageLayout>('stageLayouts'))[0]
    await d.exercise('open_stage_layout_editor', { layoutId: stage.id })
    expect((await ui<{ layoutId: string }>('stageEditor'))?.layoutId).toBe(stage.id)
    await close()

    // A theme verses are set in opens in the same editor as any other.
    await d.exercise('open_theme_editor', { themeId: 'layout-scripture' })
    expect(await ui<string>('editorThemeId')).toBe('layout-scripture')
    await close()

    await d.exercise('open_window', { window: 'shortcuts' })
    expect(await ui<boolean>('shortcutsOpen')).toBe(true)
    await close()

    await d.exercise('open_window', { window: 'quick_timer' })
    expect(await ui<boolean>('quickTimerOpen')).toBe(true)
    await close()

    // The right column's Timer tab, from another screen: the column's screen opens with it.
    await d.exercise('open_screen', { screen: 'timer' })
    await d.exercise('show_rail_tab', { tab: 'timer' })
    expect(await ui<string>('railTab')).toBe('timer')
    expect(await ui<string>('screen')).toBe('service')
    await expect(h.page.locator('[data-rail-pane="timer"] [data-app-timer]').first()).toBeVisible()
    await d.exercise('show_rail_tab', { tab: 'props' })
    expect(await ui<string>('railTab')).toBe('props')

    await d.exercise('open_window', { window: 'recovered_changes' })
    expect(await ui<boolean>('draftRecoveryOpen')).toBe(true)
    await expect(h.page.getByRole('dialog', { name: 'Recovered changes' })).toContainText('No unsaved changes')
    await close()
  })

  test('open_playlist, open_folder', async () => {
    const sample = (await parts<Playlist>('playlists')).find((p) => p.name === 'Sample Service') as Playlist
    await d.exercise('open_playlist', { playlistId: sample.id })
    expect(await ui<string>('activePlaylistId')).toBe(sample.id)

    const songs = (await parts<Folder>('folders')).find((f) => f.name === 'Songs') as Folder
    await d.exercise('open_folder', { folderId: songs.id })
    expect(await ui<{ kind: string; id: string }>('libraryView')).toEqual({ kind: 'folder', id: songs.id })
  })
})

/* ------------------------------------------------------------- the Bible */

test.describe('the Bible', () => {
  /** A translation of three verses, each with a word no other translation has. */
  const fixture = (): string => {
    const file = join(files, 'EXB.json')
    writeFileSync(
      file,
      JSON.stringify({
        translation: { id: 'EXB', name: 'Exercise Bible', language: 'en', copyright: 'Test fixture.' },
        verses: [
          { b: 43, c: 3, v: 16, t: 'Zephyrine: for God so loved the world.' },
          { b: 43, c: 3, v: 17, t: 'Zephyrine: God sent not his Son to condemn the world.' },
          { b: 19, c: 23, v: 1, t: 'Zephyrine: the LORD is my shepherd.' }
        ]
      })
    )
    return file
  }

  test('import_bible, set_translation, star_translation, build_search_index', async () => {
    const [attachment] = await d.attach([fixture()])
    await d.exercise('import_bible', { attachmentId: attachment })
    expect((await translations()).map((t) => t.id)).toContain('EXB')

    await d.exercise('set_translation', { translation: 'EXB' })
    expect((await settings()).bible.defaultTranslation).toBe('EXB')

    await d.exercise('star_translation', { translation: 'EXB', starred: true })
    expect((await settings()).bible.starred).toContain('EXB')

    await d.exercise('build_search_index', { translation: 'EXB' })
    const info = await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')
    expect(existsSync(join(info.paths.bibles, 'EXB.index.bin')), 'no index was written for EXB').toBe(true)

    await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: 'KJV' } })
  })

  test('search_scripture finds what the Bible search finds; open_chapter opens it in the browser', async () => {
    const ran = await d.exercise('search_scripture', { query: 'John 3:16', translation: 'KJV', limit: 3 })
    const direct = await invoke<Array<{ verse: { ref: string; text: string } }>>(h.page, 'bible:search', { text: 'John 3:16', translation: 'KJV', mode: 'auto', threshold: (await settings()).bible.threshold, limit: 3 })
    expect(direct[0]?.verse.text).toMatch(/For God so loved the world/)
    expect(JSON.stringify(ran.result)).toContain(direct[0].verse.text.slice(0, 40))

    await d.exercise('open_chapter', { ref: 'John 3' })
    expect(await storeState<string>(h.page, 'screen')).toBe('verses')
    expect(await storeState<string>(h.page, 'bibleRef')).toBe('John 3')
    expect((await storeState<unknown[]>(h.page, 'chapterVerses')).length).toBeGreaterThan(30)

    // step_verse: with no verse up it moves the selection; with one up, the next and previous go up.
    await invoke(h.page, 'program:clear')
    const before = await storeState<number>(h.page, 'currentVerseIndex')
    await d.exercise('step_verse', { direction: 'next' }, { explicit: true })
    expect(await storeState<number>(h.page, 'currentVerseIndex')).toBe(before + 1)
    const john = await invoke<Array<{ ref: string }>>(h.page, 'bible:verses', 'KJV', { book: 'John', bookIndex: 43, chapter: 3, verse: 16 })
    await invoke(h.page, 'program:show', { type: 'scripture', verses: john, ref: 'John 3:16', translation: 'KJV' })
    await d.exercise('step_verse', { direction: 'next' }, { explicit: true })
    await expect.poll(async () => (await invoke<{ content: { ref?: string } | null }>(h.page, 'program:state')).content?.ref).toBe('John 3:17')
    await d.exercise('step_verse', { direction: 'previous' }, { explicit: true })
    await expect.poll(async () => (await invoke<{ content: { ref?: string } | null }>(h.page, 'program:state')).content?.ref).toBe('John 3:16')
    await invoke(h.page, 'program:clear')
  })

  test('buy_translation opens checkout; install_translation once owned; uninstall_translation', async () => {
    await d.exercise('buy_translation', { id: 'TST' })
    expect(gw.bibles.checkouts.map((c) => c.id)).toContain('TST')
    expect((await d.opened()).map((o) => o.target)).toContain('https://checkout.stripe.test/pay/TST')

    // The store's webhook, once the church has paid in the browser.
    gw.bibles.own('TST')
    await invoke(h.page, 'bible:catalog')
    await d.exercise('install_translation', { id: 'TST' })
    expect((await translations()).some((t) => t.id === 'TST')).toBe(true)

    const removed = await d.exercise('uninstall_translation', { translation: 'TST' })
    expect(removed.card).toMatch(/Remove the TST/)
    expect((await translations()).some((t) => t.id === 'TST')).toBe(false)
  })
})

/* ----------------------------------------------- what the screens show */

test.describe('what the screens show', () => {
  test('identify_screens puts a number on every monitor for a moment', async () => {
    const monitors = (await invoke<unknown[]>(h.page, 'program:displays')).length
    const ran = await d.exercise('identify_screens', {}, { explicit: true })
    expect(JSON.stringify(ran.result)).toMatch(new RegExp(`${monitors} monitor`))
    await expect.poll(() => h.app.windows().filter((w) => /^data:text\/html/.test(w.url())).length).toBe(monitors)
    // Gone by itself.
    await expect.poll(() => h.app.windows().filter((w) => /^data:text\/html/.test(w.url())).length, { timeout: 10_000 }).toBe(0)
  })

  test('setup_screens, add_output, update_output, set_output_display', async () => {
    await d.exercise('setup_screens', {}, { explicit: true })
    expect((await outputs()).map((o) => o.name)).toEqual(expect.arrayContaining(['Stage', 'Confidence monitor', 'Livestream', 'Audience']))

    const made = await d.exercise('add_output', { name: 'Ex placeholder' })
    const added = (await outputs()).find((o) => o.id === made.result.outputId)
    expect(added).toMatchObject({ name: 'Ex placeholder', windowed: true })

    await d.exercise('update_output', { outputId: made.result.outputId, name: 'Ex screen', look: 'Lower third', background: '#00b140' })
    expect((await outputs()).find((o) => o.id === made.result.outputId)).toMatchObject({
      name: 'Ex screen',
      themeId: 'theme-lower-third',
      scriptureLayoutId: 'layout-scripture-lower-third',
      notesLayoutId: 'layout-notes',
      background: '#00b140'
    })

    const displays = await invoke<DisplayInfo[]>(h.page, 'program:displays')
    await d.exercise('set_output_display', { displayId: displays[0].id }, { explicit: true })
    expect((await settings()).display.displayId).toBe(displays[0].id)
    await d.exercise('set_output_display', { displayId: null }, { explicit: true })
    expect((await settings()).display.displayId).toBeNull()
  })

  test('new_look, update_look, use_look, remove_look', async () => {
    const livestream = (await outputs()).find((o) => o.name === 'Livestream') as Output
    const looks = async (): Promise<{ looks: Array<{ id: string; name: string; screens: Record<string, { layers: { media: boolean }; themeId: string | null }> }>; liveLookId: string }> =>
      invoke(h.page, 'program:looks')

    await d.exercise('new_look', { name: 'Ex sermon' })
    const made = (await looks()).looks.find((l) => l.name === 'Ex sermon')
    expect(made, 'new_look saved no look').toBeTruthy()
    expect(made?.screens[livestream.id]).toMatchObject({ themeId: livestream.themeId, layers: livestream.layers })
    expect(livestream.themeId, 'setup_screens gives the livestream a theme').toBeTruthy()

    // The sermon look: the livestream without the background video, its slides as designed.
    await d.exercise('update_look', { lookId: 'Ex sermon', outputId: livestream.id, layers: { media: false }, themeId: null }, { explicit: true })
    expect((await looks()).looks.find((l) => l.name === 'Ex sermon')?.screens[livestream.id]).toMatchObject({ layers: { media: false }, themeId: null })
    // Not live yet: the screen is as it was.
    expect((await outputs()).find((o) => o.id === livestream.id)).toMatchObject({ themeId: livestream.themeId, layers: livestream.layers })

    await d.exercise('use_look', { lookId: 'Ex sermon' }, { explicit: true })
    expect((await looks()).liveLookId).toBe(made?.id)
    expect((await outputs()).find((o) => o.id === livestream.id)).toMatchObject({ themeId: null, layers: { media: false } })

    const first = (await looks()).looks[0]
    await d.exercise('use_look', { lookId: first.id }, { explicit: true })
    expect((await outputs()).find((o) => o.id === livestream.id)).toMatchObject({ themeId: livestream.themeId, layers: livestream.layers })

    const removed = await d.exercise('remove_look', { lookId: 'Ex sermon' })
    expect(removed.card).toMatch(/Remove the look “Ex sermon”/)
    expect((await looks()).looks.some((l) => l.name === 'Ex sermon')).toBe(false)
  })

  test('set_output_live opens the output windows; show_slide, next_slide, previous_slide', async () => {
    await d.exercise('set_output_live', { live: true }, { explicit: true })
    expect((await program()).live).toBe(true)
    await expect.poll(projections, { timeout: 15_000 }).toBeGreaterThan(0)

    const grace = await named('Amazing Grace')
    await d.exercise('show_slide', { itemId: grace.id, slide: 0 }, { explicit: true })
    expect((await program()).content).toMatchObject({ type: 'slide', itemId: grace.id, slideIndex: 0 })

    await d.exercise('next_slide', {}, { explicit: true })
    expect((await program()).content).toMatchObject({ type: 'slide', itemId: grace.id, slideIndex: 1 })

    await d.exercise('previous_slide', {}, { explicit: true })
    expect((await program()).content).toMatchObject({ type: 'slide', itemId: grace.id, slideIndex: 0 })
  })

  test('show_scripture, retranslate_live, show_media, show_ai_note', async () => {
    await d.exercise('show_scripture', { ref: 'John 3:16', translation: 'KJV' }, { explicit: true })
    expect((await program()).content).toMatchObject({ type: 'scripture', ref: 'John 3:16', translation: 'KJV' })

    await d.exercise('retranslate_live', { translation: 'EXB' }, { explicit: true })
    const verse = (await program()).content as { type: string; translation: string; verses: Array<{ text: string }> }
    expect(verse).toMatchObject({ type: 'scripture', translation: 'EXB' })
    expect(verse.verses[0].text).toMatch(/Zephyrine/)

    const picture = join(files, 'background.png')
    writeFileSync(picture, solidPng(64, 36, [20, 40, 80]))
    const [attachment] = await d.attach([picture])
    await d.exercise('show_media', { assetId: attachment }, { explicit: true })
    const media = (await program()).media
    const assets = await invoke<MediaAsset[]>(h.page, 'media:list')
    expect(media?.assetId).toBe(assets.find((a) => a.name.startsWith('background'))?.id)

    // A video on the media layer, and its controls: pause, seek, sound and play, on every screen.
    await invoke(h.page, 'program:showMedia', { type: 'video', value: 'asset://media/e2e108-none.mp4', loop: true, autoplay: true, muted: true })
    await d.exercise('media_controls', { action: 'pause' }, { explicit: true })
    expect(typeof (await program()).mediaPausedAt).toBe('number')
    await d.exercise('media_controls', { action: 'seek', seconds: 4 }, { explicit: true })
    expect((await program()).mediaPausedAt).toBe(4)
    await d.exercise('media_controls', { action: 'sound', on: true }, { explicit: true })
    expect((await program()).media?.muted).toBe(false)
    await d.exercise('media_controls', { action: 'play' }, { explicit: true })
    expect((await program()).mediaPausedAt).toBeUndefined()
    await invoke(h.page, 'program:clearMedia')

    // A note from the notes panel, as the notes engine delivers one.
    const note = { id: `ex-note-${Date.now()}`, text: 'God gives grace to the humble', type: 'point', at: Date.now(), starred: false, shared: false }
    await h.page.evaluate((n) => {
      ;(window as unknown as { __STORE__: { getState: () => { handleEvent: (e: unknown) => void } } }).__STORE__.getState().handleEvent({ type: 'transcription:note', note: n })
    }, note)
    await d.exercise('show_ai_note', { noteId: note.id }, { explicit: true })
    expect((await program()).content).toMatchObject({ type: 'note', note: { id: note.id } })
  })

  test('add_input, update_input, show_video_input, play_audio, audio_controls, remove_input', async () => {
    const cam = await h.page.evaluate(async () => {
      await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
      const all = await navigator.mediaDevices.enumerateDevices()
      return { video: all.find((x) => x.kind === 'videoinput')!.label, audio: all.find((x) => x.kind === 'audioinput')!.label }
    })
    await d.exercise('add_input', { kind: 'audio', device: cam.audio, name: 'Ex desk sound' })
    const made = await d.exercise('add_input', { kind: 'video', device: cam.video, name: 'Ex pulpit camera', resolution: '720p', sound: 'Ex desk sound' })
    await d.exercise('update_input', { input: 'Ex pulpit camera', frameRate: '60', mirror: true })
    const inputs = (await settings()).inputs
    expect(inputs.video).toEqual([
      { id: made.result.inputId, name: 'Ex pulpit camera', device: cam.video, resolution: '720', frameRate: 60, audioInputId: inputs.audio[0].id, mirror: true }
    ])

    // Live on the screens, beneath the media: the camera itself, playing.
    await d.exercise('show_video_input', { input: 'Ex pulpit camera' }, { explicit: true })
    expect((await program()).videoInput?.inputId).toBe(made.result.inputId)
    // An audience screen's window: the windows open in no fixed order, and a stage screen shows no camera.
    const audience = new Set((await outputs()).filter((o) => o.role !== 'stage').map((o) => o.id))
    const screen = h.app.windows().find((w) => audience.has(new URL(w.url()).searchParams.get('output') ?? ''))!
    await expect.poll(() => screen.evaluate(() => (document.querySelector('[data-program-video-input] video') as HTMLVideoElement | null)?.readyState ?? 0), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)

    // A track on the audio layer, played in the operator's window only.
    const tone = join(files, 'Ex hymn.wav')
    writeFileSync(tone, silentWav(6))
    const [added] = await invoke<MediaAsset[]>(h.page, 'media:import', [tone])
    await d.exercise('play_audio', { assetId: added.id }, { explicit: true })
    expect((await program()).audio).toMatchObject({ assetId: added.id, queue: [added.id] })
    await expect(h.page.locator(`audio[data-audio-layer="${added.id}"]`)).toHaveCount(1)
    expect(await screen.locator('audio[data-audio-layer]').count()).toBe(0)

    await d.exercise('audio_controls', { action: 'pause' }, { explicit: true })
    expect(typeof (await program()).audio?.pausedAt).toBe('number')
    await d.exercise('audio_controls', { action: 'seek', seconds: 2 }, { explicit: true })
    expect((await program()).audio?.pausedAt).toBe(2)
    await d.exercise('audio_controls', { action: 'volume', level: 0.4 }, { explicit: true })
    await d.exercise('audio_controls', { action: 'repeat', on: true }, { explicit: true })
    expect((await program()).audio).toMatchObject({ volume: 0.4, repeat: true })
    await d.exercise('audio_controls', { action: 'play' }, { explicit: true })
    expect((await program()).audio?.pausedAt).toBeUndefined()

    await d.exercise('clear', { layer: 'audio' }, { explicit: true })
    expect((await program()).audio).toBeNull()
    await d.exercise('clear', { layer: 'video_input' }, { explicit: true })
    expect((await program()).videoInput).toBeNull()

    // The sound input goes, and the camera that took its sound from it goes without.
    await d.exercise('remove_input', { input: 'Ex desk sound' })
    expect((await settings()).inputs).toMatchObject({ audio: [], video: [{ name: 'Ex pulpit camera', audioInputId: null }] })
    await d.exercise('remove_input', { input: 'Ex pulpit camera' })
    expect((await settings()).inputs.video).toEqual([])
    await invoke(h.page, 'media:delete', added.id, 'permanently')
  })

  test('clear, remove_output, and the output off again', async () => {

    await d.exercise('clear', { layer: 'all' }, { explicit: true })
    const cleared = await program()
    expect(cleared.content).toBeNull()
    expect(cleared.media).toBeNull()

    const placeholder = (await outputs()).find((o) => o.name === 'Ex screen') as Output
    const removed = await d.exercise('remove_output', { outputId: placeholder.id })
    expect(removed.card).toMatch(/Remove the screen “Ex screen”/)
    expect((await outputs()).some((o) => o.id === placeholder.id)).toBe(false)

    await d.exercise('set_output_live', { live: false }, { explicit: true })
    expect((await program()).live).toBe(false)
  })
})

/* ------------------------------------- stage, props and messages, live */

test.describe('the stage, props and messages on the screens', () => {
  test('set_stage_live turns the stage screens on and off, apart from the audience screens', async () => {
    const stage = (await outputs()).find((o) => o.role === 'stage') as Output
    if (!stage.enabled) await invoke(h.page, 'program:updateOutput', stage.id, { enabled: true })
    const before = projections()
    await d.exercise('set_stage_live', { on: true }, { explicit: true })
    expect(await program()).toMatchObject({ stageLive: true, live: false })
    await expect.poll(projections, { timeout: 15_000 }).toBeGreaterThan(before)

    await d.exercise('set_stage_live', { on: false }, { explicit: true })
    expect((await program()).stageLive).toBe(false)
    await expect.poll(projections, { timeout: 15_000 }).toBe(before)
  })

  test('set_stage_layout, show_stage_message, clear_stage_message', async () => {
    const stage = (await outputs()).find((o) => o.role === 'stage') as Output
    const layout = (await parts<StageLayout>('stageLayouts')).find((l) => l.id !== stage.stageLayoutId) as StageLayout
    await d.exercise('set_stage_layout', { layoutId: layout.id, outputId: stage.id }, { explicit: true })
    expect((await outputs()).find((o) => o.id === stage.id)?.stageLayoutId).toBe(layout.id)

    await d.exercise('show_stage_message', { text: 'Wrap up in 5 minutes' }, { explicit: true })
    expect((await program()).stageMessage?.text).toBe('Wrap up in 5 minutes')

    await d.exercise('clear_stage_message', {}, { explicit: true })
    expect((await program()).stageMessage ?? null).toBeNull()
  })

  test('show_prop, hide_prop, toggle_prop', async () => {
    const up = async (): Promise<string[]> => (await program()).props.map((p) => p.id)
    await d.exercise('show_prop', { propId: 'prop-announcements' }, { explicit: true })
    expect(await up()).toContain('prop-announcements')
    await d.exercise('hide_prop', { propId: 'prop-announcements' }, { explicit: true })
    expect(await up()).not.toContain('prop-announcements')
    await d.exercise('toggle_prop', { propId: 'prop-announcements' }, { explicit: true })
    expect(await up()).toContain('prop-announcements')
    await invoke(h.page, 'program:clearProps')
  })

  test('show_message, hide_message, toggle_message', async () => {
    const saved = await invoke<Message>(h.page, 'messages:save', {
      id: `ex-message-${Date.now()}`,
      name: 'Ex car park',
      text: 'Car {Plate}, your lights are on',
      themeId: null,
      dismiss: 'manual',
      values: {},
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    const up = async (): Promise<string[]> => (await program()).messages.map((m) => m.id)

    await d.exercise('show_message', { messageId: saved.id, values: { Plate: 'AB12 CDE' } }, { explicit: true })
    const shown = (await program()).messages.find((m) => m.id === saved.id)
    expect(shown?.values).toMatchObject({ Plate: 'AB12 CDE' })

    await d.exercise('hide_message', { messageId: saved.id }, { explicit: true })
    expect(await up()).not.toContain(saved.id)

    await d.exercise('toggle_message', { messageId: saved.id, values: { Plate: 'AB12 CDE' } }, { explicit: true })
    expect(await up()).toContain(saved.id)
    await invoke(h.page, 'program:clearMessages')
  })
})

/* ------------------------------------------------- the Timer, a service */

test.describe('the Timer and running a service', () => {
  let schedule: Schedule

  test('set_timer, pause_timer, start_timer, reset_timer', async () => {
    await d.exercise('set_timer', { minutes: 2 }, { explicit: true })
    expect(await timer()).toMatchObject({ mode: 'countdown', duration: 120, running: true })

    await d.exercise('pause_timer', {}, { explicit: true })
    expect((await timer()).running).toBe(false)

    await d.exercise('start_timer', {}, { explicit: true })
    expect((await timer()).running).toBe(true)

    await h.page.waitForTimeout(1500)
    await d.exercise('reset_timer', {}, { explicit: true })
    expect((await timer()).remaining).toBe(120)

    await invoke(h.page, 'timer:pause')
  })

  test('schedule_from_image reads a run sheet into a schedule; start_session and timer_next move through it', async () => {
    const sheet = join(files, 'run-sheet.png')
    writeFileSync(sheet, solidPng(320, 200, [250, 250, 250]))
    const [attachment] = await d.attach([sheet])
    const made = await d.exercise('schedule_from_image', { attachmentId: attachment, name: 'Ex evening' })
    schedule = (await parts<Schedule>('schedules')).find((s) => s.id === made.result.scheduleId) as Schedule
    expect(schedule.sessions.map((s) => [s.name, s.duration, s.start])).toEqual([
      ['Welcome', 300, '18:00'],
      ['Sermon', 1800, '18:05']
    ])

    await d.exercise('start_session', { sessionId: schedule.sessions[0].id }, { explicit: true })
    expect((await timer()).currentSessionId).toBe(schedule.sessions[0].id)

    await d.exercise('timer_next', {}, { explicit: true })
    expect((await timer()).currentSessionId).toBe(schedule.sessions[1].id)
    await invoke(h.page, 'timer:pause')
  })

  test('choose_service, start_service, go_to_segment, resume_service, stop_service', async () => {
    const sample = (await parts<Playlist>('playlists')).find((p) => p.name === 'Sample Service') as Playlist
    const service = (await parts<Schedule>('schedules')).find((s) => s.sessions.length > 1 && s.id !== schedule.id) ?? schedule
    // Chosen where the header chooses it: loaded in the Timer.
    await d.exercise('choose_service', { scheduleId: service.id, playlistId: sample.id })
    expect(await director()).toMatchObject({ scheduleId: service.id, playlistId: sample.id, enabled: false })
    await expect.poll(async () => (await storeState<Schedule | null>(h.page, 'schedule'))?.id).toBe(service.id)

    // Started with nothing named, it runs what was chosen.
    await d.exercise('start_service', {}, { explicit: true })
    expect(await director()).toMatchObject({ enabled: true, scheduleId: service.id, playlistId: sample.id })
    await expect.poll(() => storeState<boolean>(h.page, 'autoLive')).toBe(true)

    // By the item's name, as the director lists its items: an index counted off the playlist went to the wrong one.
    const last = service.sessions.at(-1) as Schedule['sessions'][number]
    await d.exercise('go_to_segment', { item: last.name }, { explicit: true })
    expect(await director()).toMatchObject({ segmentIndex: service.sessions.length - 1, segmentName: last.name, heldByOperator: true })
    await d.exercise('go_to_segment', { index: 1 }, { explicit: true })
    expect(await director()).toMatchObject({ segmentIndex: 1, heldByOperator: true })

    await d.exercise('resume_service', {}, { explicit: true })
    expect((await director()).heldByOperator).toBe(false)

    await d.exercise('stop_service', {}, { explicit: true })
    expect((await director()).enabled).toBe(false)
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  })
})

/* -------------------------------------------- defaults, proofreading */

test.describe('defaults and proofreading', () => {
  test('set_default_theme, and the default themes verses and AI notes are set in', async () => {
    await d.exercise('set_default_theme', { themeId: 'theme-clean' })
    expect((await settings()).ui.defaultThemeId).toBe('theme-clean')

    await d.exercise('set_scripture_theme', { themeId: 'layout-scripture-upper-half' })
    expect((await settings()).display.scriptureLayoutId).toBe('layout-scripture-upper-half')
    await d.exercise('set_notes_theme', { themeId: 'layout-notes-full-screen' })
    expect((await settings()).display.notesLayoutId).toBe('layout-notes-full-screen')
  })

  test('proofread corrects what the proofreader corrects', async () => {
    const text = 'Teh Lord is my shepard'
    const ran = await d.exercise('proofread', { text })
    const direct = await invoke<{ text: string }>(h.page, 'ai:proofread', text)
    expect(direct.text).toBe('The Lord is my shepherd')
    expect(ran.result.text).toBe(direct.text)
  })
})

/* ------------------------------------------- media beyond the library */

test.describe('media beyond the library', () => {
  test('reveal_media shows the file in the file manager', async () => {
    const asset = (await invoke<MediaAsset[]>(h.page, 'media:list')).find((a) => a.name.startsWith('background')) as MediaAsset
    await d.exercise('reveal_media', { assetId: asset.id })
    const shown = (await d.opened()).filter((o) => o.kind === 'folder').at(-1)
    expect(basename(shown?.target ?? '')).toBe(basename(asset.file))
    expect(existsSync(shown?.target ?? '')).toBe(true)
  })

  test('search_stock and save_stock, against Wikimedia Commons', async () => {
    // With a User-Agent, as the app sends one: without, Wikimedia answers 429 and this read as offline. A search, since those alone can be refused as too busy.
    const online = await fetch('https://commons.wikimedia.org/w/api.php?action=query&format=json&list=search&srsearch=sunrise&srnamespace=6&srlimit=1', {
      headers: { 'user-agent': 'AutoSermon tests (https://autosermon.app)' },
      signal: AbortSignal.timeout(8000)
    })
      .then(async (r) => r.ok && !((await r.json()) as { error?: unknown }).error)
      .catch(() => false)
    test.skip(!online, 'Wikimedia Commons cannot be searched from this machine now, so there is no stock to search or save')
    const ran = await d.exercise('search_stock', { kind: 'image', query: 'sunrise' }, { timeout: 60_000 })
    const listed = ran.result.results as Array<{ resultId: string; title: string }>
    expect(listed.length).toBeGreaterThan(0)
    const direct = await invoke<Array<{ title: string }>>(h.page, 'stock:search', 'image', 'sunrise')
    expect(direct.map((r) => r.title)).toContain(listed[0].title)

    const before = (await invoke<MediaAsset[]>(h.page, 'media:list')).map((a) => a.id)
    // In the same conversation, which keeps the results it was shown.
    const saved = await d.exercise('save_stock', { resultId: listed[0].resultId }, { timeout: 120_000 })
    const added = (await invoke<MediaAsset[]>(h.page, 'media:list')).find((a) => a.id === saved.result.assetId)
    expect(before).not.toContain(added?.id)
    expect(added?.kind).toBe('image')
  })
})
