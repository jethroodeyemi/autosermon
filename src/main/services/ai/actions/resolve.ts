/**
 * Finding what an action names.
 *
 * The model is told to use ids from `read`, and does, mostly. When it names a
 * thing instead ("Amazing Grace"), an exact name that only one record has is
 * as good as its id — anything looser is refused with the candidates listed,
 * so it can pick rather than guess.
 *
 * Everything returned here is a copy: the library hands out its live records,
 * and an action edits what it is given.
 */
import type {
  AppTimer,
  BibleTranslation,
  Folder,
  Id,
  LibraryCollection,
  Macro,
  MacroCollection,
  MediaAsset,
  Message,
  MessageTheme,
  Output,
  Playlist,
  PlaylistFolder,
  Prop,
  Schedule,
  ServiceItem,
  StageLayout,
  TextTemplate,
  Theme,
  ThemeCategory,
  AudioInput,
  VideoInput
} from '@shared/types'
import type { LibraryParts } from '@shared/ipc'
import { NOTES_CATEGORY_ID, SCRIPTURE_CATEGORY_ID, categoryOf, withFixed } from '@shared/theme-categories'
import { SCRIPTURE_THEME_IDS } from '@shared/scripture-themes'
import { ActionError, type ActionEnv } from './types'

interface Named {
  id: Id
  name: string
}

const clone = <T>(value: T): T => structuredClone(value)

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ')

/* ---------------------------------------------- Settings → Inputs */

const INPUTS_HINT = 'read scope "inputs" lists them; add_input adds one.'
const inputsIn = (env: ActionEnv): { video: VideoInput[]; audio: AudioInput[] } => env.ctx.settings().inputs ?? { video: [], audio: [] }

export const videoInput = (env: ActionEnv, ref: unknown): VideoInput => pick(inputsIn(env).video, ref, 'video input', INPUTS_HINT)
export const audioInput = (env: ActionEnv, ref: unknown): AudioInput => pick(inputsIn(env).audio, ref, 'audio input', INPUTS_HINT)

/** A video or an audio input by id or name; a name both kinds have is not guessed between. */
export const anyInput = (env: ActionEnv, ref: unknown): { kind: 'video'; input: VideoInput } | { kind: 'audio'; input: AudioInput } => {
  const { video, audio } = inputsIn(env)
  const key = typeof ref === 'string' ? ref.trim() : ''
  const v = video.find((x) => x.id === key)
  if (v) return { kind: 'video', input: clone(v) }
  const a = audio.find((x) => x.id === key)
  if (a) return { kind: 'audio', input: clone(a) }
  const inVideo = video.filter((x) => norm(x.name) === norm(key))
  const inAudio = audio.filter((x) => norm(x.name) === norm(key))
  if (inVideo.length + inAudio.length > 1) throw new ActionError(`More than one input is called "${key}". Give the id (${INPUTS_HINT})`)
  if (inVideo[0]) return { kind: 'video', input: clone(inVideo[0]) }
  if (inAudio[0]) return { kind: 'audio', input: clone(inAudio[0]) }
  return { kind: 'video', input: videoInput(env, ref) }
}

/** One record by id, else by a name no other record has. */
export function pick<T extends Named>(list: readonly T[], ref: unknown, what: string, how = ''): T {
  const key = typeof ref === 'string' ? ref.trim() : ''
  if (!key) throw new ActionError(`Say which ${what}: give its id.`)
  const byId = list.find((entry) => entry.id === key)
  if (byId) return clone(byId)
  const named = list.filter((entry) => norm(entry.name) === norm(key))
  if (named.length === 1) return clone(named[0])
  if (named.length > 1) {
    throw new ActionError(
      `More than one ${what} is called "${key}": ${named
        .slice(0, 8)
        .map((n) => `${n.name} (${n.id})`)
        .join(', ')}. Give the id.`
    )
  }
  const near = list.filter((entry) => norm(entry.name).includes(norm(key))).slice(0, 8)
  throw new ActionError(
    `There is no ${what} "${key}".` +
      (near.length ? ` Close: ${near.map((n) => `${n.name} (${n.id})`).join(', ')}.` : '') +
      (how ? ` ${how}` : '')
  )
}

const parts = async (env: ActionEnv, collections: LibraryCollection[]): Promise<LibraryParts> =>
  env.ctx.invoke('library:parts', collections, null)

export const allItems = async (env: ActionEnv): Promise<ServiceItem[]> => (await parts(env, ['items'])).items ?? []

export const item = async (env: ActionEnv, ref: unknown): Promise<ServiceItem> => {
  const key = typeof ref === 'string' ? ref.trim() : ''
  const direct = key ? env.ctx.services.library?.getItem(key) : undefined
  if (direct) return clone(direct)
  return pick(await allItems(env), ref, 'library item', 'Find it with read scope "items" (query by name).')
}

export const playlists = async (env: ActionEnv): Promise<Playlist[]> => (await parts(env, ['playlists'])).playlists ?? []
export const playlistFolders = async (env: ActionEnv): Promise<PlaylistFolder[]> => (await parts(env, ['playlistFolders'])).playlistFolders ?? []
// Two years of Sundays each have a January: a name both folders have is refused, not the first one taken.
export const playlistFolder = async (env: ActionEnv, ref: unknown): Promise<PlaylistFolder> =>
  pick(await playlistFolders(env), ref, 'playlist folder', 'read scope "playlistFolders" lists them.')
export const playlist = async (env: ActionEnv, ref: unknown): Promise<Playlist> =>
  pick(await playlists(env), ref, 'playlist', 'read scope "playlists" lists them.')

export const folders = async (env: ActionEnv): Promise<Folder[]> => (await parts(env, ['folders'])).folders ?? []
export const folder = async (env: ActionEnv, ref: unknown): Promise<Folder> =>
  pick(await folders(env), ref, 'folder', 'read scope "folders" lists them.')

export const themes = async (env: ActionEnv): Promise<Theme[]> => (await parts(env, ['themes'])).themes ?? []

/** The categories themes are filed in, System and My themes always among them. */
export const themeCategories = async (env: ActionEnv): Promise<ThemeCategory[]> => withFixed((await parts(env, ['themeCategories'])).themeCategories ?? [])
export const themeCategory = async (env: ActionEnv, ref: unknown): Promise<ThemeCategory> =>
  pick(await themeCategories(env), ref, 'theme category', 'read scope "themes" lists them.')

/** The name of the category a theme is in. */
export const categoryName = (theme: Theme, categories: readonly ThemeCategory[]): string => {
  const id = categoryOf(theme, categories)
  return categories.find((c) => c.id === id)?.name ?? id
}

/** What a theme is for: slides, verses or AI notes. */
export type ThemeUse = 'slides' | 'scripture' | 'notes'

/**
 * What a theme is for, by where it is filed: verses (Scripture), AI notes (AI
 * notes), or slides (any other category). One that ships for verses or notes
 * is still for them when filed elsewhere, or when its category is deleted.
 */
export const themeUse = (theme: Theme, categories: readonly ThemeCategory[]): ThemeUse => {
  const category = categoryOf(theme, categories)
  if (category === SCRIPTURE_CATEGORY_ID) return 'scripture'
  if (category === NOTES_CATEGORY_ID) return 'notes'
  if (SCRIPTURE_THEME_IDS.has(theme.id)) return theme.id.startsWith('layout-notes') ? 'notes' : 'scripture'
  return 'slides'
}

const THEME_WHAT: Record<ThemeUse, string> = { slides: 'theme', scripture: 'scripture theme', notes: 'AI notes theme' }

/**
 * A theme by id or name. Themes of several uses share names ("Lower third"
 * is a theme for slides, one for verses and one for AI notes): where the call
 * says what the theme is for (`use`), a name they share is the one for that
 * when only one of them is. Any other name several themes have, or one an
 * edit names, is refused with where each is filed, so the model picks by id.
 */
export const theme = async (env: ActionEnv, ref: unknown, use?: ThemeUse): Promise<Theme> => {
  const list = await themes(env)
  const key = typeof ref === 'string' ? ref.trim() : ''
  const named = !key || list.some((t) => t.id === key) ? [] : list.filter((t) => norm(t.name) === norm(key))
  const what = use ? THEME_WHAT[use] : 'theme'
  if (named.length > 1) {
    const categories = await themeCategories(env)
    const forUse = use ? named.filter((t) => themeUse(t, categories) === use) : []
    if (forUse.length === 1) return clone(forUse[0])
    throw new ActionError(
      `More than one ${what} is called "${key}": ${named
        .slice(0, 8)
        .map((t) => `${t.name} in ${categoryName(t, categories)} (${t.id})`)
        .join(', ')}. Give the id.`
    )
  }
  return pick(list, ref, what, 'read scope "themes" lists them.')
}

/** The theme a screen sets verses (or AI notes) in: any theme, the one filed for them when a name is shared. */
export const verseTheme = (env: ActionEnv, ref: unknown, target: 'scripture' | 'notes' = 'scripture'): Promise<Theme> => theme(env, ref, target)

export const templates = async (env: ActionEnv): Promise<TextTemplate[]> => (await parts(env, ['templates'])).templates ?? []
export const template = async (env: ActionEnv, ref: unknown): Promise<TextTemplate> =>
  pick(await templates(env), ref, 'text import template', 'read scope "templates" lists them.')

export const schedules = async (env: ActionEnv): Promise<Schedule[]> => (await parts(env, ['schedules'])).schedules ?? []
export const schedule = async (env: ActionEnv, ref: unknown): Promise<Schedule> =>
  pick(await schedules(env), ref, 'schedule', 'read scope "schedules" lists them.')

export const props = async (env: ActionEnv): Promise<Prop[]> => (await parts(env, ['props'])).props ?? []
export const prop = async (env: ActionEnv, ref: unknown): Promise<Prop> =>
  pick(await props(env), ref, 'prop', 'read scope "props" lists them.')

export const macros = async (env: ActionEnv): Promise<Macro[]> => (await parts(env, ['macros'])).macros ?? []
export const macro = async (env: ActionEnv, ref: unknown): Promise<Macro> => pick(await macros(env), ref, 'macro', 'read scope "macros" lists them.')
export const macroCollections = async (env: ActionEnv): Promise<MacroCollection[]> => (await parts(env, ['macroCollections'])).macroCollections ?? []
export const macroCollection = async (env: ActionEnv, ref: unknown): Promise<MacroCollection> =>
  pick(await macroCollections(env), ref, 'macro collection', 'read scope "macros" lists them.')

/** The timers, the Session timer among them while it has not been deleted. */
export const timers = async (env: ActionEnv): Promise<AppTimer[]> => (await parts(env, ['timers'])).timers ?? []
export const timer = async (env: ActionEnv, ref: unknown): Promise<AppTimer> => pick(await timers(env), ref, 'timer', 'read scope "timer" lists them.')

export const messages = async (env: ActionEnv): Promise<Message[]> => (await parts(env, ['messages'])).messages ?? []
export const message = async (env: ActionEnv, ref: unknown): Promise<Message> =>
  pick(await messages(env), ref, 'message', 'read scope "messages" lists them.')

export const messageThemes = async (env: ActionEnv): Promise<MessageTheme[]> =>
  (await parts(env, ['messageThemes'])).messageThemes ?? []
export const messageTheme = async (env: ActionEnv, ref: unknown): Promise<MessageTheme> =>
  pick(await messageThemes(env), ref, 'message theme', 'read scope "message_themes" lists them.')

export const stageLayouts = async (env: ActionEnv): Promise<StageLayout[]> =>
  (await parts(env, ['stageLayouts'])).stageLayouts ?? []
export const stageLayout = async (env: ActionEnv, ref: unknown): Promise<StageLayout> =>
  pick(await stageLayouts(env), ref, 'stage layout', 'read scope "stage_layouts" lists them.')

export const outputs = async (env: ActionEnv): Promise<Output[]> => env.ctx.invoke('program:outputs')
export const output = async (env: ActionEnv, ref: unknown): Promise<Output> =>
  pick(await outputs(env), ref, 'screen', 'read scope "outputs" lists them.')

export const mediaList = async (env: ActionEnv): Promise<MediaAsset[]> => env.ctx.invoke('media:list')
export const media = async (env: ActionEnv, ref: unknown): Promise<MediaAsset> => {
  const key = typeof ref === 'string' ? ref.trim() : ''
  // An attachment's id is as good as the asset it was imported as.
  const attached = env.scope.attachments.find((a) => a.id === key && a.assetId)
  const direct = env.ctx.services.media?.get(attached?.assetId ?? key)
  if (direct) return clone(direct)
  return pick(await mediaList(env), ref, 'media file', 'read scope "media" lists them; attached files have an assetId.')
}

export const mediaShelves = async (env: ActionEnv): Promise<Folder[]> => (await parts(env, ['media'])).mediaFolders ?? []
export const mediaShelf = async (env: ActionEnv, ref: unknown): Promise<Folder> =>
  pick(await mediaShelves(env), ref, 'media shelf', 'read scope "media_shelves" lists them.')

export const translations = async (env: ActionEnv): Promise<BibleTranslation[]> => env.ctx.invoke('bible:translations')
/** An installed translation by its abbreviation or name; a missing one says which are installed. */
export const translation = async (env: ActionEnv, ref: unknown): Promise<BibleTranslation> => {
  const installed = await translations(env)
  const key = typeof ref === 'string' ? ref.trim() : ''
  const found =
    installed.find((t) => t.id.toUpperCase() === key.toUpperCase()) ??
    installed.find((t) => norm(t.name) === norm(key))
  if (found) return found
  throw new ActionError(
    `${key || 'That translation'} is not installed. Installed: ${installed.map((t) => `${t.id} (${t.name})`).join(', ')}. ` +
      'read scope "catalog" lists the ones that can be installed.'
  )
}

/** A file attached in this conversation. */
export const attachment = (env: ActionEnv, ref: unknown): ActionEnv['scope']['attachments'][number] => {
  const key = typeof ref === 'string' ? ref.trim() : ''
  const found = env.scope.attachments.find((a) => a.id === key || a.name === key || (a.assetId && a.assetId === key))
  if (found) return found
  const held = env.scope.attachments.map((a) => `${a.name} (${a.id})`).join(', ')
  throw new ActionError(held ? `No attachment "${key}". Attached: ${held}.` : 'Nothing is attached. Ask the operator to attach the file.')
}

/** A slide index into an item, 0-based, checked. */
export const slideIndex = (item: ServiceItem, index: unknown): number => {
  const n = typeof index === 'number' ? index : Number(index)
  if (!Number.isInteger(n) || n < 0 || n >= item.slides.length) {
    throw new ActionError(
      item.slides.length
        ? `"${item.name}" has slides 0 to ${item.slides.length - 1} (0-based); ${String(index)} is not one of them.`
        : `"${item.name}" has no slides yet.`
    )
  }
  return n
}
