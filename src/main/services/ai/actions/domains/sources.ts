/**
 * Where content comes from and goes: the Bible (translations, search, the
 * chapter browser), transcription (listening, models, the microphone,
 * transcripts, requests from the room), and the media library with its
 * shelves and the stock shelf.
 */
import { tr, trn } from '../../../../../shared/i18n'
import type { StockResult } from '@shared/ipc'
import { AUTO_LIVE_SETTING_KINDS } from '@shared/types'
import type { MediaAsset, MediaCrop, MediaFit, TranscriptExportFormat } from '@shared/types'
import { usersText } from '@shared/media'
import { MEDIA_FITS } from '@shared/media-fit'
import { MAX_STARRED, quickSearchMode } from '@shared/bible-search'
import { makeId } from '@shared/defaults'
import { assetsShowing } from '../../../media-use'
import { trashName } from '../../../trash'
import { codeWord, andList, link, q, remember } from '../helpers'
import * as R from '../resolve'
import { anyObject, bool, id, int, list, nullable, object, oneOf, opt, str } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

const ids = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).map((v) => String(v ?? '').trim()).filter(Boolean)

const patchSettings = async (env: ActionEnv, path: string, before: unknown, patch: unknown): Promise<void> => {
  remember(env, 'settings', path, before)
  await env.ctx.invoke('settings:patch', patch as never)
}

const mediaUpdate = async (env: ActionEnv, asset: MediaAsset, patch: Partial<MediaAsset>): Promise<MediaAsset> => {
  const before: Partial<MediaAsset> = {}
  for (const key of Object.keys(patch) as Array<keyof MediaAsset>) (before as Record<string, unknown>)[key] = asset[key] ?? null
  remember(env, 'media', asset.id, before)
  const saved = await env.ctx.invoke('media:update', asset.id, patch)
  if (!saved) throw new ActionError(`"${asset.name}" is no longer in the media library.`)
  return saved
}

const megabytes = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`)

/** What Clean Up Media would remove by itself: not what only the library from before a restore used. */
const unusedMedia = async (env: ActionEnv): Promise<{ ids: string[]; count: number; size: string }> => {
  const { ids: all, beforeRestore } = await env.ctx.invoke('media:unused')
  const kept = new Set(beforeRestore)
  const unused = all.filter((one) => !kept.has(one))
  return { ids: unused, count: unused.length, size: megabytes(unused.reduce((sum, one) => sum + (env.ctx.services.media?.get(one)?.size ?? 0), 0)) }
}

export const sourceActions: ActionSpec[] = [
  /* ------------------------------------------------------------- bible */
  {
    name: 'search_scripture',
    domain: 'bible',
    summary: 'Find verses by reference or words, and by topic when the search on the Bible screen is Online; returns the verse text.',
    risk: 'read',
    runs: 'main',
    ipc: ['bible:search'],
    args: object({ query: str('A reference ("John 3:16") or words or a topic.'), translation: opt(str('Translation abbreviation; the one in use when left out.')), limit: opt(int('How many, 1–10.', { minimum: 1, maximum: 10 })) }),
    async run(a, env) {
      const query = String(a.query ?? '').trim()
      if (!query) throw new ActionError('query is required.')
      const settings = env.ctx.settings()
      const translation = a.translation ? (await R.translation(env, a.translation)).id : settings.bible.defaultTranslation
      const limit = typeof a.limit === 'number' ? a.limit : 5
      const results = await env.ctx.invoke('bible:search', { text: query, translation, mode: quickSearchMode(settings.bible.searchMode), threshold: settings.bible.threshold, limit })
      return {
        summary: tr('Searched scripture for {query}', { query: q(query) }),
        data: { translation, results: results.slice(0, limit).map((r) => ({ ref: r.verse.ref, text: r.verse.text, score: Math.round(r.score), matchedBy: r.matchedBy })) }
      }
    }
  },
  {
    name: 'set_translation',
    domain: 'bible',
    summary: 'Choose the Bible translation in use (searches, the browser, what goes on the screens).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    store: ['setTranslation'],
    args: object({ translation: str('Installed translation abbreviation.') }),
    async run(a, env) {
      const t = await R.translation(env, a.translation)
      const was = env.ctx.settings().bible.defaultTranslation
      await patchSettings(env, 'bible.defaultTranslation', { bible: { defaultTranslation: was } }, { bible: { defaultTranslation: t.id } })
      // The window's chapter follows the setting into the new translation by itself.
      return { summary: tr('Now using {id} ({name})', { id: t.id, name: t.name }) }
    }
  },
  {
    name: 'star_translation',
    domain: 'bible',
    summary: 'Star a translation (it shows first in the pickers) or unstar it.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ translation: str('Installed translation abbreviation.'), starred: bool('true stars it.') }),
    async run(a, env) {
      const t = await R.translation(env, a.translation)
      const starred = env.ctx.settings().bible.starred
      if (a.starred && !starred.includes(t.id) && starred.length >= MAX_STARRED) {
        throw new ActionError(`You can star up to ${MAX_STARRED} translations. Unstar one first.`)
      }
      const next = a.starred ? [...new Set([...starred, t.id])] : starred.filter((s) => s.toUpperCase() !== t.id.toUpperCase())
      await patchSettings(env, 'bible.starred', { bible: { starred } }, { bible: { starred: next } })
      return { summary: a.starred ? tr('Starred {id}', { id: t.id }) : tr('Unstarred {id}', { id: t.id }), data: { starred: next } }
    }
  },
  {
    name: 'install_translation',
    domain: 'bible',
    summary: 'Download and install a free translation from the catalogue (read scope "catalog").',
    risk: 'change',
    runs: 'main',
    ipc: ['bible:install'],
    notes: 'A licensed translation has to be bought first (buy_translation opens checkout in the browser); once owned it installs here.',
    args: object({ id: str('Translation id from the catalogue.') }),
    async run(a, env) {
      const want = String(a.id).trim()
      const catalog = await env.ctx.invoke('bible:catalog').catch(() => [])
      const entry = catalog.find((t) => t.id.toUpperCase() === want.toUpperCase())
      if (entry?.store && entry.store.state !== 'owned') {
        throw new ActionError(entry.store.state === 'buy' ? `${entry.id} is sold under its publisher’s license; it has to be bought first (buy_translation).` : `${entry.id} cannot be installed: it is not available.`)
      }
      const installed = await env.ctx.invoke('bible:install', entry?.id ?? want)
      return { summary: tr('Installed {id} ({name})', { id: installed.id, name: installed.name }), data: { translation: installed.id }, link: link(tr('Translations'), { kind: 'settings', page: 'bible', tab: 'Translations' }) }
    }
  },
  {
    name: 'buy_translation',
    domain: 'bible',
    summary: 'Open the store’s checkout for a licensed translation in the browser (the purchase happens there).',
    risk: 'external',
    runs: 'main',
    ipc: ['bible:buy'],
    args: object({ id: str('Translation id from the catalogue.') }),
    async run(a, env) {
      const result = await env.ctx.invoke('bible:buy', String(a.id))
      if (result.signIn) return { summary: tr('Buying a translation needs an account; opened nothing'), data: { needsSignIn: true }, link: link(tr('Sign in'), { kind: 'settings', page: 'account' }) }
      if (!result.ok) throw new ActionError(result.error ?? 'The checkout could not be opened.')
      return { summary: tr('Opened the checkout for {id} in the browser', { id: String(a.id).toUpperCase() }), data: { note: 'Nothing is bought until the operator pays in the browser.' } }
    }
  },
  {
    name: 'uninstall_translation',
    domain: 'bible',
    summary: 'Remove an installed translation (not the last one).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['bible:uninstall'],
    args: object({ translation: str('Installed translation abbreviation.') }),
    async describeCall(a, env) {
      const t = await R.translation(env, a.translation)
      return tr('Remove the {id} ({name}) translation from this computer', { id: t.id, name: t.name })
    },
    async run(a, env) {
      const t = await R.translation(env, a.translation)
      if ((await R.translations(env)).length <= 1) throw new ActionError(`${t.id} is the only translation; install another before removing it.`)
      await env.ctx.invoke('bible:uninstall', t.id)
      return { summary: tr('Removed {id}', { id: t.id }) }
    }
  },
  {
    name: 'import_bible',
    domain: 'bible',
    summary: 'Install a translation from an attached Bible file (.asbible, OSIS, Zefania, USFX, JSON…).',
    risk: 'change',
    runs: 'main',
    ipc: ['bible:importFile'],
    args: object({ attachmentId: str('The attached file.') }),
    async run(a, env) {
      const file = R.attachment(env, a.attachmentId)
      const imported = await env.ctx.invoke('bible:importFile', [file.path])
      if (!imported.length) throw new ActionError(`${file.name} could not be read as a Bible.`)
      return { summary: tr('Installed {ids} from {file}', { ids: imported.map((t) => t.id).join(', '), file: file.name }) }
    }
  },
  {
    name: 'build_search_index',
    domain: 'bible',
    summary: 'Build the meaning search index for a translation (better paraphrase and topic search).',
    risk: 'change',
    runs: 'main',
    ipc: ['bible:buildIndex'],
    args: object({ translation: str('Installed translation abbreviation.') }),
    async run(a, env) {
      const t = await R.translation(env, a.translation)
      const res = await env.ctx.invoke('bible:buildIndex', t.id)
      if (!res.ok) throw new ActionError(`The index for ${t.id} could not be built.`)
      return { summary: tr('Built the search index for {id} ({vectors} verses)', { id: t.id, vectors: res.vectors }) }
    }
  },
  {
    name: 'open_chapter',
    domain: 'bible',
    summary: 'Open a chapter in the Bible tab’s browser.',
    risk: 'read',
    runs: 'renderer',
    store: ['loadChapter', 'setScreen', 'setVerseTab'],
    args: object({ ref: str('A reference: "John 3" or "John 3:16".') })
  },
  {
    name: 'step_verse',
    domain: 'bible',
    summary: 'Put the next or previous verse up, beside the one on the screens (into the next or previous chapter at the ends), as → and ← do on the Bible screen. With no verse up it only moves the chapter browser’s selection.',
    risk: 'live',
    runs: 'renderer',
    store: ['stepVerse', 'moveVerse'],
    args: object({ direction: oneOf(['next', 'previous'], 'Which way.') })
  },
  {
    name: 'star_detection',
    domain: 'bible',
    summary: 'Star or unstar a verse in the Detected panel.',
    risk: 'change',
    runs: 'renderer',
    store: ['starDetection'],
    args: object({ detectionId: str('Detection id from read scope "detections".') })
  },

  /* ----------------------------------------------------- transcription */
  {
    name: 'start_transcription',
    domain: 'transcription',
    summary: 'Start listening and transcribing (in the mode set, or the one given).',
    risk: 'change',
    runs: 'main',
    ipc: ['transcribe:start'],
    store: ['toggleTranscription'],
    args: object({ mode: opt(oneOf(['local', 'cloud', 'remote'], 'local (on this computer), cloud, or remote (another AutoSermon).')) }),
    async run(a, env) {
      await env.ctx.invoke('transcribe:start', a.mode as never)
      const status = await env.ctx.invoke('transcribe:status')
      if (status.state === 'error') throw new ActionError(status.message ?? 'Transcription could not start.')
      return { summary: tr('Started transcription ({mode})', { mode: codeWord(status.mode) }), data: { state: status.state, mode: status.mode, ...(status.setup ? { setup: status.setup } : {}) } }
    }
  },
  {
    name: 'stop_transcription',
    domain: 'transcription',
    summary: 'Stop transcribing.',
    risk: 'change',
    runs: 'main',
    ipc: ['transcribe:stop'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('transcribe:stop')
      return { summary: tr('Stopped transcription') }
    }
  },
  {
    name: 'new_transcript',
    domain: 'transcription',
    summary: 'Start a new transcript (the last one is kept in history).',
    risk: 'change',
    runs: 'renderer',
    ipc: ['transcribe:newSession'],
    store: ['newTranscriptSession'],
    args: object({})
  },
  {
    name: 'set_transcription_mode',
    domain: 'transcription',
    summary: 'Choose how speech is recognised: local, cloud, or remote (another AutoSermon on the network).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ mode: oneOf(['local', 'cloud', 'remote'], 'The mode.'), remoteUrl: opt(str('For remote: the other computer’s address.')) }),
    async run(a, env) {
      const t = env.ctx.settings().transcription
      const patch: Record<string, unknown> = { mode: a.mode }
      if (typeof a.remoteUrl === 'string') patch.remoteUrl = a.remoteUrl
      await patchSettings(env, 'transcription.mode', { transcription: { mode: t.mode, remoteUrl: t.remoteUrl } }, { transcription: patch })
      return { summary: a.mode === 'local' ? tr('Transcription now runs on this computer') : a.mode === 'cloud' ? tr('Transcription now runs in the cloud') : tr('Transcription now runs from another AutoSermon') }
    }
  },
  {
    name: 'set_speech_model',
    domain: 'transcription',
    summary: 'Choose the speech model Local mode runs (read scope "speech_models").',
    risk: 'change',
    runs: 'main',
    ipc: ['transcribe:localModels', 'settings:patch'],
    args: object({ model: str('Model id.') }),
    async run(a, env) {
      const models = await env.ctx.invoke('transcribe:localModels')
      const model = R.pick(models.map((m) => ({ ...m, name: m.name })), a.model, 'speech model', 'read scope "speech_models" lists them.')
      const was = env.ctx.settings().transcription.localModel
      await patchSettings(env, 'transcription.localModel', { transcription: { localModel: was } }, { transcription: { localModel: model.id } })
      return { summary: model.installed ? tr('Local transcription now uses {name}', { name: model.name }) : tr('Local transcription now uses {name} (it downloads when transcription starts)', { name: model.name }), data: { installed: model.installed } }
    }
  },
  {
    name: 'install_speech_model',
    domain: 'transcription',
    summary: 'Download a speech model.',
    risk: 'change',
    runs: 'main',
    ipc: ['transcribe:installLocalModel'],
    args: object({ model: str('Model id.') }),
    async run(a, env) {
      const res = await env.ctx.invoke('transcribe:installLocalModel', String(a.model))
      if (!res.ok) throw new ActionError(res.error ?? 'The model could not be installed.')
      return { summary: tr('Installed the speech model {model}', { model: String(a.model) }) }
    }
  },
  {
    name: 'remove_speech_model',
    domain: 'transcription',
    summary: 'Delete an installed speech model’s files (not the one in use).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['transcribe:removeLocalModel'],
    args: object({ model: str('Model id.') }),
    describeCall: async (a) => tr('Delete the speech model {name} from this computer', { name: String(a.model) }),
    async run(a, env) {
      const res = await env.ctx.invoke('transcribe:removeLocalModel', String(a.model))
      if (!res.ok) throw new ActionError(res.error ?? 'The model could not be removed.')
      return { summary: tr('Removed the speech model {model}', { model: String(a.model) }) }
    }
  },
  {
    name: 'benchmark_speech_model',
    domain: 'transcription',
    summary: 'Time a speech model on this computer, to see whether it can keep up live.',
    risk: 'read',
    runs: 'main',
    ipc: ['transcribe:benchmarkModel'],
    args: object({ model: str('Model id.') }),
    async run(a, env) {
      const res = await env.ctx.invoke('transcribe:benchmarkModel', String(a.model))
      if (!res.ok) throw new ActionError(res.error ?? 'The model could not be timed.')
      return { summary: tr('Timed {model}: {ms} ms for {seconds} s of audio', { model: String(a.model), ms: res.ms ?? 0, seconds: res.seconds ?? 0 }), data: res }
    }
  },
  {
    name: 'setup_speech_model',
    domain: 'transcription',
    summary: 'Install the speech model Local mode needs, as a new install does (Retry).',
    risk: 'change',
    runs: 'main',
    ipc: ['transcribe:setupModel'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('transcribe:setupModel')
      return { summary: tr('Started setting up the speech model') }
    }
  },
  {
    name: 'set_transcription_language',
    domain: 'transcription',
    summary: 'Set the language transcription listens for (en, es, fr, yo, …).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ language: str('Language code, e.g. "en".') }),
    async run(a, env) {
      const language = String(a.language).trim().toLowerCase()
      if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/.test(language)) throw new ActionError('language must be a code like "en" or "pt-br".')
      const was = env.ctx.settings().transcription.language
      await patchSettings(env, 'transcription.language', { transcription: { language: was } }, { transcription: { language, askLanguage: false } })
      return { summary: tr('Transcription now listens for {language}', { language }) }
    }
  },
  {
    name: 'set_microphone',
    domain: 'transcription',
    summary: 'Choose the microphone transcription listens to (read scope "devices" lists them).',
    risk: 'change',
    runs: 'renderer',
    ipc: ['settings:patch'],
    store: ['patchSettings'],
    args: object({ deviceId: str('Microphone id from read scope "devices"; "default" for the system default.') })
  },
  {
    name: 'test_remote_transcription',
    domain: 'transcription',
    summary: 'Check that another AutoSermon can be reached for Remote mode.',
    risk: 'read',
    runs: 'main',
    ipc: ['transcribe:testRemote'],
    args: object({ url: str('Its address.') }),
    async run(a, env) {
      const res = await env.ctx.invoke('transcribe:testRemote', String(a.url))
      if (!res.ok) throw new ActionError(res.error ?? 'It could not be reached.')
      return { summary: tr('Reached {url} in {ms} ms', { url: String(a.url), ms: res.ms ?? 0 }) }
    }
  },
  {
    name: 'install_speech_engine',
    domain: 'transcription',
    summary: 'Download the speech engine Local mode runs, for this computer.',
    risk: 'change',
    runs: 'main',
    ipc: ['transcribe:installLocalEngine', 'transcribe:engineInstallable'],
    args: object({ replace: opt(bool('Replace the one there is.')) }),
    async run(a, env) {
      if (!(await env.ctx.invoke('transcribe:engineInstallable'))) throw new ActionError('There is no engine to download for this computer; one has to be chosen by hand in Settings › Transcription.')
      const res = await env.ctx.invoke('transcribe:installLocalEngine', { replace: a.replace === true })
      if (!res.ok) throw new ActionError(res.error ?? 'The engine could not be installed.')
      return { summary: tr('Installed the speech engine') }
    }
  },
  {
    name: 'choose_speech_engine',
    domain: 'transcription',
    summary: 'Open a file picker for the operator to choose a whisper.cpp engine.',
    risk: 'change',
    runs: 'main',
    ipc: ['transcribe:chooseLocalEngine'],
    args: object({}),
    async run(_a, env) {
      const res = await env.ctx.invoke('transcribe:chooseLocalEngine')
      if (res.error) throw new ActionError(res.error)
      return { summary: res.path ? tr('Using the engine at {path}', { path: res.path }) : tr('No engine was chosen') }
    }
  },
  {
    name: 'clear_speech_engine',
    domain: 'transcription',
    summary: 'Forget the chosen speech engine and use the one AutoSermon provides.',
    risk: 'change',
    runs: 'main',
    ipc: ['transcribe:clearLocalEngine'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('transcribe:clearLocalEngine')
      return { summary: tr('Forgot the chosen speech engine') }
    }
  },
  {
    name: 'export_transcript',
    domain: 'transcription',
    summary: 'Save a transcript as a file: text, subtitles (srt), JSON, or a summary document.',
    risk: 'change',
    runs: 'main',
    ipc: ['transcribe:exportSession'],
    args: object({ sessionId: str('Transcript id from read scope "transcripts".'), format: oneOf(['txt', 'srt', 'json', 'summary'], 'File format.') }),
    async run(a, env) {
      const res = await env.ctx.invoke('transcribe:exportSession', String(a.sessionId), a.format as TranscriptExportFormat)
      if (res.canceled || !res.path) return { summary: tr('The export was canceled') }
      env.scope.files.add(res.path)
      return { summary: tr('Saved the transcript to {path}', { path: res.path }), data: { path: res.path }, link: link(tr('Show in folder'), { kind: 'file', path: res.path }) }
    }
  },
  {
    name: 'delete_transcript',
    domain: 'transcription',
    summary: 'Delete a transcript from history.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['transcribe:deleteSession'],
    args: object({ sessionId: str('Transcript id.') }),
    async describeCall(a, env) {
      const s = await env.ctx.invoke('transcribe:session', String(a.sessionId))
      return tr('Delete the transcript {name} for good', { name: q(s?.title ?? String(a.sessionId)) })
    },
    async run(a, env) {
      const s = await env.ctx.invoke('transcribe:session', String(a.sessionId))
      if (!s) throw new ActionError('There is no such transcript. read scope "transcripts" lists them.')
      await env.ctx.invoke('transcribe:deleteSession', s.id)
      return { summary: tr('Deleted the transcript {name}', { name: q(s.title) }) }
    }
  },
  {
    name: 'accept_request',
    domain: 'transcription',
    summary: 'Carry out a request from the room that the app only offered.',
    risk: 'live',
    runs: 'main',
    ipc: ['transcribe:requestAccept'],
    args: object({ requestId: str('Request id from read scope "requests".') }),
    async run(a, env) {
      if (!(await env.ctx.invoke('transcribe:requestAccept', String(a.requestId)))) throw new ActionError('That request can no longer be carried out.')
      return { summary: tr('Carried out the request from the room') }
    }
  },
  {
    name: 'undo_request',
    domain: 'transcription',
    summary: 'Put back what a request from the room changed, while it can still be undone.',
    risk: 'live',
    runs: 'main',
    ipc: ['transcribe:requestUndo'],
    args: object({ requestId: str('Request id.') }),
    async run(a, env) {
      if (!(await env.ctx.invoke('transcribe:requestUndo', String(a.requestId)))) throw new ActionError('That request can no longer be undone.')
      return { summary: tr('Undid the request from the room') }
    }
  },
  {
    name: 'set_auto_live',
    domain: 'transcription',
    summary: 'Turn the Auto live switch on or off, for everything, a running service included (off, it is still followed and nothing goes up or comes down by itself). To stop only verses (or only notes) going up by themselves, use set_auto_live_kinds.',
    risk: 'live',
    runs: 'renderer',
    ipc: ['director:autoLive'],
    store: ['setAutoLive'],
    args: object({ on: bool('true turns it on.') })
  },
  {
    name: 'set_auto_live_kinds',
    domain: 'transcription',
    summary: 'Choose what Auto live may put on the screens by itself besides the slides linked to a session: verses, points, applications, quotes, summaries.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    notes: '"Turn off auto live for verses" is every kind but verse. The slides of the presentation or playlist linked to a session go up whenever Auto live is on, sung or spoken. One part of the service decides for itself with update_session autoLive, which can leave its slides out ("put the slides up by hand"). The Auto live switch itself is set_auto_live.',
    args: object({ kinds: list(oneOf(['verse', 'point', 'application', 'quote', 'summary'], 'A kind.'), 'Every kind that may go up by itself ([] for none).') }),
    async run(a, env) {
      const was = env.ctx.settings().bible.general.autoLiveKinds
      const kinds = [...new Set(a.kinds as string[])]
      await patchSettings(env, 'bible.general.autoLiveKinds', { bible: { general: { autoLiveKinds: was } } }, { bible: { general: { autoLiveKinds: kinds } } })
      return { summary: kinds.length ? tr('Auto live may now put up {kinds}', { kinds: andList(kinds.map((k) => (AUTO_LIVE_SETTING_KINDS.find((x) => x.kind === k)?.label ?? k).toLowerCase())) }) : tr('Auto live puts no verse or note up by itself now'), data: { kinds, was } }
    }
  },

  /* ------------------------------------------------------------- media */
  {
    name: 'import_media',
    domain: 'media',
    summary: 'Put files into the media library: attached files onto a shelf, or open the file picker for the operator.',
    risk: 'change',
    runs: 'main',
    ipc: ['media:import', 'media:move'],
    notes: 'Attached pictures, videos and audio are already in the media library (their assetId); this files them onto a shelf. With no attachmentIds the operator picks files.',
    args: object({ attachmentIds: opt(list(str('Attachment id.'), 'Attached files.')), shelfId: opt(nullable(id('Media shelf'))) }),
    async run(a, env) {
      const shelf = a.shelfId ? (await R.mediaShelf(env, a.shelfId)).id : null
      let assets: MediaAsset[] = []
      let made: MediaAsset[] = []
      if (Array.isArray(a.attachmentIds) && a.attachmentIds.length) {
        for (const ref of a.attachmentIds) {
          const file = R.attachment(env, ref)
          if (!file.assetId) throw new ActionError(`${file.name} is not media; import documents with import_files.`)
          const asset = env.ctx.services.media?.get(file.assetId)
          if (asset) assets.push(asset)
        }
      } else {
        const had = new Set((await env.ctx.invoke('media:list')).map((x) => x.id))
        assets = await env.ctx.invoke('media:import')
        if (!assets.length) return { summary: tr('No files were chosen') }
        // A file already in the library comes back as it is; only the others are the assistant's to take back.
        made = assets.filter((x) => !had.has(x.id))
      }
      for (const asset of made) remember(env, 'media', asset.id, null)
      if (a.shelfId !== undefined) {
        for (const asset of assets) remember(env, 'media', asset.id, { folderId: asset.folderId ?? null })
        await env.ctx.invoke('media:move', assets.map((x) => x.id), shelf)
      }
      return { summary: trn(assets.length, 'Put {n} file in the media library', 'Put {n} files in the media library'), data: { assets: assets.map((x) => ({ assetId: x.id, name: x.name, kind: x.kind })) }, link: link(tr('Media'), { kind: 'media' }) }
    }
  },
  {
    name: 'update_media',
    domain: 'media',
    summary: 'Rename a media file, or set how it fits the screen (Scale to Fit, Fill, Stretch, Blur, Custom).',
    risk: 'change',
    runs: 'main',
    ipc: ['media:update'],
    notes: 'fit: contain (Scale to Fit), cover (Scale to Fill), fill (Stretch), blur (Scale + Blur), custom (with crop {scale, x, y}).',
    args: object({ assetId: id('Media file'), name: opt(str('New name.')), fit: opt(oneOf(MEDIA_FITS, 'How it fits.')), crop: opt(anyObject('For custom: {scale (1 = fitted), x, y (percent offsets)}.')) }),
    async run(a, env) {
      const asset = await R.media(env, a.assetId)
      const patch: Partial<MediaAsset> = {}
      if (typeof a.name === 'string' && a.name.trim()) patch.name = a.name.trim()
      if (a.fit) patch.fit = a.fit as MediaFit
      if (a.crop) patch.crop = a.crop as MediaCrop
      if (!Object.keys(patch).length) throw new ActionError('Give a name, a fit or a crop.')
      const saved = await mediaUpdate(env, asset, patch)
      return { summary: tr('Updated {name}', { name: q(saved.name) }), data: { assetId: saved.id, fit: saved.fit ?? 'cover' } }
    }
  },
  {
    name: 'move_media',
    domain: 'media',
    summary: 'Put media files on a shelf (null: unfiled).',
    risk: 'change',
    runs: 'main',
    ipc: ['media:move'],
    args: object({ assetIds: list(id('Media file'), 'Files.'), shelfId: nullable(id('Media shelf')) }),
    async run(a, env) {
      const assets: MediaAsset[] = []
      for (const ref of ids(a.assetIds)) assets.push(await R.media(env, ref))
      const shelf = a.shelfId ? await R.mediaShelf(env, a.shelfId) : null
      for (const asset of assets) remember(env, 'media', asset.id, { folderId: asset.folderId ?? null })
      await env.ctx.invoke('media:move', assets.map((x) => x.id), shelf?.id ?? null)
      return { summary: trn(assets.length, 'Moved {n} file to {shelf}', 'Moved {n} files to {shelf}', { shelf: shelf ? q(shelf.name) : tr('Unfiled') }) }
    }
  },
  {
    name: 'reorder_media',
    domain: 'media',
    summary: 'Set the order of the files on a shelf (or of All media).',
    risk: 'change',
    runs: 'main',
    ipc: ['media:reorder'],
    args: object({ assetIds: list(id('Media file'), 'Files in the new order.'), shelfId: opt(nullable(id('Shelf; null is Unfiled; left out is All media'))) }),
    async run(a, env) {
      const assets: MediaAsset[] = []
      for (const ref of ids(a.assetIds)) assets.push(await R.media(env, ref))
      const shelf = a.shelfId === undefined ? undefined : a.shelfId ? (await R.mediaShelf(env, a.shelfId)).id : null
      await env.ctx.invoke('media:reorder', assets.map((x) => x.id), shelf)
      return { summary: tr('Reordered {n} media files', { n: assets.length }) }
    }
  },
  {
    name: 'create_shelf',
    domain: 'media',
    summary: 'Make a media shelf.',
    risk: 'change',
    runs: 'main',
    ipc: ['media:saveFolder'],
    args: object({ name: str('Shelf name.'), parentId: opt(nullable(id('Parent shelf'))) }),
    async run(a, env) {
      const parentId = a.parentId ? (await R.mediaShelf(env, a.parentId)).id : null
      const saved = await env.ctx.invoke('media:saveFolder', { id: makeId(), name: String(a.name).trim() || 'New shelf', parentId })
      return { summary: tr('Made the shelf {name}', { name: q(saved.name) }), data: { shelfId: saved.id }, link: link(tr('Media'), { kind: 'media' }) }
    }
  },
  {
    name: 'rename_shelf',
    domain: 'media',
    summary: 'Rename a media shelf.',
    risk: 'change',
    runs: 'main',
    ipc: ['media:saveFolder'],
    args: object({ shelfId: id('Shelf'), name: str('New name.') }),
    async run(a, env) {
      const shelf = await R.mediaShelf(env, a.shelfId)
      const saved = await env.ctx.invoke('media:saveFolder', { ...shelf, name: String(a.name).trim() || shelf.name })
      return { summary: tr('Renamed the shelf to {name}', { name: q(saved.name) }) }
    }
  },
  {
    name: 'delete_shelf',
    domain: 'media',
    summary: 'Remove a media shelf; its files move up rather than vanishing.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['media:deleteFolder'],
    args: object({ shelfId: id('Shelf') }),
    async describeCall(a, env) {
      return tr('Remove the shelf {name}; its files stay in the library', { name: q((await R.mediaShelf(env, a.shelfId)).name) })
    },
    async run(a, env) {
      const shelf = await R.mediaShelf(env, a.shelfId)
      await env.ctx.invoke('media:deleteFolder', shelf.id)
      return { summary: tr('Removed the shelf {name}', { name: q(shelf.name) }) }
    }
  },
  {
    name: 'delete_media',
    domain: 'media',
    summary: 'Delete media files: the cue alone, or the file too.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['media:uses', 'media:delete'],
    notes:
      `how "cue" takes files off the media dock and the lists only: slides, themes, props, messages, macros and timers that use them keep them. ` +
      `"file" also moves the files to the ${trashName()}, and whatever uses them shows without them. Say which was meant when the operator did not.`,
    args: object({
      assetIds: list(id('Media file'), 'Files.', { minItems: 1 }),
      how: oneOf(['cue', 'file'], `cue: off the media dock, kept by what uses it. file: to the ${trashName()} too.`)
    }),
    async describeCall(a, env) {
      const assets: MediaAsset[] = []
      for (const ref of ids(a.assetIds)) assets.push(await R.media(env, ref))
      const names = assets.map((x) => q(x.name)).join(', ')
      const { by } = await env.ctx.invoke('media:uses', assets.map((x) => x.id))
      const said = { names, users: usersText(by), trash: trashName() }
      const single = assets.length === 1
      if (a.how !== 'file') {
        if (!by.length) return tr('Take {names} off the media dock', said)
        if (single) return trn(by.length, 'Take {names} off the media dock; {users} keeps it', 'Take {names} off the media dock; {users} keep it', said)
        return trn(by.length, 'Take {names} off the media dock; {users} keeps them', 'Take {names} off the media dock; {users} keep them', said)
      }
      if (!by.length) return tr('Move {names} to the {trash}', said)
      return single
        ? tr('Move {names} to the {trash}; {users} will show without it', said)
        : tr('Move {names} to the {trash}; {users} will show without them', said)
    },
    async run(a, env) {
      const assets: MediaAsset[] = []
      for (const ref of ids(a.assetIds)) assets.push(await R.media(env, ref))
      if (a.how !== 'file') {
        await env.ctx.invoke('media:delete', assets.map((x) => x.id), 'cue')
        return { summary: trn(assets.length, 'Took {n} media file off the media dock', 'Took {n} media files off the media dock') }
      }
      // What is up stays on the screens; asked first, so a refusal deletes nothing rather than only the rest.
      const showing = assetsShowing(env.ctx.services.program?.state())
      const up = assets.filter((x) => showing.has(x.id))
      if (up.length > 0) {
        const one = up.length === 1
        throw new ActionError(`${andList(up.map((x) => q(x.name)))} ${one ? 'is' : 'are'} on the screens or playing. Nothing was deleted: clear ${one ? 'it' : 'them'} first, or delete the others alone.`)
      }
      const { refused } = await env.ctx.invoke('media:delete', assets.map((x) => x.id), 'file')
      if (refused.length > 0) {
        const left = assets.filter((x) => refused.includes(x.id))
        throw new ActionError(`The ${trashName()} would not take ${andList(left.map((x) => q(x.name)))}, so ${left.length === 1 ? 'it is' : 'they are'} still here. Delete in the media dock can delete ${left.length === 1 ? 'it' : 'them'} for good.`)
      }
      return { summary: trn(assets.length, 'Moved {n} media file to the {trash}', 'Moved {n} media files to the {trash}', { trash: trashName() }) }
    }
  },
  {
    name: 'clean_up_media',
    domain: 'media',
    summary: 'Clean Up Media: move the files nothing uses, and the media dock does not list, to the Recycle Bin.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['media:unused', 'media:cleanUp'],
    notes: 'Settings › General › Clean up media lists them one by one. Files only the library from before a restore used are left alone here.',
    args: object({}),
    async describeCall(_a, env) {
      const { count, size } = await unusedMedia(env)
      return count
        ? trn(count, 'Move {n} unused media file ({size}) to the {trash}', 'Move {n} unused media files ({size}) to the {trash}', { size, trash: trashName() })
        : tr('Clean up media: there is nothing unused')
    },
    async run(_a, env) {
      const { ids: unused, count } = await unusedMedia(env)
      if (count === 0) return { summary: tr('There is no unused media') }
      const done = await env.ctx.invoke('media:cleanUp', unused)
      if (done.refused) throw new ActionError(`The ${trashName()} would not take them, so nothing was removed. Settings › General › Clean up media can delete them for good.`)
      return { summary: trn(done.files, 'Moved {n} unused media file ({size}) to the {trash}', 'Moved {n} unused media files ({size}) to the {trash}', { size: megabytes(done.bytes), trash: trashName() }) }
    }
  },
  {
    name: 'reveal_media',
    domain: 'media',
    summary: 'Show a media file in the computer’s file browser.',
    risk: 'external',
    runs: 'main',
    ipc: ['media:reveal'],
    args: object({ assetId: id('Media file') }),
    async run(a, env) {
      const asset = await R.media(env, a.assetId)
      await env.ctx.invoke('media:reveal', asset.id)
      return { summary: tr('Showed {name} in its folder', { name: q(asset.name) }) }
    }
  },
  {
    name: 'search_stock',
    domain: 'media',
    summary: 'Search the stock shelf for free pictures or videos.',
    risk: 'read',
    runs: 'main',
    ipc: ['stock:search'],
    args: object({ kind: oneOf(['image', 'video'], 'Pictures or videos.'), query: str('What to look for.') }),
    async run(a, env) {
      const results = await env.ctx.invoke('stock:search', a.kind as 'image' | 'video', String(a.query))
      const listed = results.slice(0, 12).map((r) => {
        const key = `stock-${env.scope.stock.size + 1}`
        env.scope.stock.set(key, r)
        return { resultId: key, title: r.title, kind: r.kind, width: r.width, height: r.height, duration: r.duration, author: r.author, licence: r.licence }
      })
      return { summary: a.kind === 'video' ? trn(results.length, 'Found {n} stock video for {query}', 'Found {n} stock videos for {query}', { query: q(String(a.query)) }) : trn(results.length, 'Found {n} stock picture for {query}', 'Found {n} stock pictures for {query}', { query: q(String(a.query)) }), data: { results: listed } }
    }
  },
  {
    name: 'save_stock',
    domain: 'media',
    summary: 'Download a stock result into the media library.',
    risk: 'change',
    runs: 'main',
    ipc: ['stock:save'],
    args: object({ resultId: str('A resultId from search_stock.'), shelfId: opt(nullable(id('Media shelf'))) }),
    async run(a, env) {
      const result = env.scope.stock.get(String(a.resultId)) as StockResult | undefined
      if (!result) throw new ActionError('That stock result is not one search_stock returned in this conversation.')
      const shelf = a.shelfId ? (await R.mediaShelf(env, a.shelfId)).id : null
      const had = new Map((await env.ctx.invoke('media:list')).map((x) => [x.id, x]))
      const res = await env.ctx.invoke('stock:save', result, shelf)
      if (!res.ok || !res.id) throw new ActionError(res.error ?? 'It could not be downloaded.')
      // New to the library, it is taken back; a file it already held was renamed, credited and shelved, and goes back as it was.
      const old = had.get(res.id)
      remember(env, 'media', res.id, old ? { name: old.name, credit: old.credit ?? null, folderId: old.folderId ?? null } : null)
      return { summary: tr('Saved {name} to the media library', { name: q(result.title) }), data: { assetId: res.id }, link: link(tr('Media'), { kind: 'media' }) }
    }
  }
]
