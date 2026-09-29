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
import { parseReferences } from './parser'
import { BibleStore, normaliseId } from './store'
import {
  buildIndex,
  dropIndex,
  query as queryVectors,
  scheduleIndex,
  type EmbedDeps
} from './embed'
import { dropTextIndex, neighboursToResults, runSearch, type SemanticFn } from './search'
import { log } from '../../log'
import type { ServiceContext, ServiceModule } from '../../context'
import type {
  BibleBook,
  BibleTranslation,
  SearchQuery,
  SearchResult,
  Verse,
  VerseRef
} from '@shared/types'

/** Neighbours to ask the vector index for when the caller did not say. */
const DEFAULT_SEMANTIC_LIMIT = 5
/** Long enough after launch that nothing competes with the first paint. */
/** Short: the index is what paraphrase detection needs, so start it promptly. */
const INDEX_WARMUP_MS = 1200

let store: BibleStore | null = null
let deps: EmbedDeps | null = null
let ctxRef: ServiceContext | null = null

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

    try {
      await active.init()
    } catch (err) {
      log.error('bible: the translation folder could not be opened', err)
      ctx.toast('error', 'Could not open the Bible folder.')
    }

    /** Both indexes are derived from the file; a rewrite invalidates them. */
    const forget = (id: string): void => {
      const key = normaliseId(id)
      dropTextIndex(key)
      dropIndex(key)
    }

    /* ------------------------------------------------------ translations */

    ctx.handle('bible:translations', async (): Promise<BibleTranslation[]> => active.installed())

    ctx.handle('bible:catalog', async (sourceUrl?: string): Promise<BibleTranslation[]> => {
      try {
        return await active.catalog(sourceUrl)
      } catch (err) {
        log.error('bible: catalog failed', err)
        // A named source failing is the operator's problem to see; the built-in
        // list failing is ours, so fall back to what is already installed.
        if (sourceUrl && sourceUrl.trim()) throw err instanceof Error ? err : new Error(String(err))
        ctx.toast('error', 'The translation catalog could not be loaded.')
        return active.installed()
      }
    })

    ctx.handle('bible:install', async (id: string): Promise<BibleTranslation> => {
      const installed = await active.install(id)
      forget(installed.id)
      ctx.emit({ type: 'library:changed' })
      return installed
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
        ctx.toast('warn', 'That is your only Bible translation. Install another before removing this one.')
        return
      }

      forget(id)
      await active.uninstall(id)
      ctx.emit({ type: 'library:changed' })
      const settings = ctx.settings()
      if (normaliseId(settings.bible.defaultTranslation) === normaliseId(id)) {
        const next = active.resolve('')
        if (next) await ctx.patchSettings({ bible: { defaultTranslation: next } })
      }
    })

    ctx.handle('bible:importFile', async (paths?: string[]): Promise<BibleTranslation[]> => {
      const imported = await active.importWithDialog(paths)
      for (const translation of imported) forget(translation.id)
      if (imported.length > 0) ctx.emit({ type: 'library:changed' })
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

    ctx.handle('bible:parseRef', async (text: string): Promise<VerseRef[]> => {
      try {
        return parseReferences(text ?? '')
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
        ctx.toast('error', 'That search could not be completed.')
        return []
      }
    })

    ctx.handle(
      'bible:compare',
      async (ref: string, translations: string[]): Promise<Record<string, Verse[]>> => {
        const out: Record<string, Verse[]> = {}
        const refs = parseReferences(ref ?? '')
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
        ctx.toast('warn', 'That translation is not installed.')
        return { ok: false, vectors: 0 }
      }
      const result = await buildIndex(embedDeps, id, (percent, message) => {
        ctx.toast(percent >= 100 ? 'success' : 'info', message)
      })
      if (!result.ok) ctx.toast('error', 'Could not prepare verse matching.')
      return result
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
      verses: (translation: string, ref: VerseRef): Verse[] => {
        try {
          return active.verses(translation, ref)
        } catch (err) {
          log.warn('bible: verse lookup failed', err)
          return []
        }
      },
      search: (q: SearchQuery): Promise<SearchResult[]> => runSearch(embedDeps, q, semanticSearch),
      installed: (): BibleTranslation[] => active.installed(),
      semantic: (
        text: string,
        translation: string,
        threshold: number,
        limit?: number
      ): Promise<SearchResult[]> =>
        semanticSearch(text, translation, threshold, limit ?? DEFAULT_SEMANTIC_LIMIT)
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
        await active.load(ctx.settings().bible.defaultTranslation)
        // Paraphrase detection needs vectors; build them while it is quiet.
        if (ctx.settings().bible.paraphrase.enabled) {
          scheduleIndex(embedDeps, ctx.settings().bible.defaultTranslation, INDEX_WARMUP_MS)
        }
      })
      .catch((err) => log.error('bible: background setup failed', err))
  },

  dispose(): void {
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
