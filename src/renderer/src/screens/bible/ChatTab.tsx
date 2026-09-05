/**
 * The Chat tab: the running search-history conversation plus the composer.
 *
 * The composer understands the inline translation syntax from the design —
 * "@NKJV", "/KJV", a trailing "John 3:16 NLT", and "Pro 4:20 NLT/MSG", which
 * opens the compare view instead of searching.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { BibleTranslation, Verse } from '@shared/types'
import { Button, Segmented, Spinner, cx, useMenu, useToast } from '@/components/ui'
import { useStore } from '@/store'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { VerseCard, useVerseActions, verseMenuItems } from './VerseCard'
import { OfflineFallback } from './OfflineFallback'
import s from './bible.module.css'

/** Recognised even before the installed list has loaded. */
const FALLBACK_ABBRS = [
  'KJV', 'NKJV', 'NIV', 'ESV', 'NLT', 'MSG', 'ASV', 'WEB', 'AMP', 'CSB',
  'NASB', 'RSV', 'NRSV', 'GNT', 'CEV', 'YLT', 'DARBY', 'DRA', 'OEB-CW', 'OEB-US'
]

const SUGGESTIONS = ['John 3:16', 'in the beginning', 'Psalm 23', 'love your enemies']

export interface InlineQuery {
  /** The query with any translation tokens removed. */
  text: string
  translation?: string
  /** Two or more translations, e.g. "Pro 4:20 NLT/MSG". */
  compare?: string[]
}

/**
 * Pulls translation tokens out of a raw query. Prefixed tokens ("@NKJV",
 * "/KJV") and slash pairs ("NLT/MSG") are honoured anywhere; a bare abbreviation
 * only counts when it trails the reference.
 */
export function parseInlineTranslation(raw: string, known: string[]): InlineQuery {
  const set = new Set([...known, ...FALLBACK_ABBRS].map((k) => k.toUpperCase()))
  const tokens = raw.trim().split(/\s+/).filter(Boolean)
  const kept: string[] = []
  let translation: string | undefined
  let compare: string[] | undefined

  tokens.forEach((tok, i) => {
    const prefixed = tok.startsWith('@') || tok.startsWith('/')
    const body = prefixed ? tok.slice(1) : tok
    const parts = body.split('/').filter(Boolean)
    const allKnown = parts.length > 0 && parts.every((p) => set.has(p.toUpperCase()))
    if (allKnown && (prefixed || parts.length > 1 || i === tokens.length - 1)) {
      if (parts.length > 1) compare = parts.map((p) => p.toUpperCase())
      else translation = parts[0].toUpperCase()
      return
    }
    kept.push(tok)
  })

  return { text: kept.join(' ').trim(), translation, compare }
}

export interface ChatTabProps {
  translations: BibleTranslation[]
}

export const ChatTab: React.FC<ChatTabProps> = ({ translations }) => {
  const entries = useStore((st) => st.chatEntries)
  const translation = useStore((st) => st.translation)
  const setTranslation = useStore((st) => st.setTranslation)
  const runSearch = useStore((st) => st.runSearch)
  const clearHistory = useStore((st) => st.clearHistory)
  const selectedRef = useStore((st) => st.selectedChatVerse)
  const bibleSearchLocal = useStore((st) => st.bibleSearchLocal)
  /*
   * Only AutoSermon's own hosted tier spends the subscription. A church using
   * its own OpenAI or Gemini key is paying that bill directly, so gating them
   * out of Cloud search would be charging them twice for nothing. The main
   * process draws the same line before it spends anything.
   */
  const smartSearch = useAiEntitlement('smartBibleSearch', 'credits')
  const setBibleSearchLocal = useStore((st) => st.setBibleSearchLocal)
  const updateHistory = useStore((st) => st.updateHistory)
  const settings = useStore((st) => st.settings)
  const patchSettings = useStore((st) => st.patchSettings)
  const setOverlay = useStore((st) => st.setOverlay)

  const actions = useVerseActions()
  const { menu, openAt } = useMenu()
  const { push } = useToast()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const latestRef = useRef<HTMLElement>(null)

  const known = useMemo(() => translations.filter((t) => t.installed).map((t) => t.id), [translations])
  const noTranslations = translations.length > 0 && known.length === 0
  const hoverPreview = settings?.bible.general.hoverPreview ?? false
  const threshold = settings?.bible.threshold ?? 80

  /*
   * Bring the newest search to the TOP of the view, not the bottom.
   *
   * Results come back ranked, best first, so scrolling to the end of the list
   * parks the operator on the weakest match and makes them scroll up past
   * everything to reach the verse they actually asked for.
   */
  useEffect(() => {
    latestRef.current?.scrollIntoView({ block: 'start', behavior: entries.length > 1 ? 'smooth' : 'auto' })
  }, [entries.length, entries[entries.length - 1]?.loading])

  const select = (v: Verse): void => useStore.setState({ selectedChatVerse: v.ref })

  // Shift+Enter sends the selected result, which is what the verse menu promises.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || !e.shiftKey || e.defaultPrevented) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      const st = useStore.getState()
      const verse = st.chatEntries
        .flatMap((en) => en.results)
        .find((r) => r.verse.ref === st.selectedChatVerse)?.verse
      if (!verse) return
      e.preventDefault()
      void actions.goLiveVerses([verse], verse.ref, 'chat')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [actions])

  const search = async (raw: string): Promise<void> => {
    const parsed = parseInlineTranslation(raw, known)

    if (parsed.compare && parsed.compare.length > 1) {
      if (!parsed.text) {
        push('warn', 'Add a reference to compare, e.g. Pro 4:20 NLT/MSG.')
        return
      }
      const first = parsed.compare[0]
      if (first && first !== translation) await setTranslation(first)
      actions.compare(parsed.text)
      push('info', `Comparing ${parsed.compare.join(' and ')}.`)
      return
    }

    if (parsed.translation && parsed.translation !== translation) {
      if (known.length > 0 && !known.includes(parsed.translation)) {
        push('warn', `${parsed.translation} is not installed.`)
        setOverlay({ translationsModal: true })
        return
      }
      await setTranslation(parsed.translation)
      if (!parsed.text) {
        push('success', `Translation switched to ${parsed.translation}.`)
        return
      }
    }

    if (!parsed.text) return
    setBusy(true)
    try {
      await runSearch(parsed.text)
      if (!updateHistory) useStore.setState((st) => ({ chatEntries: st.chatEntries.slice(-1) }))
    } finally {
      setBusy(false)
    }
  }

  const submit = (e: React.FormEvent): void => {
    e.preventDefault()
    const raw = query.trim()
    if (!raw) return
    setQuery('')
    void search(raw)
  }

  /* ------------------------------------------------------------ render */

  return (
    <>
      <div className={cx(s.chatBody, 'scroll')}>
        <div className={s.historyHead}>
          <span className="label">Search history</span>
          <span style={{ flex: 1 }} />
          {entries.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              title="Clear the search history"
              onClick={() => {
                clearHistory()
                useStore.setState({ selectedChatVerse: null })
              }}
            >
              Clear
            </Button>
          )}
        </div>

        {entries.length === 0 && (
          <div className={s.chatEmpty}>
            {noTranslations ? (
              <>
                <p className={s.emptyCopy}>
                  No Bible translation is installed, so there is nothing to search yet.
                </p>
                <Button
                  variant="primary"
                  size="md"
                  title="Install Bible translations"
                  onClick={() => setOverlay({ translationsModal: true })}
                >
                  Install translations
                </Button>
              </>
            ) : (
              <>
                <p className={s.emptyCopy}>
                  Search by reference or phrase. Results land here so you can send any verse to the program in one
                  click.
                </p>
                <div className={s.suggestRow}>
                  {SUGGESTIONS.map((q) => (
                    <Button key={q} size="xs" title={`Search for “${q}”`} onClick={() => void search(q)}>
                      {q}
                    </Button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {entries.map((entry, i) => (
          <section
            key={entry.id}
            className={s.entry}
            ref={i === entries.length - 1 ? latestRef : undefined}
          >
            <div className={s.queryRow}>
              <button
                type="button"
                className={s.queryPill}
                title={`Search “${entry.query}” again`}
                onClick={() => void search(entry.query)}
              >
                {entry.query}
              </button>
            </div>

            {entry.loading && (
              <div className={s.stateRow}>
                <Spinner />
                Searching {translation} for “{entry.query}”…
              </div>
            )}

            {!entry.loading && entry.error && (
              <div className={cx(s.stateRow, s.errorRow)}>
                <span className={s.errorTitle}>Search failed.</span>
                <span style={{ flex: 1 }}>{entry.error}</span>
                <Button size="xs" title="Run this search again" onClick={() => void search(entry.query)}>
                  Try again
                </Button>
              </div>
            )}

            {!entry.loading && !entry.error && (
              <div className={s.foundLine}>
                Found {entry.results.length} verses
              </div>
            )}

            {!entry.loading && !entry.error && entry.results.length === 0 && (
              <div className={s.stateRow}>
                <span style={{ flex: 1 }}>
                  Nothing in {translation} matched “{entry.query}”. Lower the threshold, or use Cloud to match
                  on meaning rather than words.
                </span>
                <Button
                  size="xs"
                  title={
                    smartSearch.allowed
                      ? 'Run this again with AI meaning-matching'
                      : smartSearch.message
                  }
                  disabled={!bibleSearchLocal || !smartSearch.allowed}
                  onClick={() => {
                    setBibleSearchLocal(false)
                    void search(entry.query)
                  }}
                >
                  Try cloud
                </Button>
              </div>
            )}

            {entry.results.map((r) => (
              <VerseCard
                key={`${entry.id}:${r.verse.ref}`}
                verse={r.verse}
                highlights={r.highlights}
                selected={selectedRef === r.verse.ref}
                hoverPreview={hoverPreview}
                starred={actions.isStarred(r.verse.ref)}
                onStar={(v) => actions.toggleStar(v.ref, [v])}
                onSelect={select}
                onGoLive={(v) => {
                  select(v)
                  void actions.goLiveVerses([v], v.ref, 'chat')
                }}
                onMenu={(e, v) => {
                  select(v)
                  openAt(e, verseMenuItems(actions, { ref: v.ref, text: v.text, verses: [v], source: 'chat', includeOpenInBible: true }))
                }}
              />
            ))}
          </section>
        ))}
      </div>

      <div className={s.composer}>
        <form className={s.composerForm} onSubmit={submit}>
          <input
            className={s.composerInput}
            title="Search by reference or phrase"
            aria-label="Bible search"
            placeholder="Bible reference or phrase — e.g. John 3:16, or ‘in the beginning’"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button
            variant="primary"
            type="submit"
            className={s.searchBtn}
            disabled={busy || !query.trim() || noTranslations}
            title={noTranslations ? 'Install a translation before searching' : 'Search (Enter)'}
          >
            {busy ? <Spinner /> : 'Search'}
          </Button>
        </form>

        <div className={s.hintRow}>
          <span>
            Switch translation inline: <span className={s.hintCode}>@NKJV</span> or{' '}
            <span className={s.hintCode}>Pro 4:20 NLT/MSG</span> to compare
          </span>
          <span style={{ flex: 1 }} />
          <Segmented
            size="sm"
            className={s.segMd}
            value={bibleSearchLocal ? 'offline' : 'online'}
            onChange={(v) => {
              if (v === 'online' && !smartSearch.allowed) {
                push('info', smartSearch.message)
                return
              }
              setBibleSearchLocal(v === 'offline')
            }}
            options={[
              /*
                The same two words Settings uses. They were "Local" and
                "Cloud" here and "Offline" and "Online" there, for one setting,
                so the two pages read as different controls.
              */
              {
                value: 'offline',
                label: 'Offline',
                title: 'Word and reference search against the copy on this machine. Instant, works offline.'
              },
              {
                value: 'online',
                label: 'Online',
                title: smartSearch.allowed
                  ? 'Adds AI meaning-matching on top of the word search, so a paraphrase finds the verse. Uses your subscription credits.'
                  : smartSearch.message
              }
            ]}
          />
          <OfflineFallback when={!bibleSearchLocal} />
          <label className={s.threshold} title="Match threshold — edit the value">
            Threshold
            <input
              type="number"
              min={0}
              max={100}
              value={threshold}
              aria-label="Match threshold, percent"
              onChange={(e) =>
                void patchSettings({
                  bible: { threshold: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) }
                })
              }
            />
            <span className={s.thresholdPct}>%</span>
          </label>
        </div>
      </div>
      {menu}
    </>
  )
}
