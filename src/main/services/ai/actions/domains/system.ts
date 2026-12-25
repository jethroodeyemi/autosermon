/**
 * The rest of the app: settings, import and export, backup and restore,
 * ProPresenter, the local server and sync, MIDI and hotkeys, the account,
 * updates and the app itself, navigation, and the assistant's own undo.
 */
import { tr, trn } from '../../../../../shared/i18n'
import { DEFAULT_HOTKEYS, makeId } from '@shared/defaults'
import { clashName, hotkeyClash, isTypingChord, NEEDS_MODIFIER, normaliseChord, type KeyPlatform } from '@shared/keyClash'
import type { AutoSermonDocKind, MidiAction, MidiBinding, Slide } from '@shared/types'
import { newSlideTheme, themeNewSlides } from '@shared/theming'
import { checkPeer } from '@shared/sync-peers'
import { POWERPOINT_IMPORTS, isPowerPointImport } from '@shared/import-files'
import { DEVICE_INDEXES, INTERNAL_SETTINGS, SECRET_SETTINGS, SETTINGS_BY_ACTION, SETTINGS_GUIDE } from '../settings-guide'
import { kindForFile } from '../../../formats'
import { saidWhere, saidWhich } from '../said'
import { codeWord, andList, defaultTheme, link, openItem, q, remember, saveItem } from '../helpers'
import * as R from '../resolve'
import { anyValue, bool, id, int, list, nullable, object, oneOf, opt, str } from '../schema'
import { restoreGroup } from '../undo'
import { ActionError, NeedsAnswer, type ActionEnv, type ActionSpec } from '../types'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const valueAt = (root: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), root)

/** Dotted keys nested into one patch. */
const nestAll = (pairs: ReadonlyArray<readonly [string, unknown]>): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const [path, value] of pairs) {
    const keys = path.split('.')
    let at = out
    for (const key of keys.slice(0, -1)) at = (isRecord(at[key]) ? at[key] : (at[key] = {})) as Record<string, unknown>
    at[keys[keys.length - 1]] = value
  }
  return out
}

const INDEX_KEYS = new Set(Object.values(DEVICE_INDEXES))

/** A setting's value; a device index left out is the first device, 0. */
const settingAt = (root: unknown, path: string): unknown => {
  const value = valueAt(root, path)
  return value === undefined && INDEX_KEYS.has(path) ? 0 : value
}

const SETTINGS_PAGES = ['account', 'version', 'transcription', 'bible', 'ai', 'display', 'inputs', 'themes', 'songs', 'recovery', 'templates', 'integrations', 'live', 'network', 'midi', 'hotkeys'] as const

/** A refusal that sends the operator to type a secret where it belongs. */
const secretRefusal = (page: string, what: string): ActionError =>
  new ActionError(`SECRET: ${what} is typed by the operator in Settings, never through the assistant. Open it for them with open_settings {page: "${page}"} and tell them to enter it there.`)

/** Checks one setting change against the guide and the value it replaces. */
export const checkSetting = (env: ActionEnv, path: string, raw: unknown): unknown => {
  if (!/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/.test(path)) throw new ActionError('path must be a dotted settings key such as "ui.theme".')
  const secret = SECRET_SETTINGS.find((s) => s.pattern.test(path))
  if (secret) throw secretRefusal(secret.page, secret.what)
  if (INTERNAL_SETTINGS.some((p) => p.test(path))) throw new ActionError(`${path} is kept by the app itself.`)
  const viaAction = Object.entries(SETTINGS_BY_ACTION).find(([key]) => path === key || path.startsWith(`${key}.`))
  if (viaAction) throw new ActionError(`${path} is set with ${viaAction[1]}, which checks what it names.`)
  // Absent until a second device of the same name is chosen, so it has no current value to check against.
  const named = Object.keys(DEVICE_INDEXES).find((key) => DEVICE_INDEXES[key] === path)
  if (named) {
    const device = valueAt(env.ctx.settings(), named)
    if (typeof device !== 'string' || !device) throw new ActionError(`Choose ${named} first: ${path} says which of the devices with that name it is.`)
    const index = typeof raw === 'string' && raw.trim() ? Number(raw) : raw
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > 63) {
      throw new ActionError(`${path} takes a whole number: 0 for the first device called ${q(device)}, 1 for the second.`)
    }
    return index
  }
  const current = valueAt(env.ctx.settings(), path)
  if (current === undefined) {
    const section = path.split('.').slice(0, -1).join('.')
    const near = Object.keys(SETTINGS_GUIDE).filter((k) => k.startsWith(section)).slice(0, 20)
    throw new ActionError(`There is no setting ${path}.${near.length ? ` Settings near it: ${near.join(', ')}.` : ' read scope "settings" lists them.'}`)
  }
  if (isRecord(current)) throw new ActionError(`${path} is a section; set one of its keys (read scope "settings" with section "${path}").`)
  const guide = SETTINGS_GUIDE[path]
  let value = raw
  // A JSON literal sent as a string: "true", "12", '["KJV"]'.
  if (typeof raw === 'string' && typeof current !== 'string') {
    try {
      value = JSON.parse(raw) as unknown
    } catch {
      value = raw
    }
  }
  if (typeof current === 'number' && typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) value = Number(value)
  if (guide?.values && guide.values.every((v) => /^\d+$/.test(v)) && typeof value === 'string') value = Number(value)
  const kind = (v: unknown): string => (Array.isArray(v) ? 'list' : v === null ? 'null' : typeof v)
  const nullableKey = current === null || /Id$/.test(path)
  if (kind(value) !== kind(current) && !(nullableKey && (value === null || typeof value === 'string')) && !(current === null)) {
    throw new ActionError(`${path} takes ${kind(current) === 'list' ? 'a list' : `a ${kind(current)}`}; got ${kind(value)}.`)
  }
  if (guide?.values && !guide.values.includes(String(value))) throw new ActionError(`${path} must be one of ${guide.values.map((v) => `"${v}"`).join(', ')}.`)
  if (typeof value === 'number') {
    if (guide?.min !== undefined && value < guide.min) throw new ActionError(`${path} must be at least ${guide.min}.`)
    if (guide?.max !== undefined && value > guide.max) throw new ActionError(`${path} must be at most ${guide.max}.`)
  }
  if (guide?.items && Array.isArray(value)) {
    const bad = value.filter((v) => !guide.items?.includes(String(v)))
    if (bad.length) throw new ActionError(`${path} takes only ${guide.items.join(', ')}; not ${bad.join(', ')}.`)
  }
  return value
}

// Scripture and AI notes layouts are themes since 1.0.14, exported as themes.
const DOC_KINDS: AutoSermonDocKind[] = ['item', 'service', 'theme', 'template', 'schedule']

const exportedFile = (env: ActionEnv, res: { canceled: boolean; path: string | null }) => {
  if (res.canceled || !res.path) return { summary: tr('Export canceled') }
  env.scope.files.add(res.path)
  return { summary: tr('Saved {path}', { path: res.path }), data: { path: res.path }, link: link(tr('Show in folder'), { kind: 'file', path: res.path }) }
}

const attachedFiles = (env: ActionEnv, refs: unknown): Array<{ name: string; path: string }> =>
  (Array.isArray(refs) ? refs : refs === undefined ? [] : [refs]).map((ref) => R.attachment(env, ref))

const attachedPaths = (env: ActionEnv, refs: unknown): string[] => attachedFiles(env, refs).map((f) => f.path)

/**
 * Where an import goes is the operator's to say: a new item, in which folder,
 * or into an item that exists. Unless the call says (folderId, even null, or
 * itemId), it answers with that question and the folders and items to offer —
 * not a failure to route around. AutoSermon's own files keep the places they
 * carry, and are not asked about.
 */
const askWhereItGoes = async (env: ActionEnv, action: string, a: Record<string, unknown>, fileNames: string[]): Promise<void> => {
  if (fileNames.length && fileNames.every((name) => kindForFile(name) !== null)) return
  const folders = await R.folders(env)
  const given = a.itemId !== undefined || Object.prototype.hasOwnProperty.call(a, 'folderId')
  // A place in the call is the operator's when they spoke of one; one the model chose alone is not.
  if (given && (env.said === undefined || saidWhere(env.said, [...folders.map((f) => f.name), ...(await R.allItems(env)).map((i) => i.name)]))) return
  const words = fileNames
    .join(' ')
    .replace(/\.[a-z0-9]+(?=\s|$)/gi, ' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2)
  const items = (await R.allItems(env)).filter((i) => i.slides.length > 0)
  const named = items.filter((i) => words.some((w) => i.name.toLowerCase().includes(w)))
  const candidates = (named.length ? named : items.filter((i) => i.kind === 'presentation')).slice(0, 5)
  const what = fileNames.length ? andList(fileNames.map(q)) : 'what they pick'
  throw new NeedsAnswer(
    `The operator has to say where it goes. Ask them in ONE short question, offering the folders and items listed; do not choose for them (a place they have not spoken of does not count). ` +
      `Then call ${action} again with folderId (a folder's id, or null for no folder) for a new item, or itemId to add the slides to that item.`,
    [
      {
        about: 'where',
        subject: fileNames.join(', ') || undefined,
        question: `Should ${what} come in as a new item (in which folder?), or be added to an existing item?`,
        options: [
          ...folders.slice(0, 12).map((f) => ({ newItemIn: f.name, folderId: f.id })),
          { newItemIn: 'no folder', folderId: null },
          ...candidates.map((i) => ({ addTo: i.name, itemId: i.id, slides: i.slides.length }))
        ]
      }
    ]
  )
}

const MIDI_ACTIONS: MidiAction[] = ['nextSlide', 'prevSlide', 'clearOutput', 'clearSlideLayer', 'clearMediaLayer', 'clearPropsLayer', 'clearMessagesLayer', 'clearVideoInputLayer', 'clearAudioLayer', 'timerStart', 'timerPause', 'timerReset', 'stageGoNext', 'toggleTranscription']

const SCREENS = ['service', 'verses', 'timer', 'live', 'settings'] as const

export const systemActions: ActionSpec[] = [
  /* ------------------------------------------------------------ settings */
  {
    name: 'set_setting',
    domain: 'settings',
    summary: 'Change one setting by its key (read scope "settings" shows them with their meaning).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    notes: 'path is a dotted key such as "ui.theme", "appLanguage" (the language of the app itself: "system", "en", "es"…; it takes a restart) or "bible.general.autoLiveKinds"; value is the new value (true, 12, "dark", ["verse"]). Secrets are refused: open their Settings page instead.',
    args: object({ path: str('Dotted settings key.'), value: anyValue('The new value.') }),
    async run(a, env) {
      const path = String(a.path).trim()
      const value = checkSetting(env, path, a.value)
      const settings = env.ctx.settings()
      const before = settingAt(settings, path)
      const keys = [path]
      // Another device is the first of its name: which of two identical ones the old one was does not carry over.
      const index = DEVICE_INDEXES[path]
      if (index && value !== before) keys.push(index)
      const values: Record<string, unknown> = { [path]: value, ...(index ? { [index]: 0 } : {}) }
      remember(env, 'settings', path, nestAll(keys.map((k) => [k, settingAt(settings, k)] as const)))
      await env.ctx.invoke('settings:patch', nestAll(keys.map((k) => [k, values[k]] as const)) as never)
      const after = settingAt(env.ctx.settings(), path)
      const page = SETTINGS_GUIDE[path]?.page ?? path.split('.')[0]
      return {
        summary: tr('Set {path} to {value}', { path, value: JSON.stringify(after) }),
        data: { path, value: after, was: before },
        link:
          page === 'rail:props'
            ? link(tr('Props'), { kind: 'rail', tab: 'props' })
            : page === 'rail:messages'
              ? link(tr('Messages'), { kind: 'rail', tab: 'messages' })
              : link(tr('Settings'), { kind: 'settings', page: SETTINGS_PAGES.includes(page as never) ? page : 'account' })
      }
    }
  },
  {
    name: 'remove_ai_key',
    domain: 'settings',
    summary: 'Forget a stored AI provider key (a new one is typed in Settings › AI providers).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['settings:clearSecret'],
    args: object({ provider: oneOf(['openai', 'anthropic', 'gemini', 'groq'], 'Which provider’s key.') }),
    describeCall: async (a) => tr('Forget the stored {name} key on this computer', { name: String(a.provider) }),
    async run(a, env) {
      await env.ctx.invoke('settings:clearSecret', a.provider as 'openai')
      return { summary: tr('Forgot the {provider} key', { provider: String(a.provider) }), link: link(tr('AI providers'), { kind: 'settings', page: 'ai' }) }
    }
  },
  {
    name: 'test_ai_provider',
    domain: 'settings',
    summary: 'Check that an AI provider answers with the key stored for it.',
    risk: 'read',
    runs: 'main',
    ipc: ['ai:testProvider'],
    args: object({ provider: oneOf(['cloud', 'openai', 'anthropic', 'gemini', 'groq', 'ollama'], 'Which provider.') }),
    async run(a, env) {
      const res = await env.ctx.invoke('ai:testProvider', a.provider as 'openai')
      if (!res.ok) throw new ActionError(res.error ?? 'It did not answer.')
      return { summary: tr('{provider} answered with {models} models', { provider: String(a.provider), models: res.models }) }
    }
  },
  {
    name: 'reset_settings',
    domain: 'settings',
    summary: 'Put every setting back to its default (the library is untouched).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['settings:reset'],
    args: object({}),
    describeCall: async () => tr('Put every setting back to its default; the library, media and keys are kept'),
    async run(_a, env) {
      remember(env, 'settings', '*', JSON.parse(JSON.stringify({ ...env.ctx.settings(), version: undefined, panels: undefined })))
      await env.ctx.invoke('settings:reset')
      return { summary: tr('Reset every setting to its default') }
    }
  },
  {
    name: 'export_settings',
    domain: 'settings',
    summary: 'Save the settings to a file.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:export'],
    args: object({}),
    async run(_a, env) {
      return exportedFile(env, await env.ctx.invoke('settings:export'))
    }
  },
  {
    name: 'import_settings',
    domain: 'settings',
    summary: 'Replace the settings with ones from a file (attached, or picked by the operator).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['settings:import'],
    args: object({ attachmentId: opt(str('The attached settings file; the operator picks one when left out.')) }),
    describeCall: async () => tr('Replace the settings with the ones in the file'),
    async run(a, env) {
      const path = a.attachmentId ? R.attachment(env, a.attachmentId).path : undefined
      const res = await env.ctx.invoke('settings:import', path)
      if (!res.ok) throw new ActionError(res.error ?? 'The settings could not be imported.')
      return { summary: tr('Imported the settings') }
    }
  },

  /* ---------------------------------------------------------------- data */
  {
    name: 'backup',
    domain: 'data',
    summary: 'Back up the whole library, media and settings to one file; without the media files it is a few megabytes, for a computer that already has them.',
    risk: 'change',
    runs: 'main',
    ipc: ['doc:backup'],
    notes: 'The operator chooses where in the save dialog that opens.',
    args: object({ media: opt(bool('Include the media files (on unless false). Off still lists them, so a restore names any the other computer lacks.')) }),
    async run(a, env) {
      return exportedFile(env, await env.ctx.invoke('doc:backup', { media: a.media !== false }))
    }
  },
  {
    name: 'restore_backup',
    domain: 'data',
    summary: 'Restore a backup (attached, or picked by the operator); the library is replaced by the backup’s.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['doc:restore'],
    args: object({ attachmentId: opt(str('The attached .asbak file; the operator picks one when left out.')) }),
    describeCall: async () => tr('Restore the backup: the library and settings are replaced by the ones in the file'),
    async run(a, env) {
      const path = a.attachmentId ? R.attachment(env, a.attachmentId).path : undefined
      const res = await env.ctx.invoke('doc:restore', path)
      if (!res.ok) throw new ActionError(res.error ?? 'The backup could not be restored.')
      return { summary: tr('Restored the backup') }
    }
  },
  {
    name: 'export',
    domain: 'data',
    summary: 'Save an item, a service (playlist with its items), a theme, templates or a schedule as an AutoSermon file to share.',
    risk: 'change',
    runs: 'main',
    ipc: ['doc:export'],
    args: object({ kind: oneOf(DOC_KINDS, 'What to export.'), ids: list(str('Id.'), 'What to export (one, except templates and items; several items are saved one file each, into a folder).') }),
    async run(a, env) {
      const kind = a.kind as AutoSermonDocKind
      const resolved: string[] = []
      for (const ref of a.ids as unknown[]) {
        if (kind === 'item') resolved.push((await R.item(env, ref)).id)
        else if (kind === 'service') resolved.push((await R.playlist(env, ref)).id)
        else if (kind === 'theme') resolved.push((await R.theme(env, ref)).id)
        else if (kind === 'template') resolved.push((await R.template(env, ref)).id)
        else resolved.push((await R.schedule(env, ref)).id)
      }
      // Several items go one file each into the folder the operator picks, and the path is that folder.
      return exportedFile(env, await env.ctx.invoke('doc:export', kind, resolved))
    }
  },
  {
    name: 'export_slide_images',
    domain: 'data',
    summary: 'Save every slide of an item as a picture.',
    risk: 'change',
    runs: 'main',
    ipc: ['doc:exportSlideImages'],
    args: object({ itemId: id('Item') }),
    async run(a, env) {
      const item = await R.item(env, a.itemId)
      return exportedFile(env, await env.ctx.invoke('doc:exportSlideImages', item.id))
    }
  },
  {
    name: 'import_files',
    domain: 'data',
    summary: 'Import documents into the library: AutoSermon files, PowerPoint, ProPresenter, Word, PDF, text, lyrics (attached, or picked by the operator).',
    risk: 'change',
    runs: 'main',
    ipc: ['doc:import', 'library:saveItem', 'library:deleteItem', 'library:purgeDeleted'],
    notes:
      'Where a presentation or document goes is the operator’s to say: folderId puts the new item in that folder (null: no folder); itemId adds its slides to an existing item instead. ' +
      'With neither, the action answers needsAnswer with the folders and items to offer. AutoSermon files keep their own places. ' +
      'powerPoint is how a PowerPoint comes in: images is each slide as a picture, exactly as PowerPoint shows it (needs PowerPoint on this computer, which read scope app tells); slides is text, pictures and shapes that can be changed here; text is the words in the default theme. Left out, the way last chosen.',
    args: object({
      attachmentIds: opt(list(str('Attachment id.'), 'Attached files; the operator picks when left out.')),
      folderId: opt(nullable(id('Library folder for the new item; null: none'))),
      itemId: opt(id('An existing item to add the slides to, instead of a new item')),
      playlistId: opt(id('Playlist to add the new items to')),
      powerPoint: opt(oneOf(POWERPOINT_IMPORTS, 'How a PowerPoint comes in.'))
    }),
    async run(a, env) {
      const files = attachedFiles(env, a.attachmentIds)
      await askWhereItGoes(env, 'import_files', a, files.map((f) => f.name))
      const target = a.itemId ? await R.item(env, a.itemId) : null
      const folder = a.folderId ? await R.folder(env, a.folderId) : null
      // Made in the folder asked for; with none, or into an item, filed by kind.
      const into = {
        ...(folder && !target ? { folderId: folder.id } : {}),
        ...(isPowerPointImport(a.powerPoint) ? { powerPoint: a.powerPoint } : {})
      }
      const res = await env.ctx.invoke('doc:import', files.length ? files.map((f) => f.path) : undefined, into)
      if (!res.ok) throw new ActionError(res.error ?? 'Nothing could be imported.')
      if (target && res.created.items.length) {
        // Into an item that exists: its slides gain the imported ones, and the item the import made goes for good.
        const slides: Slide[] = []
        for (const made of res.created.items) slides.push(...(env.ctx.services.library?.getItem(made)?.slides ?? []))
        const saved = await saveItem(env, { ...target, slides: [...target.slides, ...slides] }, target)
        for (const made of res.created.items) {
          await env.ctx.invoke('library:deleteItem', made)
          await env.ctx.invoke('library:purgeDeleted', made)
        }
        return { summary: trn(slides.length, 'Added {n} imported slide to {name}', 'Added {n} imported slides to {name}', { name: q(saved.name) }), data: { itemId: saved.id, added: slides.length, total: saved.slides.length }, link: openItem(saved.id, target.slides.length) }
      }
      for (const itemId of res.created.items) env.undo.remember({ kind: 'item', id: itemId, before: null })
      if (a.playlistId && res.created.items.length) {
        const pl = await R.playlist(env, a.playlistId)
        remember(env, 'playlist', pl.id, pl)
        await env.ctx.invoke('library:savePlaylist', { ...pl, itemIds: [...pl.itemIds, ...res.created.items], updatedAt: Date.now() })
      }
      const items: Array<{ itemId: string; name: string; slides: number; folderId: string | null }> = []
      for (const itemId of res.created.items.slice(0, 10)) {
        const item = env.ctx.services.library?.getItem(itemId)
        if (item) items.push({ itemId, name: item.name, slides: item.slides.length, folderId: item.folderId ?? null })
      }
      return {
        summary: [
          folder
            ? trn(res.created.items.length, 'Imported {n} item into {folder}', 'Imported {n} items into {folder}', { folder: q(folder.name) })
            : trn(res.created.items.length, 'Imported {n} item', 'Imported {n} items'),
          res.created.playlists.length ? trn(res.created.playlists.length, '{n} playlist', '{n} playlists') : '',
          res.created.themes.length ? trn(res.created.themes.length, '{n} theme', '{n} themes') : '',
          res.created.schedules.length ? trn(res.created.schedules.length, '{n} schedule', '{n} schedules') : ''
        ]
          .filter(Boolean)
          .join(', '),
        data: { created: res.created, items },
        ...(res.created.items[0] ? { link: openItem(res.created.items[0]) } : {})
      }
    }
  },
  {
    name: 'import_service_documents',
    domain: 'data',
    summary: 'Build a whole service from the documents a church sends before it: the run sheet and the song sheets together (a schedule and a playlist).',
    risk: 'change',
    runs: 'main',
    ipc: ['service:import'],
    args: object({ attachmentIds: list(str('Attachment id.'), 'The attached documents.', { minItems: 1 }), linesPerSlide: opt(int('Lyric lines per slide.', { minimum: 1, maximum: 12 })) }),
    async run(a, env) {
      const res = await env.ctx.invoke('service:import', attachedPaths(env, a.attachmentIds), typeof a.linesPerSlide === 'number' ? { linesPerSlide: a.linesPerSlide } : undefined)
      if (!res.ok) throw new ActionError(res.warnings.join(' ') || 'The service could not be read from those documents.')
      return { summary: tr('Built the service: {n} items, {n2} schedule(s), {n3} playlist(s)', { n: res.created.items.length, n2: res.created.schedules.length, n3: res.created.playlists.length }), data: { created: res.created, warnings: res.warnings } }
    }
  },
  {
    name: 'import_text',
    domain: 'data',
    summary: 'Turn pasted words into slides, through a text import template or by lines (Import text), as a new item or added to one.',
    risk: 'change',
    runs: 'main',
    ipc: ['doc:importText', 'library:saveItem'],
    notes: 'Where the slides go is the operator’s to say: itemId adds them to that item; folderId (null: no folder) makes a new item there. With neither, it answers needsAnswer with the choices. With no templateId, linesPerSlide is Lines per slide (lyrics: 2); left out, a slide runs to the next blank line.',
    args: object({
      text: str('The words.'),
      templateId: opt(id('Text import template (read scope "templates")')),
      linesPerSlide: opt(int('Lines per slide, with no template.', { minimum: 1, maximum: 12 })),
      itemId: opt(id('Item to add the slides to')),
      folderId: opt(nullable(id('Folder for the new item; null: none'))),
      name: opt(str('Name of the new item, when no itemId.'))
    }),
    async run(a, env) {
      await askWhereItGoes(env, 'import_text', a, typeof a.name === 'string' && a.name.trim() ? [a.name.trim()] : [])
      const templateId = a.templateId ? (await R.template(env, a.templateId)).id : null
      const lines = !templateId && typeof a.linesPerSlide === 'number' ? { linesPerSlide: a.linesPerSlide } : undefined
      const { slides } = await env.ctx.invoke('doc:importText', String(a.text), templateId, null, lines)
      if (!slides.length) throw new ActionError('No slides came out of that text.')
      if (a.itemId) {
        const before = await R.item(env, a.itemId)
        const theme = newSlideTheme(before.themeId, env.ctx.settings().ui.defaultThemeId, (id) => env.ctx.services.library?.getTheme(id))
        const saved = await saveItem(env, { ...before, slides: [...before.slides, ...themeNewSlides(slides as Slide[], theme)] }, before)
        return { summary: tr('Added {n} slides to {name}', { n: slides.length, name: q(saved.name) }), data: { itemId: saved.id }, link: openItem(saved.id) }
      }
      const theme = defaultTheme(env)
      const now = Date.now()
      const saved = await saveItem(
        env,
        { id: makeId(), kind: 'presentation', name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : 'Imported text', color: '#8b9cf5', slides: themeNewSlides(slides, theme), tags: [], arrangement: null, folderId: a.folderId ? (await R.folder(env, a.folderId)).id : null, themeId: theme?.id ?? null, createdAt: now, updatedAt: now },
        null
      )
      return { summary: tr('Made {name} with {n} slides', { name: q(saved.name), n: slides.length }), data: { itemId: saved.id }, link: openItem(saved.id) }
    }
  },
  {
    name: 'scan_propresenter',
    domain: 'data',
    summary: 'Look at a ProPresenter workspace: its libraries, media folders and playlists (the operator picks the folder when no path is given).',
    risk: 'read',
    runs: 'main',
    ipc: ['propresenter:scan', 'propresenter:pickWorkspace'],
    args: object({ path: opt(str('The workspace folder, as the operator typed it.')) }),
    async run(a, env) {
      const scan = typeof a.path === 'string' && a.path.trim() ? await env.ctx.invoke('propresenter:scan', a.path.trim()) : await env.ctx.invoke('propresenter:pickWorkspace')
      if (!scan) return { summary: tr('No folder was chosen') }
      if (!scan.ok) throw new ActionError(scan.reason ?? 'That folder is not a ProPresenter workspace.')
      return { summary: tr('Found {n} libraries, {n2} media folders and {n3} playlists', { n: scan.libraries.length, n2: scan.mediaFolders.length, n3: scan.playlists.length }), data: { path: scan.path, libraries: scan.libraries, mediaFolders: scan.mediaFolders, playlists: scan.playlists } }
    }
  },
  {
    name: 'import_propresenter',
    domain: 'data',
    summary: 'Import chosen libraries, media folders and playlists from a ProPresenter workspace (scan it first). Safe to run again.',
    risk: 'change',
    runs: 'renderer',
    ipc: ['propresenter:sync', 'propresenter:scan'],
    store: ['runProPresenterSync'],
    notes:
      'Each ProPresenter library comes in as a folder of the same name (one that exists is added to), its media folders into the media library, its playlists as playlists. ' +
      'Which of them come in is the operator’s to say: with none named, the action answers needsAnswer with what the workspace holds.',
    args: object({ path: str('The workspace path from scan_propresenter.'), libraries: opt(list(str('Library name.'), 'Libraries to import.')), mediaFolders: opt(list(str('Media folder name.'), 'Media folders to import.')), playlists: opt(bool('Import its playlists too.')) }),
    async prepare(a, env) {
      const scan = await env.ctx.invoke('propresenter:scan', String(a.path))
      if (!scan.ok) throw new ActionError(scan.reason ?? 'That folder is not a ProPresenter workspace.')
      const libraries = Array.isArray(a.libraries) ? a.libraries.map(String) : []
      const mediaFolders = Array.isArray(a.mediaFolders) ? a.mediaFolders.map(String) : []
      const given = libraries.length > 0 || mediaFolders.length > 0 || a.playlists !== undefined
      // A choice in the call is the operator's when they named what to bring in, or said all of it.
      const theirs = env.said === undefined || saidWhich(env.said, [...scan.libraries.map((l) => l.name), ...scan.mediaFolders.map((m) => m.name), ...(scan.playlists.length ? ['playlist'] : [])])
      if (!given || !theirs) {
        const folders = await R.folders(env)
        const into = (name: string): string => (folders.some((f) => f.name.toLowerCase() === name.toLowerCase()) ? `the folder ${q(name)} (it exists)` : `a new folder ${q(name)}`)
        throw new NeedsAnswer(
          'The operator has to say what comes in, and so where it goes. Ask them in ONE short question, offering the libraries, media folders and playlists listed; do not choose for them. ' +
            'Then call import_propresenter again with libraries, mediaFolders and playlists (true or false) as they said.',
          [
            {
              about: 'where',
              subject: scan.path,
              question: 'Which ProPresenter libraries should come in (each into a folder of its name), which media folders, and its playlists too?',
              options: [
                ...scan.libraries.map((l) => ({ library: l.name, presentations: l.presentations, into: into(l.name) })),
                ...scan.mediaFolders.map((m) => ({ mediaFolder: m.name, files: m.media, into: 'the media library' })),
                ...(scan.playlists.length ? [{ playlists: scan.playlists.length, into: 'playlists' }] : [])
              ]
            }
          ]
        )
      }
      const unknownLib = libraries.filter((l) => !scan.libraries.some((x) => x.name === l))
      const unknownMedia = mediaFolders.filter((m) => !scan.mediaFolders.some((x) => x.name === m))
      if (unknownLib.length || unknownMedia.length) {
        throw new ActionError(
          `${[...unknownLib, ...unknownMedia].map(q).join(', ')} ${unknownLib.length + unknownMedia.length === 1 ? 'is' : 'are'} not in that workspace. Libraries: ${scan.libraries.map((l) => l.name).join(', ') || 'none'}; media folders: ${scan.mediaFolders.map((m) => m.name).join(', ') || 'none'}.`
        )
      }
      return { ...a, path: scan.path, libraries, mediaFolders, playlists: a.playlists === true }
    }
  },
  {
    name: 'cancel_propresenter_import',
    domain: 'data',
    summary: 'Stop a running ProPresenter import (what is in stays).',
    risk: 'change',
    runs: 'main',
    ipc: ['propresenter:cancelSync'],
    store: ['cancelProPresenterSync'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('propresenter:cancelSync')
      return { summary: tr('Stopped the ProPresenter import') }
    }
  },

  /* ------------------------------------------------------------- network */
  {
    name: 'start_server',
    domain: 'network',
    summary: 'Start the local server: the web display, the phone remote, the media upload page, sync and the API.',
    risk: 'change',
    runs: 'main',
    ipc: ['server:start'],
    store: ['refreshServer'],
    args: object({}),
    async run(_a, env) {
      const s = await env.ctx.invoke('server:start')
      // A failed start is answered with the stopped status, not an error.
      if (!s.running) throw new ActionError(`The local server did not start: ${s.startError ?? `could not listen on port ${s.port}.`} The operator has seen this on screen.`)
      return { summary: s.url ? tr('Started the local server at {url}', { url: s.url }) : tr('Started the local server at port {port}', { port: s.port }), data: { url: s.url, displayUrl: s.displayUrl, remoteUrl: s.remoteUrl, mediaUrl: s.mediaUrl }, link: link(tr('Network'), { kind: 'settings', page: 'network' }) }
    }
  },
  {
    name: 'stop_server',
    domain: 'network',
    summary: 'Stop the local server, which switches the web display off too.',
    risk: 'change',
    runs: 'main',
    ipc: ['server:stop', 'settings:patch'],
    args: object({}),
    async run(_a, env) {
      const web = (await env.ctx.invoke('settings:get')).display.web.enabled
      if (web) await env.ctx.invoke('settings:patch', { display: { web: { enabled: false } } })
      await env.ctx.invoke('server:stop')
      return { summary: web ? tr('Stopped the local server and switched the web display off') : tr('Stopped the local server') }
    }
  },
  {
    name: 'copy_link',
    domain: 'network',
    summary: 'Copy a link to the clipboard: the web display, the phone remote, the media upload page or the API.',
    risk: 'change',
    runs: 'main',
    ipc: ['server:status', 'system:clipboardWrite'],
    args: object({ which: oneOf(['display', 'remote', 'media', 'api', 'server'], 'Which link.') }),
    async run(a, env) {
      const s = await env.ctx.invoke('server:status')
      if (!s.running) throw new ActionError('The local server is not running; start_server first.')
      const url = ({ display: s.displayUrl, remote: s.remoteUrl, media: s.mediaUrl, api: s.apiUrl, server: s.url } as Record<string, string | null>)[String(a.which)]
      if (!url) throw new ActionError(`There is no ${String(a.which)} link right now.`)
      await env.ctx.invoke('system:clipboardWrite', url)
      return { summary: tr('Copied {url}', { url }), data: { url } }
    }
  },
  {
    name: 'set_sync',
    domain: 'network',
    summary: 'Keep other AutoSermons in step: the sync mode and the other computers’ addresses.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ mode: oneOf(['off', 'master', 'slave', 'peer'], 'off, master (others follow this one), slave (this one follows), peer.'), peers: opt(list(str('Address.'), 'The other computers.')) }),
    async run(a, env) {
      const n = env.ctx.settings().network
      // Each address is read the way the Network page reads one: a host, a good port; a repeat is dropped.
      let peers: string[] | undefined
      if (Array.isArray(a.peers)) {
        peers = []
        for (const typed of a.peers.map(String)) {
          const check = checkPeer(typed, peers, n.port)
          if (!check.ok && check.why === 'duplicate') continue
          if (!check.ok) throw new ActionError(`"${typed.trim()}": ${check.reason.toLowerCase()}.`)
          peers.push(check.entry)
        }
      }
      remember(env, 'settings', 'network.sync', { network: { syncMode: n.syncMode, syncPeers: n.syncPeers } })
      await env.ctx.invoke('settings:patch', { network: { syncMode: a.mode as never, ...(peers ? { syncPeers: peers } : {}) } })
      return { summary: tr('Sync is {mode}', { mode: codeWord(a.mode) }), link: link(tr('Network'), { kind: 'settings', page: 'network' }) }
    }
  },

  /* ---------------------------------------------------------------- midi */
  {
    name: 'add_midi_binding',
    domain: 'midi',
    summary: 'Make a MIDI note or controller do an action (next slide, clear, timer…).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({
      kind: oneOf(['note', 'cc'], 'A note-on, or a control change.'),
      number: int('Note or controller number, 0–127.', { minimum: 0, maximum: 127 }),
      channel: opt(int('1–16, or 0 for any channel (default).', { minimum: 0, maximum: 16 })),
      action: oneOf(MIDI_ACTIONS, 'What it does.')
    }),
    async run(a, env) {
      const bindings = env.ctx.settings().midi.bindings
      const made: MidiBinding = { id: makeId(), kind: a.kind as 'note' | 'cc', channel: typeof a.channel === 'number' ? a.channel : 0, number: Number(a.number), action: a.action as MidiAction }
      remember(env, 'settings', 'midi.bindings', { midi: { bindings } })
      await env.ctx.invoke('settings:patch', { midi: { bindings: [...bindings, made] } })
      return { summary: tr('MIDI {kind} {number} now does {action}', { kind: made.kind, number: made.number, action: made.action }), data: { bindingId: made.id }, link: link('MIDI', { kind: 'settings', page: 'midi' }) }
    }
  },
  {
    name: 'remove_midi_binding',
    domain: 'midi',
    summary: 'Remove a MIDI binding.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ bindingId: str('Binding id from read scope "midi".') }),
    loses(a, env) {
      const binding = env.ctx.settings().midi.bindings.find((b) => b.id === a.bindingId)
      return binding ? [tr('Remove the MIDI binding: {binding} → {action}', { binding: `${binding.kind} ${binding.number}`, action: binding.action })] : []
    },
    async run(a, env) {
      const bindings = env.ctx.settings().midi.bindings
      if (!bindings.some((b) => b.id === a.bindingId)) throw new ActionError(`There is no MIDI binding ${String(a.bindingId)}.`)
      remember(env, 'settings', 'midi.bindings', { midi: { bindings } })
      await env.ctx.invoke('settings:patch', { midi: { bindings: bindings.filter((b) => b.id !== a.bindingId) } })
      return { summary: tr('Removed the MIDI binding') }
    }
  },
  {
    name: 'set_hotkey',
    domain: 'midi',
    summary: 'Change a keyboard shortcut, or turn it on or off.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    notes: 'key is a chord like "Shift+B", "Mod+K" (Mod is Ctrl, or Cmd on a Mac), "Space", "F5"; "" clears it.',
    args: object({ action: oneOf(Object.keys(DEFAULT_HOTKEYS), 'Which shortcut.'), key: opt(str('The chord.')), enabled: opt(bool('On or off.')) }),
    async run(a, env) {
      const hotkeys = env.ctx.settings().hotkeys
      const action = String(a.action)
      const current = hotkeys[action] ?? DEFAULT_HOTKEYS[action]
      const next = { ...current }
      if (typeof a.key === 'string') {
        const given = a.key.trim()
        if (given && !/^((Mod|Ctrl|Shift|Alt|Meta|Cmd)\+)*([A-Za-z0-9]|F[1-9]|F1[0-2]|Space|Backspace|Enter|Escape|Tab|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Delete|[,./;'[\]\\=`-])$/.test(given)) {
          throw new ActionError('key must be a chord like "Shift+B", "Mod+K", "Space" or "F5".')
        }
        // Written as the Hotkeys page writes it, or the key press would never match it.
        next.key = given ? normaliseChord(given) : ''
      }
      if (typeof a.enabled === 'boolean') next.enabled = a.enabled
      // What the page refuses: a key that another shortcut, a menu or a song section has, and a typing key for Find Slide or Settings.
      if (next.enabled && next.key) {
        if (NEEDS_MODIFIER.includes(action) && isTypingChord(next.key)) {
          throw new ActionError(`${action} needs Ctrl, Alt or a function key, as in "Mod+K".`)
        }
        const settings = env.ctx.settings()
        const clash = hotkeyClash(action, next.key, { hotkeys, songs: settings.songs }, process.platform as KeyPlatform)
        if (clash) {
          throw new ActionError(`${next.key} is already the shortcut for ${clashName(clash, (id) => id)}.`)
        }
      }
      remember(env, 'settings', `hotkeys.${action}`, { hotkeys: { [action]: current } })
      await env.ctx.invoke('settings:patch', { hotkeys: { [action]: next } })
      return { summary: next.enabled && next.key ? tr('{action} is {key}', { action, key: next.key }) : tr('{action} is off', { action }), link: link(tr('Hotkeys'), { kind: 'settings', page: 'hotkeys' }) }
    }
  },

  /* ------------------------------------------------------------- account */
  {
    name: 'sign_in',
    domain: 'account',
    summary: 'Open Settings › Account for the operator to sign in (they type their email and password there).',
    risk: 'change',
    runs: 'renderer',
    store: ['setSettingsPage'],
    args: object({})
  },
  {
    name: 'sign_out',
    domain: 'account',
    summary: 'Sign this computer out of the AutoSermon account.',
    risk: 'change',
    confirm: true,
    runs: 'main',
    ipc: ['account:signOut'],
    args: object({}),
    describeCall: async () => tr('Sign this computer out of the AutoSermon account (AutoSermon Cloud stops until it signs in again)'),
    async run(_a, env) {
      await env.ctx.invoke('account:signOut')
      return { summary: tr('Signed this computer out') }
    }
  },
  {
    name: 'refresh_account',
    domain: 'account',
    summary: 'Re-read the plan and usage from the account.',
    risk: 'read',
    runs: 'main',
    ipc: ['account:refresh'],
    store: ['refreshAccount'],
    args: object({}),
    async run(_a, env) {
      const s = await env.ctx.invoke('account:refresh')
      return { summary: s.signedIn ? s.email ? tr('Signed in as {email} on {plan}', { email: s.email, plan: s.plan }) : tr('Signed in on {plan}', { plan: s.plan }) : tr('Not signed in'), data: { signedIn: s.signedIn, plan: s.plan, active: s.active, usage: s.usage } }
    }
  },
  {
    name: 'open_workspace',
    domain: 'account',
    summary: 'Open the account’s workspace in the browser (overview, billing, downloads).',
    risk: 'external',
    runs: 'main',
    ipc: ['account:openWorkspace'],
    args: object({ page: opt(oneOf(['overview', 'billing', 'download'], 'Which page.')) }),
    async run(a, env) {
      await env.ctx.invoke('account:openWorkspace', (a.page as 'overview' | 'billing' | 'download' | undefined) ?? 'overview')
      return { summary: tr('Opened the workspace in the browser') }
    }
  },
  {
    name: 'open_billing',
    domain: 'account',
    summary: 'Open the billing portal (change or cancel the plan) in the browser. Nothing is paid here.',
    risk: 'external',
    runs: 'main',
    ipc: ['account:billingPortal', 'app:openExternal'],
    args: object({}),
    async run(_a, env) {
      const { url } = await env.ctx.invoke('account:billingPortal')
      await env.ctx.invoke('app:openExternal', url)
      return { summary: tr('Opened the billing portal in the browser') }
    }
  },
  {
    name: 'upgrade_plan',
    domain: 'account',
    summary: 'Open checkout for a plan in the browser. The operator pays there; nothing is bought here.',
    risk: 'external',
    runs: 'main',
    ipc: ['account:checkout', 'app:openExternal'],
    args: object({ plan: str('Plan id (read scope "account" lists the plans).') }),
    async run(a, env) {
      const { url } = await env.ctx.invoke('account:checkout', String(a.plan))
      await env.ctx.invoke('app:openExternal', url)
      return { summary: tr('Opened checkout for {plan} in the browser', { plan: String(a.plan) }), data: { note: 'Nothing is bought until the operator pays in the browser.' } }
    }
  },
  {
    name: 'rename_device',
    domain: 'account',
    summary: 'Rename this computer (here and in the workspace’s device list).',
    risk: 'change',
    runs: 'main',
    ipc: ['account:renameDevice'],
    args: object({ name: str('The new name.') }),
    async run(a, env) {
      const was = env.ctx.settings().account.deviceName
      remember(env, 'settings', 'account.deviceName', { account: { deviceName: was } })
      const res = await env.ctx.invoke('account:renameDevice', String(a.name))
      return { summary: tr('Renamed this computer {name}', { name: q(res.name) }) }
    }
  },

  /* ----------------------------------------------------------------- app */
  {
    name: 'check_updates',
    domain: 'app',
    summary: 'Check for a new version.',
    risk: 'read',
    runs: 'main',
    ipc: ['app:checkUpdates'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('app:checkUpdates')
      return { summary: tr('Checked for updates'), data: { note: 'The result arrives in read scope "updates" a moment later.' } }
    }
  },
  {
    name: 'download_update',
    domain: 'app',
    summary: 'Download the new version without installing it.',
    risk: 'change',
    runs: 'main',
    ipc: ['app:downloadUpdate'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('app:downloadUpdate')
      return { summary: tr('Started downloading the update') }
    }
  },
  {
    name: 'install_update',
    domain: 'app',
    summary: 'Install the downloaded update (AutoSermon restarts).',
    risk: 'change',
    confirm: true,
    runs: 'main',
    ipc: ['app:installUpdate'],
    args: object({}),
    describeCall: async () => tr('Install the update now: AutoSermon closes and restarts'),
    async run(_a, env) {
      await env.ctx.invoke('app:installUpdate')
      return { summary: tr('Installing the update') }
    }
  },
  {
    name: 'restart_app',
    domain: 'app',
    summary: 'Restart AutoSermon.',
    risk: 'change',
    confirm: true,
    runs: 'main',
    ipc: ['app:relaunch'],
    args: object({}),
    describeCall: async () => tr('Restart AutoSermon now'),
    async run(_a, env) {
      await env.ctx.invoke('app:relaunch')
      return { summary: tr('Restarting AutoSermon') }
    }
  },
  {
    name: 'quit_app',
    domain: 'app',
    summary: 'Quit AutoSermon.',
    risk: 'change',
    confirm: true,
    runs: 'main',
    ipc: ['app:quit'],
    args: object({}),
    describeCall: async () => tr('Quit AutoSermon now'),
    async run(_a, env) {
      await env.ctx.invoke('app:quit')
      return { summary: tr('Quitting AutoSermon') }
    }
  },
  {
    name: 'window',
    domain: 'app',
    summary: 'Minimize or maximize the AutoSermon window.',
    risk: 'change',
    runs: 'main',
    ipc: ['window:minimize', 'window:maximize'],
    args: object({ op: oneOf(['minimize', 'maximize'], 'What to do.') }),
    async run(a, env) {
      await env.ctx.invoke(a.op === 'minimize' ? 'window:minimize' : 'window:maximize')
      return { summary: a.op === 'minimize' ? tr('Minimized the window') : tr('Maximized the window') }
    }
  },
  {
    name: 'open_url',
    domain: 'app',
    summary: 'Open a web page in the browser (help pages, the church’s site).',
    risk: 'external',
    runs: 'main',
    ipc: ['app:openExternal'],
    args: object({ url: str('An http(s) address.') }),
    async run(a, env) {
      const url = String(a.url).trim()
      if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new ActionError('Only http and https addresses can be opened.')
      await env.ctx.invoke('app:openExternal', url)
      return { summary: tr('Opened {url} in the browser', { url }) }
    }
  },
  {
    name: 'open_app_folder',
    domain: 'app',
    summary: 'Open one of AutoSermon’s folders in the file browser: data, library, media, recordings, logs.',
    risk: 'external',
    runs: 'main',
    ipc: ['app:info', 'app:openPath'],
    args: object({ which: oneOf(['root', 'library', 'media', 'recordings', 'logs', 'bibles', 'models', 'transcripts'], 'Which folder.') }),
    async run(a, env) {
      const info = await env.ctx.invoke('app:info')
      const path = info.paths[String(a.which)]
      if (!path) throw new ActionError(`There is no ${String(a.which)} folder.`)
      await env.ctx.invoke('app:openPath', path)
      return { summary: tr('Opened the folder') }
    }
  },
  {
    name: 'show_in_folder',
    domain: 'app',
    summary: 'Show a file this conversation saved (an export, a backup) in its folder.',
    risk: 'external',
    runs: 'main',
    ipc: ['app:showItemInFolder'],
    args: object({ path: str('The path an export returned.') }),
    async run(a, env) {
      const path = String(a.path)
      if (!env.scope.files.has(path)) throw new ActionError('Only files saved in this conversation can be shown.')
      await env.ctx.invoke('app:showItemInFolder', path)
      return { summary: tr('Showed {path} in its folder', { path }) }
    }
  },
  {
    name: 'request_permission',
    domain: 'app',
    summary: 'Ask the computer for microphone or camera permission.',
    risk: 'change',
    runs: 'main',
    ipc: ['system:requestPermission'],
    args: object({ what: oneOf(['microphone', 'camera'], 'Which.') }),
    async run(a, env) {
      const state = await env.ctx.invoke('system:requestPermission', a.what as 'microphone' | 'camera')
      return { summary: a.what === 'camera' ? tr('Camera permission: {state}', { state: codeWord(state.camera) }) : tr('Microphone permission: {state}', { state: codeWord(state.microphone) }), data: state as unknown as Record<string, unknown> }
    }
  },
  {
    name: 'copy_text',
    domain: 'app',
    summary: 'Copy words to the clipboard.',
    risk: 'change',
    runs: 'main',
    ipc: ['system:clipboardWrite'],
    args: object({ text: str('The words.') }),
    async run(a, env) {
      await env.ctx.invoke('system:clipboardWrite', String(a.text))
      return { summary: tr('Copied to the clipboard') }
    }
  },

  /* ------------------------------------------------------------------ ui */
  {
    name: 'open_screen',
    domain: 'ui',
    summary: 'Open a main screen: service (Presentation), verses (Bible), timer (Schedule), live, settings.',
    risk: 'read',
    runs: 'renderer',
    store: ['setScreen', 'showPlaylist'],
    args: object({ screen: oneOf(SCREENS, 'Which screen.') })
  },
  {
    name: 'open_settings',
    domain: 'ui',
    summary: 'Open a Settings page (and tab).',
    risk: 'read',
    runs: 'renderer',
    store: ['setSettingsPage'],
    notes: 'Pages: account, version (named General: the language of the app, the pages shown, setup, updates), transcription (speech, microphone, requests from the room, how long transcripts are kept), bible (tabs Detection, AI notes, General, Translations), ai, display (named Outputs: Screens, Web display), inputs (Video, Audio), themes (Slides, Props, Messages, Stage), songs, recovery, templates, integrations (Services, ProPresenter import), live (Switcher, Recording, Streaming, Automatic switching), network, midi, hotkeys.',
    args: object({ page: oneOf(SETTINGS_PAGES, 'Which page.'), tab: opt(str('Tab on that page.')) })
  },
  {
    name: 'open_item',
    domain: 'ui',
    summary: 'Show an item’s slides on the Presentation screen, with a slide selected.',
    risk: 'read',
    runs: 'renderer',
    store: ['revealItem', 'showOpenItem', 'setScreen'],
    notes:
      'An item in the open playlist is shown among the rest of the running order, one item after another, and scrolled to; read scope ui gives deck and openEntry. entry picks the copy of an item the running order holds twice; alone shows it on its own, as from a library folder.',
    args: object({
      itemId: id('Item'),
      slide: opt(int('0-based slide to select.', { minimum: 0 })),
      entry: opt(int('0-based place in the open playlist’s running order, for an item it holds more than once.', { minimum: 0 })),
      alone: opt(bool('Show it on its own rather than among the open playlist.'))
    }),
    async prepare(a, env) {
      const item = await R.item(env, a.itemId)
      return {
        itemId: item.id,
        slide: a.slide === undefined ? 0 : R.slideIndex(item, a.slide),
        ...(a.entry !== undefined ? { entry: a.entry } : {}),
        ...(a.alone !== undefined ? { alone: a.alone } : {})
      }
    }
  },
  {
    name: 'select_slide',
    domain: 'ui',
    summary: 'Select a slide of the item that is open.',
    risk: 'read',
    runs: 'renderer',
    store: ['selectSlide'],
    args: object({ slide: int('0-based slide index.', { minimum: 0 }) })
  },
  {
    name: 'open_editor',
    domain: 'ui',
    summary: 'Open the slide editor on an item (at a slide).',
    risk: 'read',
    runs: 'renderer',
    store: ['openEditor'],
    args: object({ itemId: id('Item'), slide: opt(int('0-based slide.', { minimum: 0 })) }),
    async prepare(a, env) {
      const item = await R.item(env, a.itemId)
      return { itemId: item.id, slide: a.slide === undefined ? 0 : R.slideIndex(item, a.slide) }
    }
  },
  {
    name: 'open_reflow_editor',
    domain: 'ui',
    summary: 'Open the reflow editor on an item: every slide’s words in one list, to retype, split and join (at a slide).',
    risk: 'read',
    runs: 'renderer',
    store: ['openReflowEditor'],
    notes:
      'Already open on the item: goes to the slide. Read scope item gives the same words, slide by slide; update_slide, duplicate_slide and delete_slides change them without the editor.',
    args: object({ itemId: id('Item'), slide: opt(int('0-based slide.', { minimum: 0 })) }),
    async prepare(a, env) {
      const item = await R.item(env, a.itemId)
      // No slide: the open item's selected one, or where an editor already open on it is.
      return a.slide === undefined ? { itemId: item.id } : { itemId: item.id, slide: R.slideIndex(item, a.slide) }
    }
  },
  {
    name: 'open_prop_editor',
    domain: 'ui',
    summary: 'Open the editor on a prop.',
    risk: 'read',
    runs: 'renderer',
    store: ['openOverlayEditor'],
    args: object({ propId: id('Prop') }),
    async prepare(a, env) {
      return { propId: (await R.prop(env, a.propId)).id }
    }
  },
  {
    name: 'open_message_theme_editor',
    domain: 'ui',
    summary: 'Open the editor on a message theme.',
    risk: 'read',
    runs: 'renderer',
    store: ['openOverlayEditor'],
    args: object({ messageThemeId: id('Message theme') }),
    async prepare(a, env) {
      return { messageThemeId: (await R.messageTheme(env, a.messageThemeId)).id }
    }
  },
  {
    name: 'open_theme_editor',
    domain: 'ui',
    summary: 'Open the editor on a theme, one that verses or AI notes are set in too.',
    risk: 'read',
    runs: 'renderer',
    store: ['openThemeEditor'],
    args: object({ themeId: id('Theme') }),
    async prepare(a, env) {
      return { themeId: (await R.theme(env, a.themeId)).id }
    }
  },
  {
    name: 'open_template_editor',
    domain: 'ui',
    summary: 'Open a text import template in its editor (Settings › Text import templates).',
    risk: 'read',
    runs: 'renderer',
    store: ['openTemplateEditor'],
    args: object({ templateId: id('Text import template') }),
    async prepare(a, env) {
      return { templateId: (await R.template(env, a.templateId)).id }
    }
  },
  {
    name: 'open_stage_layout_editor',
    domain: 'ui',
    summary: 'Open the stage layout editor (on a layout, for a stage screen).',
    risk: 'read',
    runs: 'renderer',
    store: ['openStageEditor'],
    args: object({ layoutId: opt(id('Stage layout')), outputId: opt(id('Stage screen it is for')) }),
    async prepare(a, env) {
      return { layoutId: a.layoutId ? (await R.stageLayout(env, a.layoutId)).id : null, outputId: a.outputId ? (await R.output(env, a.outputId)).id : null }
    }
  },
  {
    name: 'open_playlist',
    domain: 'ui',
    summary: 'Open a playlist in the Library tab.',
    risk: 'read',
    runs: 'renderer',
    store: ['showPlaylist', 'setActivePlaylist'],
    args: object({ playlistId: id('Playlist') }),
    async prepare(a, env) {
      return { playlistId: (await R.playlist(env, a.playlistId)).id }
    }
  },
  {
    name: 'open_folder',
    domain: 'ui',
    summary: 'Show a folder’s items in the Library tab.',
    risk: 'read',
    runs: 'renderer',
    store: ['setLibraryView'],
    args: object({ folderId: id('Folder') }),
    async prepare(a, env) {
      return { folderId: (await R.folder(env, a.folderId)).id }
    }
  },
  {
    name: 'open_window',
    domain: 'ui',
    summary: 'Open a window: media, translations, import text (paste words into slides), the AI slide builder, transcript history, shortcuts, quick timer, recovered changes, the tour, what’s new.',
    risk: 'read',
    runs: 'renderer',
    store: ['setOverlay'],
    args: object({ window: oneOf(['media', 'translations', 'import_text', 'ai_slides', 'transcript_history', 'shortcuts', 'quick_timer', 'recovered_changes', 'tour', 'whats_new', 'search'], 'Which window.') })
  },
  {
    name: 'close_windows',
    domain: 'ui',
    summary: 'Close every open window and editor, saving what is being edited. An editor whose changes could not be saved stays open.',
    risk: 'read',
    runs: 'renderer',
    store: ['closeOverlays'],
    args: object({})
  },
  {
    name: 'set_view',
    domain: 'ui',
    summary: 'Show slides as a grid or a list, and how big the thumbnails are.',
    risk: 'change',
    runs: 'renderer',
    store: ['setView', 'setThumbWidth'],
    args: object({ view: opt(oneOf(['grid', 'list'], 'Grid or list.')), thumbnailWidth: opt(int('Thumbnail width in pixels.', { minimum: 80, maximum: 600 })) })
  },
  {
    name: 'show_rail_tab',
    domain: 'ui',
    summary: 'Show Audio, Messages, Props, Stage, Timer or Macros in the right column of the Presentation and Bible screens.',
    risk: 'read',
    runs: 'renderer',
    store: ['setRailTab', 'setScreen'],
    args: object({ tab: oneOf(['audio', 'messages', 'props', 'stage', 'timer', 'macros'], 'Which tab.') })
  },
  {
    name: 'set_bible_tab',
    domain: 'ui',
    summary: 'Switch the Bible screen between its chapter browser and the chat search.',
    risk: 'read',
    runs: 'renderer',
    store: ['setVerseTab', 'setScreen'],
    args: object({ tab: oneOf(['bible', 'chat'], 'Which tab.') })
  },

  /* ------------------------------------------------------------ assistant */
  {
    name: 'undo_last',
    domain: 'assistant',
    summary: 'Undo the assistant’s last change (an item, prop, theme, look, schedule, setting or screen goes back to how it was).',
    risk: 'change',
    runs: 'main',
    notes: 'Only what the assistant changed, and a record the operator has changed since stays as they have it (the reply says which). Read scope "undo" lists what can be undone, newest last.',
    args: object({}),
    async run(_a, env) {
      const group = env.undo.take()
      if (!group) throw new ActionError('There is nothing of the assistant’s left to undo.')
      const report = await restoreGroup(env.ctx, group)
      // What was changed since, kept or could not be put back is said; the rest is as it was.
      const left: string[] = []
      if (report.changed.length) left.push(tr('kept your changes to {names}', { names: andList(report.changed) }))
      if (report.inUse.length) left.push(trn(report.inUse.length, 'kept {names}, which is in use', 'kept {names}, which are in use', { names: andList(report.inUse) }))
      if (report.failed.length) left.push(tr('could not put back {names}', { names: andList(report.failed) }))
      const summary = !left.length
        ? tr('Undid: {what}', { what: group.label })
        : report.restored.length
          ? tr('Undid: {what}, but {rest}', { what: group.label, rest: andList(left) })
          : tr('Nothing undone: {rest}', { rest: andList(left) })
      return {
        summary,
        data: {
          undone: group.label,
          remaining: env.undo.list().length,
          ...(report.changed.length ? { keptYourChangesTo: report.changed } : {}),
          ...(report.inUse.length ? { keptBecauseInUse: report.inUse } : {}),
          ...(report.failed.length ? { couldNotPutBack: report.failed } : {})
        }
      }
    }
  }
]

/** For other modules' tests and the inventory. */
export const SETTINGS_PAGE_IDS = SETTINGS_PAGES
