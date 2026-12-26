/**
 * The scripture service.
 *
 * Owns the translation store, the reference parser, the three search tiers and
 * the semantic index, and publishes the narrow surface the transcription, AI,
 * server and voice-command services call into.
 *
 * Startup does no network work and no index building: `register` only reads
 * what is already on disk, so the first IPC call is answerable immediately.
 * Anything expensive (fetching a KJV, building 31,000 vectors) is scheduled
 * from `ready` and reports through toasts.
 */
import { tr } from '../../../shared/i18n'
import { refShownIn } from '../../../shared/book-name'
import { baseLanguage, sermonLanguage } from '../../../shared/languages'
import { dialog } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { refuseSales } from '../../app-store'
import { setNumbering } from './books'
import { formatRef, parseReferences, parseTypedReference, writtenReferences } from './parser'
import { setHeardLanguage } from './spoken'
import { BibleStore, normaliseId } from './store'
import {
  MAX_RESIDENT as MAX_VERSIONS_WARM,
  buildIndex,
  dropIndex,
  query as queryVectors,
  scheduleIndex,
  type EmbedDeps
} from './embed'
import { dropTextIndex, neighboursToResults, runSearch, warmTextIndex, type SemanticFn } from './search'
import { REVALIDATE_RETRY_MS, revalidationDue, verdicts } from './licensed'
import { log } from '../../log'
import type { ServiceContext, ServiceModule } from '../../context'
import type {
  BibleBook,
  BibleBuyResult,
  BibleTranslation,
  SearchQuery,
  SearchResult,
  Verse,
  VerseRef
} from '@shared/types'
import type { SaveDialogResult } from '@shared/ipc'

/** Neighbours to ask the vector index for when the caller did not say. */
const DEFAULT_SEMANTIC_LIMIT = 5
/** Between the quiet builds of the other installed versions, so they never pile up. */
const OTHER_INDEX_STAGGER_MS = 15_000
/** After transcription starts, before paraphrase detection's index is read in. */
const PARAPHRASE_WARM_DELAY_MS = 10_000
/** After launch, before the word index of the version in use is built: the window's first work comes first. */
const TEXT_INDEX_WARM_DELAY_MS = 8_000

let store: BibleStore | null = null
let deps: EmbedDeps | null = null
let ctxRef: ServiceContext | null = null
let textWarmTimer: NodeJS.Timeout | null = null

/* ----------------------------------------------------- licensed upkeep */

/** When a revalidation last reached the store, and when one was last tried. */
let lastCheckOk: number | null = null
let lastCheckTry: number | null = null
let checkTimer: NodeJS.Timeout | null = null

/**
 * The installed translations changed: a library change that names none of
 * the library.
 *
 * It used to be a bare `library:changed`, which reads as "anything may have
 * changed", so every window fetched the whole library — songs, playlists,
 * media, tens of megabytes for a large church — because a Bible was
 * installed. The Bible screen, which lists the translations, listens for a
 * change that names nothing and reads them again.
 */
const translationsChanged = (ctx: ServiceContext): void => ctx.emit({ type: 'library:changed', collections: [] })
let checking = false
let unsubscribeRevoked: (() => void) | null = null

/**
 * Takes the stars off translations that are no longer installed.
 *
 * A star is for the picker, which lists what is installed. One left on a
 * removed translation still showed in the store's catalog, and came back
 * with it if it was installed again.
 */
const dropStaleStars = async (ctx: ServiceContext, active: BibleStore): Promise<void> => {
  const starred = ctx.settings().bible.starred
  if (!Array.isArray(starred) || starred.length === 0) return
  const installed = new Set(active.installed().map((t) => normaliseId(t.id)))
  const kept = starred.filter((id) => installed.has(normaliseId(id)))
  if (kept.length !== starred.length) await ctx.patchSettings({ bible: { starred: kept } })
}

/**
 * Removes a licensed translation the server has taken back. Follows the
 * uninstall rule for the default (it moves to what is left), but not the
 * "never the last one" rule: a translation the church no longer holds a
 * licence for cannot stay just because it is the only one.
 */
const removeLicensed = async (ctx: ServiceContext, active: BibleStore, id: string, notice: string): Promise<void> => {
  const key = normaliseId(id)
  if (!active.isLicensed(key)) return
  dropTextIndex(key)
  dropIndex(key)
  await active.uninstall(key)
  translationsChanged(ctx)
  await dropStaleStars(ctx, active)
  if (normaliseId(ctx.settings().bible.defaultTranslation) === key) {
    const next = active.resolve('')
    if (next) await ctx.patchSettings({ bible: { defaultTranslation: next } })
  }
  // It was the only one: put a public-domain KJV back rather than leave no Bible at all.
  if (active.installed().length === 0) void active.ensureAny()
  ctx.toast('info', notice)
  log.info(`bible: removed licensed ${key} (${notice})`)
}

/**
 * Asks the store what this church still holds, and acts on the answer.
 *
 * Runs at start and then daily. Only an explicit refunded or revoked removes a
 * translation; a store that cannot be reached, or a computer that is signed
 * out, changes nothing — a church must be able to run a service offline.
 */
const revalidate = async (ctx: ServiceContext, active: BibleStore): Promise<void> => {
  if (checking || active.licensedInstalled().length === 0) return
  if (!ctx.services.account?.state().signedIn) return
  checking = true
  lastCheckTry = Date.now()
  try {
    const answer = await active.askStore()
    if (!answer) return
    lastCheckOk = Date.now()
    if (!answer.signedIn) return
    await applyStoreAnswer(ctx, active, answer.entries)
  } catch (err) {
    log.warn('bible: licence check failed', err)
  } finally {
    checking = false
  }
}

const applyStoreAnswer = async (
  ctx: ServiceContext,
  active: BibleStore,
  entries: Parameters<typeof verdicts>[1]
): Promise<void> => {
  const verdict = verdicts(active.licensedInstalled(), entries)
  for (const update of verdict.refresh) await active.refreshLicensed(update)
  for (const { id, reason } of verdict.remove) {
    await removeLicensed(
      ctx,
      active,
      id,
      reason === 'refunded' ? tr('{id} was refunded and has been removed.', { id }) : tr('{id} is no longer licensed and has been removed.', { id })
    )
  }
  if (verdict.refresh.length > 0) translationsChanged(ctx)
}

/* ------------------------------------------------ the sermon's language */

/** A list stepped through with the arrow keys comes to rest before anything is downloaded. */
const LANGUAGE_SETTLES_MS = 2_000

let following: Promise<void> | null = null
let followTimer: NodeJS.Timeout | null = null
let unsubscribeLanguage: (() => void) | null = null

/**
 * Puts the default translation in the language the church preaches in.
 *
 * The translation that comes with the app is English, so the verses heard in
 * a Spanish sermon went up in English until somebody thought to look for the
 * reason in Settings. As the sermon's language changes, the default moves to
 * a translation in it: one that is installed, else the free one, downloaded.
 * Once for each change, so a translation picked by hand stays; a download that
 * failed, which `install` has said, is tried again at the next launch or Start.
 */
const follow = async (ctx: ServiceContext, active: BibleStore): Promise<void> => {
  for (;;) {
    const language = baseLanguage(sermonLanguage(ctx.settings()))
    if (language === ctx.settings().bible.language) return
    // The default comes first, so one already in the language is kept.
    let id = active.installed().find((t) => baseLanguage(t.language) === language)?.id
    const free = id ? null : active.freeIn(language)
    if (free) {
      id = (await active.install(free)).id
      dropTextIndex(id)
      dropIndex(id)
      translationsChanged(ctx)
      // Another language was chosen, or a translation picked, while it downloaded.
      if (language !== baseLanguage(sermonLanguage(ctx.settings())) || language === ctx.settings().bible.language) continue
    }
    await ctx.patchSettings({ bible: { language, ...(id ? { defaultTranslation: id } : {}) } })
    log.info(`bible: the sermon is in ${language}; the default translation is ${ctx.settings().bible.defaultTranslation}`)
    return
  }
}

const followLanguage = (ctx: ServiceContext, active: BibleStore): Promise<void> =>
  (following ??= follow(ctx, active)
    .catch((err: unknown) => log.warn('bible: no translation in the sermon’s language yet', err))
    .finally(() => {
      following = null
    }))

/** Reads references against the chapters and verses of the default translation; English ones all go by the King James's. */
const numberAsDefault = async (ctx: ServiceContext, active: BibleStore): Promise<void> => {
  const id = ctx.settings().bible.defaultTranslation
  const doc = await active.load(id)
  if (id !== ctx.settings().bible.defaultTranslation) return
  setNumbering(doc && baseLanguage(doc.translation.language || 'en') !== 'en' ? doc.books : null)
}

/* ------------------------------------------------------------- semantic */

/** Vector search, mapped back onto verses. Empty while an index is building. */
const semanticSearch: SemanticFn = async (text, translation, threshold, limit) => {
  const active = store
  const embedDeps = deps
  if (!active || !embedDeps) return []
  const id = active.resolve(translation)
  if (!id) return []
  const doc = await active.load(id)
  if (!doc) return []
  const want = Math.max(1, Math.min(200, Math.trunc(limit) || DEFAULT_SEMANTIC_LIMIT))
  const neighbours = await queryVectors(embedDeps, id, text, want)
  if (neighbours.length === 0) return []
  return neighboursToResults(active, doc, text, neighbours, threshold, want)
}

/* ------------------------------------------------------------- the module */

const mod: ServiceModule = {
  name: 'bible',

  async register(ctx: ServiceContext): Promise<void> {
    ctxRef = ctx
    const active = new BibleStore(ctx)
    store = active
    deps = { ctx, store: active }
    const embedDeps = deps

    let opened = false
    try {
      await active.init()
      opened = true
    } catch (err) {
      log.error('bible: the translation folder could not be opened', err)
      ctx.toast('error', tr('Could not open the Bible folder.'))
    }
    // Stars left on translations removed before removing took them off; never with the folder unread.
    if (opened) await dropStaleStars(ctx, active).catch((err) => log.warn('bible: stale stars were not cleared', err))

    /** Both indexes are derived from the file; a rewrite invalidates them. */
    const forget = (id: string): void => {
      const key = normaliseId(id)
      dropTextIndex(key)
      dropIndex(key)
    }

    const renumber = (): void => void numberAsDefault(ctx, active).catch((err) => log.warn('bible: the default translation was not read', err))

    let seen = ctx.settings()
    setHeardLanguage(sermonLanguage(seen))
    unsubscribeLanguage = ctx.onSettingsChanged((next) => {
      setHeardLanguage(sermonLanguage(next))
      const moved = next.bible.defaultTranslation !== seen.bible.defaultTranslation
      const picked = moved && next.bible.language === seen.bible.language
      seen = next
      if (moved) renumber()
      const language = baseLanguage(sermonLanguage(next))
      if (language === next.bible.language) return
      if (picked) {
        void ctx.patchSettings({ bible: { language } })
        return
      }
      if (followTimer) clearTimeout(followTimer)
      followTimer = setTimeout(() => void followLanguage(ctx, active), LANGUAGE_SETTLES_MS)
    })

    if (opened) {
      void active
        .repairDownloads()
        .then((ids) => {
          for (const id of ids) forget(id)
          if (ids.length === 0) return
          renumber()
          translationsChanged(ctx)
        })
        .catch((err) => log.warn('bible: a translation was not repaired', err))
    }

    /* ------------------------------------------------------ translations */

    ctx.handle('bible:translations', async (): Promise<BibleTranslation[]> => active.installed())

    ctx.handle('bible:catalog', async (sourceUrl?: string): Promise<BibleTranslation[]> => {
      try {
        if (typeof sourceUrl === 'string' && sourceUrl.trim()) return await active.catalog(sourceUrl)
        /*
         * Opening the window is a licence check too: the store's answer comes
         * with what this church holds, and a refund it reports is acted on
         * now rather than at the next daily check.
         */
        const answer = await active.askStore()
        if (answer) lastCheckOk = Date.now()
        if (answer?.signedIn) await applyStoreAnswer(ctx, active, answer.entries)
        return await active.catalog(undefined, answer)
      } catch (err) {
        log.error('bible: catalog failed', err)
        // A named source failing is the operator's problem to see; the built-in
        // list failing is ours, so fall back to what is already installed.
        if (sourceUrl && sourceUrl.trim()) throw err instanceof Error ? err : new Error(String(err))
        ctx.toast('error', tr('Could not load the translation list. Check the internet connection.'))
        return active.installed()
      }
    })

    ctx.handle('bible:install', async (id: string): Promise<BibleTranslation> => {
      const installed = await active.install(id)
      forget(installed.id)
      renumber()
      translationsChanged(ctx)
      return installed
    })

    /* Checkout opens in the browser; the purchase arrives through the store's next answer. */
    ctx.handle('bible:buy', async (id: string): Promise<BibleBuyResult> => {
      refuseSales()
      return active.buy(id)
    })

    /*
     * One rule, and Settings and the translations window both follow it: any
     * translation can be removed — the bundled KJV and the default included —
     * except the last one. Without a translation every verse lookup, every
     * detection and the whole Bible screen go empty, and the operator has no
     * way back without a download. Removing the default moves the default to
     * the KJV when it is there, else to what is left.
     */
    ctx.handle('bible:uninstall', async (id: string): Promise<void> => {
      const installed = active.installed()
      if (installed.length <= 1 && installed.some((t) => normaliseId(t.id) === normaliseId(id))) {
        ctx.toast('warn', tr('Install another translation first.'))
        return
      }

      forget(id)
      await active.uninstall(id)
      translationsChanged(ctx)
      await dropStaleStars(ctx, active)
      const settings = ctx.settings()
      if (normaliseId(settings.bible.defaultTranslation) === normaliseId(id)) {
        const next = active.resolve('')
        if (next) await ctx.patchSettings({ bible: { defaultTranslation: next } })
      }
    })

    ctx.handle('bible:importFile', async (paths?: string[]): Promise<BibleTranslation[]> => {
      const imported = await active.importWithDialog(paths)
      for (const translation of imported) forget(translation.id)
      if (imported.length > 0) {
        renumber()
        translationsChanged(ctx)
      }
      return imported
    })

    /* ------------------------------------------------------------ verses */

    ctx.handle('bible:books', async (translation: string): Promise<BibleBook[]> =>
      active.booksOf(translation)
    )

    ctx.handle(
      'bible:chapter',
      async (translation: string, book: string, chapter: number): Promise<Verse[]> =>
        active.chapter(translation, book, chapter)
    )

    ctx.handle('bible:verses', async (translation: string, ref: VerseRef): Promise<Verse[]> =>
      active.verses(translation, ref)
    )

    // Only typed text comes here (chapter browser, palette, assistant), so books may be abbreviated.
    ctx.handle('bible:parseRef', async (text: string): Promise<VerseRef[]> => {
      try {
        return parseTypedReference(text ?? '')
      } catch (err) {
        log.warn('bible: reference parse failed', err)
        return []
      }
    })

    /* ------------------------------------------------------------ search */

    ctx.handle('bible:search', async (q: SearchQuery): Promise<SearchResult[]> => {
      try {
        return await runSearch(embedDeps, q, semanticSearch)
      } catch (err) {
        log.error('bible: search failed', err)
        ctx.toast('error', tr('That search could not be completed.'))
        return []
      }
    })

    ctx.handle(
      'bible:compare',
      async (ref: string, translations: string[]): Promise<Record<string, Verse[]>> => {
        const out: Record<string, Verse[]> = {}
        const refs = parseTypedReference(ref ?? '')
        const wanted = Array.isArray(translations) ? translations : []
        if (refs.length === 0) {
          for (const raw of wanted) out[normaliseId(raw) || raw] = []
          return out
        }
        for (const raw of wanted) {
          const id = normaliseId(raw) || raw
          if (out[id]) continue
          out[id] = active.has(id) ? active.verses(id, refs[0]) : []
        }
        return out
      }
    )

    ctx.handle('bible:buildIndex', async (translation: string): Promise<{ ok: boolean; vectors: number }> => {
      const id = active.resolve(translation)
      if (!id || !active.has(id)) {
        ctx.toast('warn', tr('That translation is not installed.'))
        return { ok: false, vectors: 0 }
      }
      const result = await buildIndex(embedDeps, id, (percent, message) => {
        ctx.toast(percent >= 100 ? 'success' : 'info', message)
      })
      if (!result.ok) ctx.toast('error', tr('Could not prepare verse matching.'))
      return result
    })

    /*
     * A native save dialog, not a browser download: the Detected panel used to
     * trigger one with `<a download>` and toast success the instant it clicked
     * the link, before the browser had written anything — a cancelled or
     * failed save still read as "Exported". This reports what actually
     * happened, the same way `doc:export` and `transcribe:exportSession` do.
     */
    ctx.handle('bible:exportDetections', async (text: string): Promise<SaveDialogResult> => {
      const options = {
        title: tr('Export detected verses'),
        defaultPath: 'detected-verses.txt',
        filters: [{ name: tr('Text'), extensions: ['txt'] }]
      }
      let target: string
      if (process.env.AUTOSERMON_E2E === '1') {
        const dir = path.join(os.tmpdir(), 'autosermon-e2e-out')
        await fs.mkdir(dir, { recursive: true })
        target = path.join(dir, 'detected-verses.txt')
      } else {
        const win = ctx.mainWindow()
        const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
        if (result.canceled || !result.filePath) return { canceled: true, path: null }
        target = result.filePath
      }
      try {
        await fs.writeFile(target, text, 'utf8')
        ctx.toast('success', tr('Exported to {file}.', { file: path.basename(target) }))
        return { canceled: false, path: target }
      } catch (err) {
        ctx.toast('error', tr('Export failed: {reason}', { reason: err instanceof Error ? err.message : String(err) }))
        return { canceled: true, path: null }
      }
    })

    /* ------------------------------------------------ cross-service surface */

    ctx.services.bible = {
      parse: (text: string): VerseRef[] => {
        try {
          return parseReferences(text ?? '')
        } catch {
          return []
        }
      },
      parseTyped: (text: string): VerseRef[] => {
        try {
          return parseTypedReference(text ?? '')
        } catch {
          return []
        }
      },
      parseWritten: (text: string): VerseRef[] => {
        try {
          return writtenReferences(text ?? '')
        } catch {
          return []
        }
      },
      verses: (translation: string, ref: VerseRef): Verse[] => {
        try {
          return active.verses(translation, ref)
        } catch (err) {
          log.warn('bible: verse lookup failed', err)
          return []
        }
      },
      refShown: (ref: VerseRef, translation?: string): string => {
        const text = formatRef(ref)
        try {
          return refShownIn(text, active.booksOf(translation ?? ctx.settings().bible.defaultTranslation))
        } catch {
          return text
        }
      },
      /** The translation a request resolves to is licensed: served a passage at a time, shown with its abbreviation. */
      isLicensed: (translation: string): boolean => active.isLicensed(active.resolve(translation ?? '')),
      verseAfter: (translation, at) => {
        try {
          return active.verseAfter(translation, at)
        } catch (err) {
          log.warn('bible: next verse lookup failed', err)
          return null
        }
      },
      warm: (translation: string): Promise<boolean> => active.warm(translation).catch(() => false),
      search: (q: SearchQuery): Promise<SearchResult[]> => runSearch(embedDeps, q, semanticSearch),
      installed: (): BibleTranslation[] => active.installed(),
      semantic: (
        text: string,
        translation: string,
        threshold: number,
        limit?: number
      ): Promise<SearchResult[]> =>
        semanticSearch(text, translation, threshold, limit ?? DEFAULT_SEMANTIC_LIMIT),
      warmParaphrase: (): void => {
        void followLanguage(ctx, active)
        if (!ctx.settings().bible.paraphrase.enabled) return
        const inUse = ctx.settings().bible.defaultTranslation
        /*
         * The version in use first, once the engine has had the first seconds
         * to itself: reading the index in stalls this process for a fifth of a
         * second, and building it (a first run) takes seconds of it, while the
         * speech engine is loading and the first line is on its way. A
         * paraphrase asked for before then reads or builds it on the spot.
         */
        // Quietly: it is the app's own preparation, and nothing waits on the operator.
        scheduleIndex(embedDeps, inUse, PARAPHRASE_WARM_DELAY_MS, true)
        /*
         * And the other installed versions, one after another and without a
         * word to the operator, so a switch mid-service — a version the
         * preacher names, or one the operator picks — has its text and its
         * index ready. The first build of each is a second or two of work,
         * done once and kept on disk.
         */
        const others = active
          .installed()
          .map((t) => t.id)
          .filter((id) => normaliseId(id) !== normaliseId(inUse))
          .slice(0, MAX_VERSIONS_WARM - 1)
        others.forEach((id, i) =>
          scheduleIndex(embedDeps, id, PARAPHRASE_WARM_DELAY_MS + (i + 1) * OTHER_INDEX_STAGGER_MS, true)
        )
      }
    }
  },

  async ready(): Promise<void> {
    const active = store
    const embedDeps = deps
    const ctx = ctxRef
    if (!active || !embedDeps || !ctx) return

    // A first run with no bundled payload: fetch a KJV without holding up the
    // window. Everything else in the app works while this runs.
    void active
      .ensureAny()
      .then(async () => {
        if (active.installed().length === 0) return
        // Warm the default translation now, off the hot path: verse lookup is
        // synchronous for its callers, and a cold read mid-sermon would stall.
        // The Bible screen opens on it, so it is wanted at launch anyway.
        await numberAsDefault(ctx, active)
        void followLanguage(ctx, active)
        /*
         * And its word index, a slice at a time once launch has settled: built
         * by the first search instead, it held this process — and every slide
         * click waiting on it — for about a quarter of a second.
         */
        textWarmTimer = setTimeout(() => {
          textWarmTimer = null
          void active
            .load(ctx.settings().bible.defaultTranslation)
            .then((doc) => (doc ? warmTextIndex(doc) : undefined))
            .catch((err) => log.warn('bible: the word index was not prepared', err))
        }, TEXT_INDEX_WARM_DELAY_MS)
        /*
         * Paraphrase detection's vectors are not touched here. They were read
         * in (or built, on a first run, with a toast either side) moments
         * after every launch, and every other installed version after them —
         * about 15 MB of memory each, and a fifth of a second's stall of this
         * process each, for a feature that only runs while transcribing. They
         * are got ready when transcription starts (warmParaphrase, below), and
         * a semantic search asked for before then builds what it needs itself.
         */
      })
      .catch((err) => log.error('bible: background setup failed', err))

    /*
     * Licensed translations: checked with the store shortly after start, then
     * whenever a day has passed since the last answer — tried hourly, so a
     * computer that was offline checks soon after it is back.
     */
    const tick = (): void => {
      if (!revalidationDue(lastCheckOk, lastCheckTry, Date.now())) return
      void revalidate(ctx, active)
    }
    setTimeout(tick, 5_000)
    checkTimer = setInterval(tick, REVALIDATE_RETRY_MS)

    /*
     * Signed out BY THE SERVER — revoked in the workspace, which is what frees
     * this computer's place on a licence — the licensed copies go too. The
     * operator's own sign-out keeps them: the place is still held.
     */
    unsubscribeRevoked =
      ctx.services.account?.onRevoked(() => {
        for (const t of active.licensedInstalled()) {
          void removeLicensed(ctx, active, t.id, tr('{id} was removed because this computer was signed out.', { id: t.id }))
        }
      }) ?? null
  },

  dispose(): void {
    if (checkTimer) clearInterval(checkTimer)
    checkTimer = null
    if (textWarmTimer) clearTimeout(textWarmTimer)
    textWarmTimer = null
    if (followTimer) clearTimeout(followTimer)
    followTimer = null
    unsubscribeLanguage?.()
    unsubscribeLanguage = null
    unsubscribeRevoked?.()
    unsubscribeRevoked = null
    const active = store
    if (active) {
      for (const translation of active.installed()) {
        dropTextIndex(translation.id)
        dropIndex(translation.id)
      }
    }
    store = null
    deps = null
    ctxRef = null
  }
}

export default mod
