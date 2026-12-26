/**
 * What the assistant can look at: `read(scope, …)`.
 *
 * Every scope answers with names and ids the model can act on, in a size it
 * can afford: lists are paged (offset/limit) and filtered (query), and a
 * single record is summarised unless `full` asks for its stored JSON. A
 * library of three thousand songs is never dumped.
 *
 * A few scopes only the window can answer — the microphones and cameras it
 * can see, what it has open, the panels it holds — and are handed to it like
 * a window action (`RENDERER_SCOPES`).
 */
import { formatPlanPrice, monthlyFigure, sellablePlans, type Plan } from '@shared/entitlements'
import { sermonLanguage } from '@shared/languages'
import { messageFields } from '@shared/messages'
import { itemSize, sizeOf } from '@shared/sizes'
import { isLiveOutput, isStageOutput } from '@shared/stage'
import { describeSlideAction } from '@shared/slide-actions'
import type { Layer, NoteBoxes, ProgramContent, Session, Slide, SlideAction, SlideCanvas, Theme, TimerCue, VerseBoxes } from '@shared/types'
import { scheduleTimer } from '@shared/timers'
import { notesThemeOf, scriptureThemeOf } from '@shared/scripture-themes'
import { themesByCategory } from '@shared/theme-categories'
import { noteBoxesIn, verseBoxesIn } from '@shared/verse-slide'
import { formatRef } from '../../bible/parser'
import { actionNamesFor, layerSummary, slideWords } from './build'
import * as R from './resolve'
import { SETTINGS_BY_ACTION, SETTINGS_GUIDE, redactSettings } from './settings-guide'
import { ActionError, type ActionEnv } from './types'
import { keyedOnAir, sourceName, switcherCameras } from '@shared/stream'
import { framingWords } from '@shared/framing'
import { folded } from '@shared/words'

export interface ReadParams {
  scope: string
  id?: string
  query?: string
  folderId?: string
  playlistId?: string
  kind?: string
  section?: string
  slide?: number
  ref?: string
  translation?: string
  offset?: number
  limit?: number
  full?: boolean
}

/** Scopes the window answers. */
export const RENDERER_SCOPES: Record<string, string> = {
  devices: 'Microphones, cameras and MIDI devices this computer has, with the ones chosen.',
  fonts: 'The fonts a text box can be set in: the ones that come with AutoSermon, and the ones installed on this computer.',
  ui: 'What the window has open: screen, settings page, item and slide selected, whether the deck shows the open playlist with the item at openEntry or the item on its own (deck), the item the operator has scrolled the deck to and the library highlights, while the open item stays the one Next and the toolbar act on (scrolledTo) and editors.',
  detections: 'Verses the transcript raised (the Detected panel), newest first, each with its version; heldBack marks a chapter heard without its verse, which Auto live leaves for the operator.',
  notes: 'AI notes from the sermon (the notes panel), newest first.',
  requests: 'Requests from the room the app heard, and what it did.',
  updates: 'Whether an update is available, downloading or ready.'
}

export const MAIN_SCOPES: Record<string, string> = {
  library: 'Folders and playlists with counts, and how many items and Recovery entries.',
  items: 'Library items (query, folderId, playlistId, kind, offset, limit).',
  item: 'One item (id) with its slides; slide (index) for one slide’s layers, background and actions; full for stored JSON.',
  playlists: 'Playlists (running orders), each with its playlist folder.',
  playlistFolders: 'Playlist folders, with what each holds.',
  playlist: 'One playlist (id): its entries in order, headings included.',
  folders: 'Library folders.',
  recovery: 'Deleted items, playlists and schedules that can be restored.',
  templates: 'Text import templates.',
  search: 'Search the library (query).',
  props: 'Props with their layers.',
  prop: 'One prop (id) with its layers; full for stored JSON.',
  messages: 'Messages, their words, fill-ins and themes.',
  message_themes: 'Message themes with their layers.',
  message_theme: 'One message theme (id).',
  macros: 'Macros with their actions, and the collections they are in, in order.',
  themes: 'Themes by category, with their text boxes; Scripture and AI notes hold the ones made for verses and AI notes. A screen or a look can also have no theme for its slides: As designed, slides as they were made.',
  theme: 'One theme (id).',
  stage_layouts: 'Stage layouts with their objects.',
  stage_layout: 'One stage layout (id).',
  outputs: 'The screens: role, theme (As designed when it has none), the themes verses and AI notes are set in with the boxes that take them, stage layout, what a live screen shows, colour, layers, monitor.',
  looks: 'Saved looks: each audience screen’s layers, theme (As designed is none: slides as they were made) and the themes verses and AI notes are set in, and which one is live.',
  displays: 'Monitors connected.',
  program: 'What is on the screens now: slide or verse, media, video input, props, messages, the audio playing, blackout, stage message.',
  inputs: 'Video inputs (cameras and capture cards the screens show live) and audio inputs, from Settings → Inputs; read scope "devices" lists what is plugged in.',
  timer: 'Every timer, with where it stands, the session running on it and what it does by itself; and the loaded schedule, with the timer it runs on and its current session.',
  schedules: 'Schedules (orders of service).',
  schedule: 'One schedule (id) with its sessions.',
  director: 'Whether the app is running the service, where it is, and the presentation or playlist each session follows.',
  translations: 'Installed Bible translations, the one in use and the starred ones.',
  catalog: 'Translations that can be installed or bought.',
  verses: 'The words of a passage (ref, translation).',
  chapter: 'A whole chapter (ref, translation).',
  compare: 'One passage in several translations (ref, query: "KJV,NIV").',
  transcription: 'Transcription status and its settings.',
  speech_models: 'Speech models: installed, recommended, in use.',
  speech_engine: 'The local speech engine and graphics hardware.',
  transcripts: 'Past transcripts.',
  transcript: 'A transcript’s lines, verses and notes (id; the live one when left out).',
  live: 'The Live page: the stream and the recording, the switcher (this computer or an ATEM) with its sources, program and preview, transition, keys, media players, super source, audio mixer, cameras, outputs and macros, and automatic switching with its rules and what it sees.',
  media: 'Media files (query, kind, folderId for a shelf, offset, limit).',
  media_shelves: 'Media shelves.',
  settings: 'Settings with what each means (section: transcription, bible, ai, display, songs, props, voice, recovery, integrations, recorder (the recording), stream (the rest of the Live page), inputs, network, features, midi, hotkeys, account, ui).',
  account: 'Sign-in, plan and usage, and the plans there are.',
  ai: 'AI providers: which are connected and the one in use.',
  server: 'The local server: running, its links.',
  network_peers: 'Other AutoSermon computers on the network.',
  midi: 'MIDI bindings and settings.',
  hotkeys: 'Keyboard shortcuts.',
  permissions: 'Microphone, camera and network permission.',
  app: 'Version, platform, disk space, and whether PowerPoint is on this computer.',
  attachments: 'Files attached in this conversation.',
  attachment_text: 'The words of an attached text file (id).',
  undo: 'What undo_last can put back, newest last.'
}

const MAX_LIMIT = 100

const page = <T>(list: T[], p: ReadParams, fallback = 25): { total: number; offset: number; entries: T[] } => {
  const offset = Math.max(0, Math.floor(p.offset ?? 0))
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(p.limit ?? fallback)))
  return { total: list.length, offset, entries: list.slice(offset, offset + limit) }
}

const matches = (name: string, query?: string): boolean => !query || folded(name).includes(folded(query.trim()))

const words = (text: string, max = 160): string => (text.length > max ? `${text.slice(0, max)}…` : text)

/** The theme a screen (or a look's screen) sets verses in, and the boxes that take the verse and the reference. */
const versesIn = (themes: readonly Theme[], fallback: string | null, own: string | null, boxes: VerseBoxes | null | undefined): Record<string, unknown> => {
  const theme = scriptureThemeOf(themes, own, fallback)
  const { verse, reference } = verseBoxesIn(theme, boxes)
  return { themeId: theme.id, theme: theme.name, ...(own ? {} : { fromDefault: true }), verseBox: verse.name, referenceBox: reference === null ? null : (reference?.name ?? 'under the verse') }
}

/** The same for AI notes: the note's box and its label's. */
const notesIn = (themes: readonly Theme[], fallback: string | null, own: string | null, boxes: NoteBoxes | null | undefined): Record<string, unknown> => {
  const theme = notesThemeOf(themes, own, fallback)
  const { note, label } = noteBoxesIn(theme, boxes)
  return { themeId: theme.id, theme: theme.name, ...(own ? {} : { fromDefault: true }), noteBox: note.name, labelBox: label?.name ?? null }
}

/** The size of what has one of its own; 1920×1080 goes unsaid. */
const ownSize = (page: { size?: SlideCanvas | null }): { size?: SlideCanvas } => (page.size ? { size: page.size } : {})

const slideBrief = (slide: Slide, index: number): Record<string, unknown> => ({
  index,
  id: slide.id,
  ...(slide.title ? { title: slide.title } : {}),
  ...(slide.group ? { group: slide.group } : {}),
  words: words(slideWords(slide)),
  layers: slide.layers.length,
  background: slide.background.type,
  ...(slide.actions?.length ? { actions: slide.actions.length } : {}),
  ...(slide.disabled ? { disabled: true } : {}),
  // A Go to next time of its own; null stays up. Without one it has the item's.
  ...(slide.goToNext !== undefined ? { goToNextSeconds: slide.goToNext } : {})
})

const slideDetail = (slide: Slide, full: boolean): Record<string, unknown> =>
  full
    ? (slide as unknown as Record<string, unknown>)
    : {
        id: slide.id,
        kind: slide.kind,
        ...ownSize(slide),
        ...(slide.title ? { title: slide.title } : {}),
        ...(slide.group ? { group: slide.group } : {}),
        background: slide.background,
        layers: slide.layers.map((l: Layer) => layerSummary(l)),
        transition: slide.transition,
        ...(slide.notes ? { notes: words(slide.notes, 400) } : {}),
        ...(slide.actions?.length ? { actions: slide.actions } : {}),
        ...(slide.disabled ? { disabled: true } : {}),
        ...(slide.goToNext !== undefined ? { goToNextSeconds: slide.goToNext } : {})
      }

const contentBrief = (content: ProgramContent | null | undefined, itemName: (id: string) => string | undefined): Record<string, unknown> | null => {
  if (!content) return null
  switch (content.type) {
    case 'slide':
      return { type: 'slide', itemId: content.itemId, item: itemName(content.itemId), slide: content.slideIndex, words: words(slideWords(content.slide)) }
    case 'scripture':
      return { type: 'scripture', ref: content.ref, translation: content.translation }
    case 'note':
      return { type: 'note', text: words(content.note.text) }
    default:
      return { type: content.type, text: words(content.text) }
  }
}

/** Answers one main-process scope. */
export const readScope = async (p: ReadParams, env: ActionEnv): Promise<unknown> => {
  const { ctx } = env
  const lib = ctx.services.library
  switch (p.scope) {
    case 'library': {
      const parts = await ctx.invoke('library:parts', ['folders', 'playlists', 'items', 'trash'], null)
      const items = parts.items ?? []
      return {
        items: items.length,
        recovery: parts.deleted?.length ?? 0,
        folders: (parts.folders ?? []).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, items: items.filter((i) => i.folderId === f.id).length })),
        playlists: (parts.playlists ?? []).map((pl) => ({ id: pl.id, name: pl.name, entries: pl.itemIds.length, ...(pl.date ? { date: pl.date } : {}) }))
      }
    }
    case 'items': {
      let items = await R.allItems(env)
      if (p.playlistId) {
        const pl = await R.playlist(env, p.playlistId)
        const byId = new Map(items.map((i) => [i.id, i]))
        items = pl.itemIds.map((id) => byId.get(id)).filter((i): i is NonNullable<typeof i> => Boolean(i))
      }
      if (p.folderId) {
        const folder = await R.folder(env, p.folderId)
        items = items.filter((i) => i.folderId === folder.id)
      }
      if (p.kind) items = items.filter((i) => i.kind === p.kind)
      items = items.filter((i) => matches(i.name, p.query))
      const folders = new Map((await R.folders(env)).map((f) => [f.id, f.name]))
      const paged = page(items, p, 40)
      return { ...paged, entries: paged.entries.map((i) => ({ id: i.id, name: i.name, kind: i.kind, slides: i.slides.length, folder: i.folderId ? folders.get(i.folderId) ?? null : null })) }
    }
    case 'item': {
      const item = await R.item(env, p.id)
      if (p.slide !== undefined) {
        const index = R.slideIndex(item, p.slide)
        return { itemId: item.id, name: item.name, slide: index, ...slideDetail(item.slides[index], p.full === true) }
      }
      if (p.full) return item
      const playlists = (await R.playlists(env)).filter((pl) => pl.itemIds.includes(item.id)).map((pl) => ({ id: pl.id, name: pl.name }))
      const folder = item.folderId ? (await R.folders(env)).find((f) => f.id === item.folderId) : undefined
      const paged = page(item.slides.map(slideBrief), p, 60)
      return {
        id: item.id,
        name: item.name,
        kind: item.kind,
        folder: folder ? { id: folder.id, name: folder.name } : null,
        themeId: item.themeId ?? null,
        size: itemSize(item),
        ...(item.goToNext ? { goToNext: item.goToNext } : {}),
        ...(item.artist ? { artist: item.artist } : {}),
        playlists,
        ...(item.arrangement ? { arrangement: item.arrangement.map((sid) => item.slides.findIndex((s) => s.id === sid)) } : {}),
        slides: paged.entries,
        slideCount: item.slides.length
      }
    }
    case 'playlists':
      return page((await R.playlists(env)).filter((pl) => matches(pl.name, p.query)), p, 50).entries.map((pl) => ({ id: pl.id, name: pl.name, entries: pl.itemIds.length, ...(pl.date ? { date: pl.date } : {}), ...(pl.folderId ? { folderId: pl.folderId } : {}) }))
    case 'playlistFolders': {
      const folders = await R.playlistFolders(env)
      const lists = await R.playlists(env)
      return folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, playlists: lists.filter((pl) => pl.folderId === f.id).map((pl) => pl.name) }))
    }
    case 'playlist': {
      const pl = await R.playlist(env, p.id)
      const headings = new Map((pl.separators ?? []).map((s) => [s.id, s.name]))
      return {
        id: pl.id,
        name: pl.name,
        ...(pl.date ? { date: pl.date } : {}),
        entries: pl.itemIds.map((entry, at) => {
          if (headings.has(entry)) return { at, headingId: entry, heading: headings.get(entry) }
          const item = lib?.getItem(entry)
          return item ? { at, itemId: item.id, name: item.name, kind: item.kind, slides: item.slides.length } : { at, itemId: entry, missing: true }
        })
      }
    }
    case 'folders':
      return (await R.folders(env)).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId }))
    case 'recovery':
      return ((await ctx.invoke('library:parts', ['trash'], null)).deleted ?? []).map((d) => ({ id: d.id, kind: d.kind, name: d.name, deletedAt: new Date(d.deletedAt).toISOString() }))
    case 'templates':
      return (await R.templates(env)).map((t) => ({ id: t.id, name: t.name, processing: t.processing, simpleSplit: t.simpleSplit, ...(t.processing === 'ai' ? { aiPrompt: words(t.aiPrompt) } : {}) }))
    case 'search': {
      if (!p.query) throw new ActionError('search needs a query.')
      return (await ctx.invoke('library:search', p.query)).slice(0, 30)
    }
    case 'props':
      return (await R.props(env)).filter((x) => matches(x.name, p.query)).map((x) => ({ id: x.id, name: x.name, ...ownSize(x.slide), layers: x.slide.layers.map((l) => ({ id: l.id, kind: l.kind, name: l.name, ...(l.kind === 'text' ? { text: words(l.text, 80), ...(l.scroll?.enabled ? { scrolling: true } : {}) } : {}), ...(l.kind === 'image' ? { assetId: l.assetId } : {}) })) }))
    case 'prop': {
      const prop = await R.prop(env, p.id)
      return p.full ? prop : { id: prop.id, name: prop.name, size: sizeOf(prop.slide), background: prop.slide.background, layers: prop.slide.layers.map(layerSummary) }
    }
    case 'messages':
      return (await R.messages(env)).map((m) => ({ id: m.id, name: m.name, text: m.text, fields: messageFields(m.text), themeId: m.themeId, dismiss: m.dismiss, ...(m.phonePage ? { phonePage: true } : {}) }))
    case 'message_themes':
      return (await R.messageThemes(env)).map((t) => ({ id: t.id, name: t.name, ...ownSize(t.slide), textLayerId: t.textLayerId, layers: t.slide.layers.map((l) => ({ id: l.id, kind: l.kind, name: l.name })) }))
    case 'macros': {
      const [macros, collections, names] = await Promise.all([R.macros(env), R.macroCollections(env), actionNamesFor(env)])
      return {
        macros: macros
          .filter((m) => matches(m.name, p.query))
          .map((m) => ({ id: m.id, name: m.name, color: m.color, icon: m.icon, ...(m.startup ? { startup: true } : {}), actions: m.actions.map((x, i) => `${i + 1}. ${describeSlideAction(x, names)}`) })),
        collections: collections.map((c) => ({ id: c.id, name: c.name, macroIds: c.macroIds }))
      }
    }
    case 'message_theme': {
      const t = await R.messageTheme(env, p.id)
      return p.full ? t : { id: t.id, name: t.name, size: sizeOf(t.slide), textLayerId: t.textLayerId, background: t.slide.background, layers: t.slide.layers.map(layerSummary) }
    }
    case 'themes': {
      const def = ctx.settings().ui.defaultThemeId
      const display = ctx.settings().display
      const [all, categories] = await Promise.all([R.themes(env), R.themeCategories(env)])
      const brief = (t: Theme): Record<string, unknown> => ({
        id: t.id,
        name: t.name,
        ...(t.system ? { builtIn: true } : {}),
        ...(t.active ? {} : { hidden: true }),
        ...(t.id === def ? { defaultForNewItems: true } : {}),
        ...(t.id === display.scriptureLayoutId ? { defaultForVerses: true } : {}),
        ...(t.id === display.notesLayoutId ? { defaultForNotes: true } : {}),
        ...ownSize(t),
        background: t.background.type === 'solid' || t.background.type === 'gradient' ? t.background.value : t.background.type,
        text: { fontFamily: t.textStyle.fontFamily, color: t.textStyle.color, fontSize: t.textStyle.fontSize, align: t.textStyle.align },
        ...(t.textName ? { textName: t.textName } : {}),
        ...(t.textHidden ? { textHidden: true } : {}),
        ...(t.textRemoved ? { mainTextBoxDeleted: true } : {}),
        ...(t.textRect ? { textRect: t.textRect } : {}),
        ...(t.textOpacity !== undefined ? { textOpacity: t.textOpacity } : {}),
        ...(t.textRotation !== undefined ? { textRotation: t.textRotation } : {}),
        ...(t.textEntrance ? { textEntrance: t.textEntrance } : {}),
        ...(t.textMotion ? { textMotion: t.textMotion } : {}),
        ...(t.textSlots?.length ? { textBoxes: t.textSlots.map((s) => s.name) } : {}),
        ...(t.next ? { thenThemeId: t.next.themeId, thenAfter: t.next.after } : {}),
        ...(t.move ? { move: t.move } : {}),
        layers: t.layers.length
      })
      // As every theme menu lists them: the categories, then the themes in each.
      return themesByCategory(all, categories).map(({ category, themes }) => ({
        categoryId: category.id,
        category: category.name,
        ...(category.system ? { deletable: false } : {}),
        themes: themes.map(brief)
      }))
    }
    case 'theme': {
      const t = await R.theme(env, p.id)
      if (p.full) return t
      return { ...t, size: sizeOf(t), category: R.categoryName(t, await R.themeCategories(env)), layers: t.layers.map(layerSummary) }
    }
    case 'stage_layouts':
      return (await R.stageLayouts(env)).map((l) => ({ id: l.id, name: l.name, ...(l.system ? { builtIn: true } : {}), ...ownSize(l), background: l.background, objects: l.objects.map((o) => ({ id: o.id, kind: o.kind, rect: o.rect, ...(o.text ? { text: o.text } : {}) })) }))
    case 'stage_layout': {
      const l = await R.stageLayout(env, p.id)
      return { ...l, size: sizeOf(l) }
    }
    case 'live': {
      const [st, recording] = await Promise.all([ctx.invoke('stream:state'), ctx.invoke('recorder:status')])
      const s = ctx.settings().stream
      const r = ctx.settings().recorder
      const v = st.switcher
      const atem = s.switcher === 'atem'
      const every = [...v.sources, ...v.keySources, ...v.outSources]
      const name = (k: string | null): string | null => (k ? sourceName(k, every) : null)
      const seconds = (ms: number): number => +(ms / 1000).toFixed(2)
      const t = v.transition
      return {
        stream: {
          status: atem && s.sender === 'atem' ? (v.streaming?.state ?? 'idle') : st.status,
          ...(st.error ? { error: st.error } : {}),
          health: st.health,
          destination: s.service === 'youtube' ? 'YouTube' : s.serverUrl || 'custom server (not set)',
          streamKey: s.hasKey ? '(set)' : '(not set: the operator types it in Settings › Live)',
          sentBy: atem && s.sender === 'atem' ? 'the ATEM' : 'this computer',
          quality: `${s.resolution} ${s.fps} fps ${s.videoKbps} kbit/s`,
          encoder: st.ffmpeg.state
        },
        recording: {
          state: recording.video.state,
          seconds: recording.video.elapsed,
          file: recording.video.file,
          ...(recording.audio.file ? { audioFile: recording.audio.file } : {}),
          recordedBy: atem && r.where === 'atem' ? 'the ATEM' : 'this computer',
          megabitsASecond: r.videoBitrate / 1_000_000,
          audioOnlyToo: r.audioOnlyEnabled,
          diskFreeGB: Math.round(recording.diskFree / 1024 ** 3),
          ...(v.recording ? { atem: v.recording } : {})
        },
        switcher: {
          is: atem ? 'ATEM' : 'this computer',
          ...(atem ? { status: v.status, address: v.address, ...(v.error ? { error: v.error } : {}), model: v.model, firmware: v.firmware } : {}),
          sources: v.sources.map((x) => ({ key: x.key, name: x.long, ...(x.short !== x.long ? { button: x.short } : {}), kind: x.kind, ...(st.auto.signals[x.key] ? { sees: st.auto.signals[x.key] } : {}) })),
          ...(v.keySources.length ? { keySources: v.keySources.map((x) => ({ key: x.key, name: x.long })) } : {}),
          program: name(v.program),
          preview: name(v.preview),
          transition: {
            style: t.style,
            seconds: seconds(t.rateMs),
            next: { background: t.next.background, keys: t.next.keys.flatMap((on, i) => (on ? [i + 1] : [])) },
            ...(t.active ? { faderPercent: Math.round(t.position * 100) } : {}),
            ...(t.preview ? { onPreview: true } : {}),
            ...(t.style === 'wipe' ? { wipe: { ...t.wipe, borderSource: name(t.wipe.borderSource) } } : {}),
            ...(t.style === 'dve' ? { dve: t.dve } : {}),
            ...(t.style === 'dip' ? { through: name(t.dip) } : {}),
            ...(t.style === 'sting' && t.sting ? { sting: { player: t.sting.player + 1, seconds: seconds(t.sting.durationMs), cutAt: seconds(t.sting.triggerMs), mixSeconds: seconds(t.sting.mixMs) } } : {})
          },
          fadeToBlack: { black: v.fade.black, seconds: seconds(v.fade.rateMs) },
          keys: v.keys.map((k, i) => ({ key: i + 1, onAir: k.onAir, type: k.type, source: name(k.fill), ...(k.type === 'dve' ? { box: k.dve } : k.type === 'pattern' ? { pattern: k.pattern } : k.type === 'chroma' ? { chroma: k.chroma } : { luma: k.luma, keySource: name(k.key) }) })),
          downstreamKeys: v.dsks.map((d, i) => ({ dsk: i + 1, onAir: d.onAir, tie: d.tie, source: name(d.fill), keySource: name(d.key), seconds: seconds(d.rateMs) })),
          mediaPlayers: v.players.map((m, i) => ({ player: i + 1, media: m.media, playing: m.playing, loop: m.loop })),
          ...(v.pool ? { pool: v.pool } : {}),
          colors: v.colors.map((c, i) => ({ generator: i + 1, color: c.color })),
          superSource: v.super && { background: name(v.super.background), border: v.super.border, boxes: v.super.boxes.map((b, i) => ({ box: i + 1, ...b, source: name(b.source) })) },
          audio: v.audio && { ...v.audio, channels: v.audio.channels.map(({ source, ...c }) => ({ ...c, ...(source ? { with: name(source) } : {}) })) },
          cameras: Object.entries(v.cameras).map(([key, controls]) => ({ camera: name(key), key, controls: Object.fromEntries(controls.map((c) => [c.id, c.auto ? 'auto' : `${c.text} (${c.value.toFixed(2)})`])) })),
          outputs: v.outs.map((o) => ({ id: o.id, name: o.name, shows: name(o.source) })),
          macros: v.macros.map((m, i) => ({ number: v.kind === 'atem' ? Number(m.id) + 1 : i + 1, name: m.name })),
          ...(v.macroRecording !== null ? { recordingMacro: v.macroRecording } : {}),
          ...(v.multiview ? { multiview: v.multiview.windows.map((w, i) => ({ window: i + 1, source: name(w.source) })) } : {}),
          ...(atem
            ? {
                graphics: {
                  screenId: s.atem.graphicsOutputId,
                  input: s.atem.graphicsInput,
                  cutToGraphics: s.atem.cutToGraphics,
                  keyedOnAir: s.atem.graphicsInput !== null && keyedOnAir(v, `atem:${s.atem.graphicsInput}`),
                  onAir: s.atem.graphicsInput !== null && v.program === `atem:${s.atem.graphicsInput}`
                }
              }
            : // The stream window reports each device under the name Settings shows it by: 'Name', or 'Name (2)' for the second of two.
              { devices: switcherCameras(ctx.settings().inputs.video).map((c) => ({ key: `cam:${c.id}`, name: c.name, device: c.device, ...(c.deviceIndex ? { deviceIndex: c.deviceIndex } : {}), state: st.engine.devices[c.deviceIndex ? `${c.device} (${c.deviceIndex + 1})` : c.device] ?? null })) })
        },
        auto: {
          mode: s.auto.mode,
          vision: s.auto.vision,
          lead: name(s.auto.lead),
          media: name(s.auto.media),
          minShotSeconds: s.auto.minShotSeconds,
          manualHoldSeconds: s.auto.manualHoldSeconds,
          inAuto: s.auto.transition,
          suggestion: st.auto.suggestion ? { source: name(st.auto.suggestion.source), reason: st.auto.suggestion.reason } : null,
          rules: s.auto.rules.map((x, i) => ({ number: i + 1, ...x }))
        }
      }
    }
    case 'looks': {
      const [{ looks, liveLookId }, outputs, themes] = await Promise.all([env.ctx.invoke('program:looks'), R.outputs(env), R.themes(env)])
      const display = ctx.settings().display
      const name = (list: Array<{ id: string; name: string }>, id: string | null): string | null => (id ? list.find((x) => x.id === id)?.name ?? null : null)
      return looks.map((l) => ({
        id: l.id,
        name: l.name,
        live: l.id === liveLookId,
        screens: Object.entries(l.screens).map(([outputId, s]) => ({
          outputId,
          screen: outputs.find((o) => o.id === outputId)?.name ?? null,
          layers: s.layers,
          // No theme is the Theme menu's "As designed": slides as they were made.
          themeId: s.themeId ?? null,
          theme: s.themeId ? name(themes, s.themeId) : 'As designed',
          scriptureLayoutId: s.scriptureLayoutId,
          verses: versesIn(themes, display.scriptureLayoutId, s.scriptureLayoutId, s.scriptureBoxes),
          notesLayoutId: s.notesLayoutId,
          notes: notesIn(themes, display.notesLayoutId, s.notesLayoutId, s.notesBoxes)
        }))
      }))
    }
    case 'outputs': {
      const [outputs, themes, stage] = await Promise.all([R.outputs(env), R.themes(env), R.stageLayouts(env)])
      const display = ctx.settings().display
      const name = (list: Array<{ id: string; name: string }>, id: string | null | undefined): string | null => (id ? list.find((x) => x.id === id)?.name ?? null : null)
      return outputs.map((o) => ({
        id: o.id,
        name: o.name,
        role: o.role ?? 'audience',
        enabled: o.enabled,
        windowed: o.windowed,
        displayId: o.displayId,
        size: sizeOf(o),
        ...(o.target ? { target: o.target } : {}),
        ...(isStageOutput(o)
          ? { stageLayoutId: o.stageLayoutId ?? null, stageLayout: name(stage, o.stageLayoutId ?? stage[0]?.id) }
          : isLiveOutput(o)
          ? { source: o.liveSource ?? 'program' }
          : {
              themeId: o.themeId ?? null,
              theme: o.themeId ? name(themes, o.themeId) : 'As designed',
              scriptureLayoutId: o.scriptureLayoutId,
              verses: versesIn(themes, display.scriptureLayoutId, o.scriptureLayoutId, o.scriptureBoxes),
              notesLayoutId: o.notesLayoutId,
              notes: notesIn(themes, display.notesLayoutId, o.notesLayoutId, o.notesBoxes)
            }),
        background: o.background ?? null,
        layers: o.layers
      }))
    }
    case 'displays':
      return ctx.invoke('program:displays')
    case 'program': {
      const s = await ctx.invoke('program:state')
      const itemName = (id: string): string | undefined => lib?.getItem(id)?.name
      return {
        outputOn: s.live,
        blackout: s.blackout,
        content: contentBrief(s.content, itemName),
        ...(s.nextAt ? { goesOnInSeconds: Math.max(0, Math.round((s.nextAt - Date.now()) / 1000)) } : {}),
        media: s.media
          ? {
              type: s.media.type,
              assetId: s.media.assetId ?? null,
              ...(s.media.type === 'video'
                ? {
                    // Seconds since it went up (or where it is paused); the media controls move it.
                    seconds: Math.round((typeof s.mediaPausedAt === 'number' ? s.mediaPausedAt : (Date.now() - (s.mediaAt ?? Date.now())) / 1000) * 10) / 10,
                    paused: typeof s.mediaPausedAt === 'number',
                    loop: s.media.loop !== false,
                    sound: s.media.muted === false,
                    volume: s.media.volume ?? 1
                  }
                : {})
            }
          : null,
        videoInput: s.videoInput ? { inputId: s.videoInput.inputId, name: ctx.settings().inputs?.video.find((v) => v.id === s.videoInput?.inputId)?.name ?? null } : null,
        props: s.props.map((x) => ({ id: x.id, name: x.name })),
        messages: s.messages.map((m) => ({ id: m.id, name: m.name, text: m.text })),
        audio: s.audio
          ? {
              assetId: s.audio.assetId,
              name: ctx.services.media?.get(s.audio.assetId)?.name ?? null,
              seconds: Math.round((s.audio.pausedAt ?? (Date.now() - s.audio.startedAt) / 1000) * 10) / 10,
              paused: s.audio.pausedAt !== undefined,
              volume: s.audio.volume,
              repeat: s.audio.repeat,
              queue: s.audio.queue
            }
          : null,
        stageMessage: s.stageMessage?.text ?? null,
        next: contentBrief(s.next ?? null, itemName)
      }
    }
    case 'timer': {
      const state = await ctx.invoke('timer:state')
      const loadedId = ctx.services.timer?.scheduleId() ?? null
      const loaded = loadedId ? (await R.schedules(env)).find((s) => s.id === loadedId) : undefined
      const [timers, clocks, names] = await Promise.all([R.timers(env), ctx.invoke('timers:states'), actionNamesFor(env)])
      const doing = ({ at, action }: TimerCue): Record<string, unknown> => {
        if (!action) return { atSeconds: at, nothing: true }
        if (action.kind !== 'slide') return { atSeconds: at, ...action, does: describeSlideAction({ id: '', ...action } as SlideAction, names) }
        const item = lib?.getItem(action.itemId)
        const slide = item?.slides.findIndex((s) => s.id === action.slideId) ?? -1
        return { atSeconds: at, itemId: action.itemId, item: item?.name ?? '(missing)', slide: slide < 0 ? null : slide }
      }
      return {
        timers: timers.map((t) => {
          const clock = clocks.find((c) => c.id === t.id)
          return {
            id: t.id,
            name: t.name,
            type: t.mode,
            ...(t.mode === 'countdown' ? { seconds: t.duration } : t.mode === 'countto' ? { targetTime: t.targetTime } : {}),
            allowOverrun: t.allowOverrun,
            running: clock?.running ?? false,
            reads: clock?.seconds ?? 0,
            ...(clock?.session ? { session: { id: clock.session.id, name: clock.session.name } } : {}),
            ...(clock?.pending ? { newTimeWaitsForReset: true } : {}),
            ...(t.cues.length ? { actions: t.cues.map(doing) } : {})
          }
        }),
        // The one an action that names none drives.
        mainTimerId: state.timerId ?? null,
        currentSession: state.currentSessionId ? { id: state.currentSessionId, name: state.currentSessionName } : null,
        switches: { autoPlay: state.autoPlay, useDurations: state.useDurations, triggerOnce: state.triggerOnce, overrunPolicy: state.overrunPolicy },
        loadedSchedule: loaded
          ? {
              id: loaded.id,
              name: loaded.name,
              timer: scheduleTimer(loaded, timers)?.name ?? null,
              sessions: loaded.sessions.map((s) => ({
                id: s.id,
                name: s.name,
                minutes: Math.round(s.duration / 6) / 10,
                ...(s.start ? { start: s.start } : {}),
                kind: s.kind ?? 'other',
                ...(s.triggerItemId ? { trigger: { itemId: s.triggerItemId, item: lib?.getItem(s.triggerItemId)?.name, slide: s.triggerSlideIndex ?? 0 } } : {})
              }))
            }
          : null
      }
    }
    case 'schedules': {
      const loadedId = ctx.services.timer?.scheduleId() ?? null
      return (await R.schedules(env)).map((s) => ({ id: s.id, name: s.name, sessions: s.sessions.length, minutes: Math.round(s.sessions.reduce((t, x) => t + x.duration, 0) / 60), ...(s.id === loadedId ? { loaded: true } : {}) }))
    }
    case 'schedule': {
      const [s, timers] = await Promise.all([R.schedule(env, p.id), R.timers(env)])
      return p.full ? s : { id: s.id, name: s.name, timer: scheduleTimer(s, timers)?.name ?? null, sessions: s.sessions.map((x) => ({ id: x.id, name: x.name, minutes: Math.round(x.duration / 6) / 10, ...(x.start ? { start: x.start } : {}), kind: x.kind ?? 'other', ...(x.minister ? { minister: x.minister } : {}), ...(x.triggerItemId ? { trigger: { itemId: x.triggerItemId, item: lib?.getItem(x.triggerItemId)?.name, slide: x.triggerSlideIndex ?? 0 } } : {}), ...(x.playlistId ? { playlistId: x.playlistId } : {}), ...(x.presentationId ? { presentationId: x.presentationId } : {}), ...(x.autoLive ? { autoLive: x.autoLive } : {}) })) }
    }
    case 'director': {
      // Where it is, and the sessions it runs through: go_to_segment takes an index into these, or a name.
      const state = await ctx.invoke('director:state')
      const running = state.scheduleId ? (await R.schedules(env)).find((s) => s.id === state.scheduleId) : null
      /*
       * And what each follows, which answers "why did no slide go up in the
       * sermon": the presentation or playlist linked to it, or with Follow
       * songs outside the session on, the service's list for one with neither.
       */
      const outside = ctx.settings().bible.general.followOutsideSession === true
      const lists = running ? new Map((await R.playlists(env)).map((l) => [l.id, l.name])) : new Map<string, string>()
      const follows = (x: Session): { playlist?: string; presentation?: string; fromTheService?: true } | null => {
        if (x.playlistId || x.presentationId) {
          return {
            ...(x.playlistId ? { playlist: lists.get(x.playlistId) ?? x.playlistId } : {}),
            ...(x.presentationId ? { presentation: lib?.getItem(x.presentationId)?.name ?? x.presentationId } : {})
          }
        }
        return outside && state.playlistId ? { playlist: lists.get(state.playlistId) ?? state.playlistId, fromTheService: true } : null
      }
      return {
        ...state,
        followSongsOutsideSession: outside,
        ...(running
          ? {
              items: running.sessions.map((x, index) => ({
                index,
                name: x.name,
                kind: x.kind ?? 'other',
                follows: follows(x)
              }))
            }
          : {})
      }
    }
    case 'translations': {
      const b = ctx.settings().bible
      return {
        inUse: b.defaultTranslation,
        starred: b.starred,
        installed: (await R.translations(env)).map((t) => ({ id: t.id, name: t.name, language: t.language, ...(t.licensed ? { licensed: true } : {}) }))
      }
    }
    case 'catalog': {
      const list = await ctx.invoke('bible:catalog')
      const filtered = list.filter((t) => matches(`${t.id} ${t.name}`, p.query) && (!p.kind || t.language === p.kind))
      return page(filtered.map((t) => ({ id: t.id, name: t.name, language: t.language, installed: t.installed, ...(t.store ? { store: t.store.state, ...(t.store.price !== undefined ? { price: `${(t.store.price / 100).toFixed(2)} ${t.store.currency ?? ''}`.trim() } : {}) } : { free: true }) })), p, 40)
    }
    case 'verses': {
      const ref = p.ref ?? p.query ?? p.id
      if (!ref) throw new ActionError('verses needs ref, e.g. "John 3:16".')
      const translation = p.translation ? (await R.translation(env, p.translation)).id : ctx.settings().bible.defaultTranslation
      const refs = await ctx.invoke('bible:parseRef', ref)
      if (!refs[0]) throw new ActionError(`"${ref}" is not a Bible reference.`)
      const verses = await ctx.invoke('bible:verses', translation, refs[0])
      return { ref: formatRef(refs[0]), translation, verses: verses.slice(0, 60).map((v) => ({ verse: `${v.chapter}:${v.verse}`, text: v.text })) }
    }
    case 'chapter': {
      const ref = p.ref ?? p.query ?? p.id
      if (!ref) throw new ActionError('chapter needs ref, e.g. "Psalm 23".')
      const translation = p.translation ? (await R.translation(env, p.translation)).id : ctx.settings().bible.defaultTranslation
      const refs = await ctx.invoke('bible:parseRef', ref)
      if (!refs[0]) throw new ActionError(`"${ref}" is not a Bible reference.`)
      const verses = await ctx.invoke('bible:chapter', translation, refs[0].book, refs[0].chapter)
      return { book: refs[0].book, chapter: refs[0].chapter, translation, verses: verses.slice(0, 180).map((v) => ({ verse: v.verse, text: v.text })) }
    }
    case 'compare': {
      const ref = p.ref ?? p.id
      if (!ref) throw new ActionError('compare needs ref.')
      const translations = (p.query ?? '').split(/[,\s]+/).filter(Boolean)
      const all = translations.length ? translations : (await R.translations(env)).map((t) => t.id)
      const out = await ctx.invoke('bible:compare', ref, all)
      return Object.fromEntries(Object.entries(out).map(([t, vs]) => [t, vs.map((v) => v.text).join(' ')]))
    }
    case 'transcription': {
      const t = ctx.settings().transcription
      const status = await ctx.invoke('transcribe:status')
      return { status: { state: status.state, mode: status.mode, elapsed: status.elapsed, ...(status.message ? { message: status.message } : {}), ...(status.setup ? { setup: status.setup } : {}) }, mode: t.mode, cloudProvider: t.cloudProvider, localModel: t.localModel, language: sermonLanguage(ctx.settings()), microphoneId: t.microphoneId, noiseReduction: t.noiseReduction, remoteUrl: t.remoteUrl }
    }
    case 'speech_models':
      return ctx.invoke('transcribe:localModels')
    case 'speech_engine': {
      const [engine, gpu, installable] = await Promise.all([ctx.invoke('transcribe:localEngine'), ctx.invoke('transcribe:gpu'), ctx.invoke('transcribe:engineInstallable')])
      return { engine, gpu, installable }
    }
    case 'transcripts':
      return page(await ctx.invoke('transcribe:sessions'), p, 20)
    case 'transcript': {
      const session = p.id ? await ctx.invoke('transcribe:session', p.id) : ctx.services.transcription?.currentSession() ?? null
      if (!session) throw new ActionError(p.id ? 'There is no such transcript.' : 'Nothing is being transcribed.')
      const limit = Math.min(200, p.limit ?? 40)
      return { id: session.id, title: session.title, lines: session.lines.slice(-limit).map((l) => l.text), verses: session.detections.slice(-20).map((d) => d.ref), notes: session.notes.slice(-20).map((n) => n.text) }
    }
    case 'media': {
      let list = await R.mediaList(env)
      if (p.kind) list = list.filter((m) => m.kind === p.kind)
      if (p.folderId !== undefined) {
        const shelf = p.folderId === 'unfiled' ? null : (await R.mediaShelf(env, p.folderId)).id
        list = list.filter((m) => (m.folderId ?? null) === shelf)
      }
      list = list.filter((m) => matches(m.name, p.query))
      const shelves = new Map((await R.mediaShelves(env)).map((f) => [f.id, f.name]))
      const paged = page(list, p, 40)
      return { ...paged, entries: paged.entries.map((m) => ({ assetId: m.id, name: m.name, kind: m.kind, ...(m.width ? { width: m.width, height: m.height } : {}), ...(m.duration ? { duration: Math.round(m.duration) } : {}), shelf: m.folderId ? shelves.get(m.folderId) ?? null : null, ...(m.fit ? { fit: m.fit } : {}) })) }
    }
    case 'inputs': {
      const { video, audio } = ctx.settings().inputs ?? { video: [], audio: [] }
      const sound = (id: string | null): string | null => (id ? audio.find((a) => a.id === id)?.name ?? null : null)
      return {
        video: video.map((v) => ({
          id: v.id,
          name: v.name,
          device: v.device,
          resolution: v.resolution,
          frameRate: v.frameRate,
          sound: sound(v.audioInputId),
          mirror: v.mirror,
          // As Settings → Inputs shows it: zoom 1–4, pan and tilt -100–100, Auto framing.
          ...(v.framing ? { framing: framingWords(v.framing) } : {})
        })),
        audio: audio.map((a) => ({ id: a.id, name: a.name, device: a.device }))
      }
    }
    case 'media_shelves':
      return (await R.mediaShelves(env)).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId }))
    case 'settings': {
      const all = redactSettings(ctx.settings()) as Record<string, unknown>
      const section = p.section ?? p.id
      const pick = section ? section.split('.').reduce<unknown>((at, k) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[k] : undefined), all) : null
      if (section && pick === undefined) throw new ActionError(`There is no settings section ${section}. Sections: ${Object.keys(all).join(', ')}.`)
      const prefix = section ? `${section}.` : ''
      const guide = Object.fromEntries(Object.entries(SETTINGS_GUIDE).filter(([k]) => !section || k.startsWith(prefix) || k === section).map(([k, v]) => [k, `${v.desc}${v.values ? ` [${v.values.join('|')}]` : ''}${v.min !== undefined ? ` (${v.min}–${v.max})` : ''}`]))
      const byAction = Object.fromEntries(Object.entries(SETTINGS_BY_ACTION).filter(([k]) => !section || k.startsWith(prefix) || k === section))
      if (!section) {
        return { sections: Object.keys(all).filter((k) => k !== 'version'), meanings: guide, setByAction: byAction, note: 'Read one section for its values.' }
      }
      return { section, values: pick, meanings: guide, setByAction: byAction }
    }
    case 'account': {
      const s = await ctx.invoke('account:state')
      // What is on sale now: the live list once read, else the bundled one, priced as the pricing page prices it.
      const price = (p: Plan, period: 'monthly' | 'yearly'): string => `${formatPlanPrice(monthlyFigure(p, period), p.cents.currency)} / month`
      const plans = sellablePlans(s).map((p) => ({ id: p.id, name: p.name, price: price(p, 'monthly'), ...(p.cents.yearly !== null ? { yearly: `${price(p, 'yearly')}, billed yearly` } : {}), blurb: p.blurb }))
      return { signedIn: s.signedIn, email: s.email, plan: s.plan, active: s.active, usage: s.usage, plans }
    }
    case 'ai': {
      const providers = await ctx.invoke('ai:providers')
      const a = ctx.settings().ai
      const inUse = providers.find((x) => x.id === a.defaultProvider) ?? providers.find((x) => x.configured)
      const models = inUse ? await ctx.invoke('ai:models', inUse.id).catch(() => null) : null
      return {
        defaultProvider: a.defaultProvider || null,
        providers: providers.map((x) => ({ id: x.id, name: x.name, connected: x.configured })),
        ...(models ? { modelsOf: models.id, models: models.models.filter((m) => !m.embedding).slice(0, 40).map((m) => m.id) } : {})
      }
    }
    case 'server':
      return ctx.invoke('server:status')
    case 'network_peers':
      return ctx.invoke('server:scan')
    case 'midi': {
      const m = ctx.settings().midi
      return { ...m }
    }
    case 'hotkeys':
      return ctx.settings().hotkeys
    case 'permissions':
      return ctx.invoke('system:permissions')
    case 'app': {
      const [info, disk, powerPoint] = await Promise.all([
        ctx.invoke('app:info'),
        ctx.invoke('system:disk').catch(() => null),
        ctx.invoke('doc:hasPowerPoint').catch(() => false)
      ])
      return { version: info.version, platform: info.platform, arch: info.arch, store: info.store, folders: Object.keys(info.paths), disk, powerPoint }
    }
    case 'attachments':
      return env.scope.attachments.map((a) => ({ id: a.id, name: a.name, kind: a.kind, ...(a.assetId ? { assetId: a.assetId } : {}), ...(a.width ? { width: a.width, height: a.height } : {}), ...(a.duration ? { duration: a.duration } : {}) }))
    case 'attachment_text': {
      const file = R.attachment(env, p.id)
      if (!/\.(txt|md|csv|json|srt|lrc|text|chordpro|cho|pro)$/i.test(file.name)) {
        throw new ActionError(`${file.name} is not plain text; import it with import_files instead.`)
      }
      const text = await ctx.invoke('doc:readTextFile', file.path)
      return { name: file.name, text: text.length > 12000 ? `${text.slice(0, 12000)}…` : text }
    }
    case 'undo':
      return env.undo.list().map((g) => ({ label: g.label, at: new Date(g.at).toISOString() }))
    default:
      throw new ActionError(`There is no scope "${p.scope}". Scopes: ${[...Object.keys(MAIN_SCOPES), ...Object.keys(RENDERER_SCOPES)].join(', ')}.`)
  }
}
