/**
 * The Search tab: the search history plus the search box. (The store and this
 * file still call it "chat", which is what the tab was once named.)
 *
 * The composer understands the inline translation syntax from the design —
 * "@NKJV", "/KJV", a trailing "John 3:16 NLT", and "Pro 4:20 NLT/MSG", which
 * opens the compare view instead of searching.
 */
import { appLanguage, tr, trn } from '@shared/i18n'
import { spokenExamples } from '@shared/spoken-examples'
import { rich } from '@/lib/rich'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { BibleTranslation, SearchResult, Verse } from '@shared/types'
import { Button, Segmented, Spinner, cx, useMenu, useToast } from '@/components/ui'
import { useStore } from '@/store'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { useStableCallback } from '@/lib/useStableCallback'
import { dialogOpen, inModalDialog } from '@/lib/typing'
import { PercentField, VerseCard, useVerseActions, verseMenuItems } from './VerseCard'
import { OfflineFallback } from './OfflineFallback'
import s from './bible.module.css'

/**
 * Entries drawn, newest last. Every verse a sermon cites is added here as
 * well as every search, and every entry was drawn — and drawn again with
 * each new one.
 */
const HISTORY_SHOWN = 100

/**
 * The store's name for a card: the entry it is in and the verse it was found
 * as. A reference alone named every card with it — "John 3:16" searched in
 * KJV and again with @NIV — so both lit up, and Shift+Enter sent the older.
 */
const cardKey = (entryId: string, ref: string): string => `${entryId}\u0000${ref}`

/**
 * The verse the selected card shows, which its Prev and Next buttons may have
 * moved off the result it was found as. Shift+Enter sends this one. Cleared
 * when the tab opens: its cards open on the verses they were found as.
 */
let chosen: { key: string; verse: Verse } | null = null

interface ResultCardProps {
  entryId: string
  result: SearchResult
  selected: boolean
  starred: boolean
  onSelect: (key: string, v: Verse) => void
  onGoLive: (key: string, v: Verse) => void
  onMenu: (e: React.MouseEvent, key: string, v: Verse) => void
  onStar: (v: Verse) => void
}

/** One result, drawn again only when it changes: a new entry leaves the others alone. */
const ResultCard = React.memo(function ResultCard({
  entryId,
  result,
  selected,
  starred,
  onSelect,
  onGoLive,
  onMenu,
  onStar
}: ResultCardProps) {
  const key = cardKey(entryId, result.verse.ref)
  return (
    <VerseCard
      verse={result.verse}
      highlights={result.highlights}
      selected={selected}
      starred={starred}
      onStar={onStar}
      onSelect={(v) => onSelect(key, v)}
      onGoLive={(v) => onGoLive(key, v)}
      onMenu={(e, v) => onMenu(e, key, v)}
    />
  )
})

/**
 * Whether the end of `el` is inside the scrolled box's view: the operator is
 * at the tail, not reading further up in it (a long search's results).
 */
const endInView = (el: Element, box: Element): boolean =>
  el.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 1

/** Recognised even before the installed list has loaded. */
const FALLBACK_ABBRS = [
  'KJV', 'NKJV', 'NIV', 'ESV', 'NLT', 'MSG', 'ASV', 'WEB', 'AMP', 'CSB',
  'NASB', 'RSV', 'NRSV', 'GNT', 'CEV', 'YLT', 'DARBY', 'DRA', 'OEB-CW', 'OEB-US'
]

const suggestions = (): string[] => {
  const { reference, psalm } = spokenExamples(appLanguage())
  return [reference, tr('in the beginning'), psalm, tr('love your enemies')]
}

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
  const selectedKey = useStore((st) => st.selectedChatVerse)
  const bibleSearchLocal = useStore((st) => st.bibleSearchLocal)
  /*
   * Only AutoSermon's own hosted tier spends the subscription. A church using
   * its own OpenAI or Gemini key is paying that bill directly, so gating them
   * out of Cloud search would be charging them twice for nothing. The main
   * process draws the same line before it spends anything.
   */
  const smartSearch = useAiEntitlement()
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
  const bodyRef = useRef<HTMLDivElement>(null)

  const known = useMemo(() => translations.filter((t) => t.installed).map((t) => t.id), [translations])
  const noTranslations = translations.length > 0 && known.length === 0
  const threshold = settings?.bible.threshold ?? 80

  /*
   * With "Update history" off only the newest entry is shown, however it was
   * added: a search from the transcript or the palette, or a verse the
   * sermon cited, as well as one from this box.
   */
  const shown = useMemo(
    () => (updateHistory ? entries.slice(-HISTORY_SHOWN) : entries.slice(-1)),
    [entries, updateHistory]
  )
  const newest = shown[shown.length - 1]

  /*
   * Bring the newest search to the TOP of the view, not the bottom.
   *
   * Results come back ranked, best first, so scrolling to the end of the list
   * parks the operator on the weakest match and makes them scroll up past
   * everything to reach the verse they actually asked for.
   *
   * Only a search is brought into view whatever the operator is reading — it
   * was asked for, here or from the transcript or the palette, and starts out
   * searching. A verse the sermon cited is added on its own, several times a
   * sermon, and every one smooth-scrolled the operator away from the results
   * they were reading. It is followed only while the end of the entry before
   * it is in view, so an operator reading a long search's results stays put.
   */
  const followed = useRef<{ id: string | undefined; searched: boolean } | null>(null)
  useEffect(() => {
    const was = followed.current
    const id = newest?.id
    const target = latestRef.current
    const body = bodyRef.current
    if (!was) {
      followed.current = { id, searched: newest?.loading === true }
      target?.scrollIntoView({ block: 'start', behavior: 'auto' })
      return
    }
    if (id !== was.id) {
      // A search carries `loading` from the moment it starts; a mirrored verse never does.
      const searched = newest?.loading !== undefined
      followed.current = { id, searched }
      if (!searched && was.id && body) {
        const before = body.querySelector(`[data-entry="${CSS.escape(was.id)}"]`)
        // The new entry is appended below it, so this still reads where the operator was.
        if (before && !endInView(before, body)) return
      }
    } else if (!was.searched) {
      return
    }
    target?.scrollIntoView({ block: 'start', behavior: shown.length > 1 ? 'smooth' : 'auto' })
  }, [newest?.id, newest?.loading])

  // Cards open on the verses they were found as; see `chosen`.
  useEffect(() => {
    chosen = null
  }, [])

  const select = useStableCallback((key: string, v: Verse): void => {
    chosen = { key, verse: v }
    useStore.setState({ selectedChatVerse: key })
  })
  const goLiveCard = useStableCallback((key: string, v: Verse): void => {
    select(key, v)
    void actions.goLiveVerses([v], v.ref, 'chat')
  })
  const cardMenu = useStableCallback((e: React.MouseEvent, key: string, v: Verse): void => {
    select(key, v)
    openAt(e, verseMenuItems(actions, { ref: v.ref, text: v.text, verses: [v], source: 'chat', includeOpenInBible: true }))
  })
  const starCard = useStableCallback((v: Verse): void => actions.toggleStar(v.ref, [v]))

  /*
   * Shift+Enter sends the selected result, which is what the verse menu
   * promises: the card selected, in the version it was found in, at the verse
   * it shows.
   */
  const sendSelected = useStableCallback((e: KeyboardEvent): void => {
    if (e.key !== 'Enter' || !e.shiftKey || e.defaultPrevented) return
    const el = e.target as HTMLElement | null
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
    // A key pressed with a dialog open is the dialog's, never a verse sent live.
    if (inModalDialog(e.target) || dialogOpen()) return
    const st = useStore.getState()
    const key = st.selectedChatVerse
    if (!key) return
    const [entryId, ref] = key.split('\u0000')
    const found = st.chatEntries.find((en) => en.id === entryId)?.results.find((r) => r.verse.ref === ref)?.verse
    if (!found) return
    const verse = chosen?.key === key ? chosen.verse : found
    e.preventDefault()
    void actions.goLiveVerses([verse], verse.ref, 'chat')
  })
  useEffect(() => {
    window.addEventListener('keydown', sendSelected)
    return () => window.removeEventListener('keydown', sendSelected)
  }, [sendSelected])

  const search = async (raw: string, forceOnline = false): Promise<void> => {
    const parsed = parseInlineTranslation(raw, known)

    if (parsed.compare && parsed.compare.length > 1) {
      if (!parsed.text) {
        push('warn', tr('Add a reference to compare, e.g. Pro 4:20 NLT/MSG.'))
        return
      }
      // Compare is a one-off view, not a translation switch: it used to call
      // setTranslation(first), which saved the first version as the new
      // default just to look at both, and the modal only ever showed the
      // default plus whatever was starred — so "NLT/MSG" could silently
      // become the service's translation while never actually showing MSG.
      actions.compare(parsed.text, parsed.compare)
      push('info', tr('Comparing {translations}.', { translations: parsed.compare.reduce((first, second) => tr('{first} and {second}', { first, second })) }))
      return
    }

    if (parsed.translation && parsed.translation !== translation) {
      if (known.length > 0 && !known.includes(parsed.translation)) {
        push('warn', tr('{translation} is not installed.', { translation: parsed.translation }))
        setOverlay({ translationsModal: true })
        return
      }
      await setTranslation(parsed.translation)
      if (!parsed.text) {
        push('success', tr('Translation switched to {translation}.', { translation: parsed.translation }))
        return
      }
    }

    if (!parsed.text) return
    setBusy(true)
    try {
      await runSearch(parsed.text, forceOnline ? 'online' : undefined)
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
      <div ref={bodyRef} className={cx(s.chatBody, 'scroll')}>
        <div className={s.historyHead}>
          <span className="label">{tr('Search history')}</span>
          <span style={{ flex: 1 }} />
          {entries.length > 0 && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                clearHistory()
                chosen = null
                useStore.setState({ selectedChatVerse: null })
              }}
            >
              {tr('Clear')}
            </Button>
          )}
        </div>

        {entries.length === 0 && (
          <div className={s.chatEmpty}>
            {noTranslations ? (
              <>
                <p className={s.emptyCopy}>{tr('No translations installed')}</p>
                <Button variant="primary" size="md" onClick={() => setOverlay({ translationsModal: true })}>
                  {tr('Install translations')}
                </Button>
              </>
            ) : (
              <>
                <p className={s.emptyCopy}>{tr('Search by reference or phrase')}</p>
                <div className={s.suggestRow}>
                  {suggestions().map((q) => (
                    <Button key={q} size="xs" onClick={() => void search(q)}>
                      {q}
                    </Button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {shown.map((entry, i) => (
          <section
            key={entry.id}
            className={s.entry}
            data-entry={entry.id}
            ref={i === shown.length - 1 ? latestRef : undefined}
          >
            <div className={s.queryRow}>
              <button
                type="button"
                className={s.queryPill}
                title={tr('Search “{text}” again', { text: entry.query })}
                onClick={() => void search(entry.query)}
              >
                {entry.query}
              </button>
            </div>

            {entry.loading && (
              <div className={s.stateRow}>
                <Spinner />
                {tr('Searching {translation} for “{text}”…', { translation, text: entry.query })}
              </div>
            )}

            {!entry.loading && entry.error && (
              <div className={cx(s.stateRow, s.errorRow)}>
                <span className={s.errorTitle}>{tr('Search failed.')}</span>
                <span style={{ flex: 1 }}>{entry.error}</span>
                <Button size="xs" onClick={() => void search(entry.query)}>
                  {tr('Try again')}
                </Button>
              </div>
            )}

            {!entry.loading && !entry.error && (
              <div className={s.foundLine}>
                {trn(entry.results.length, 'Found {n} verse', 'Found {n} verses')}
              </div>
            )}

            {!entry.loading && !entry.error && entry.results.length === 0 && (
              <div className={s.stateRow}>
                <span style={{ flex: 1 }}>
                  {tr('No matches in {translation}. Try a lower threshold or online search.', { translation })}
                </span>
                <Button
                  size="xs"
                  title={smartSearch.allowed ? tr('Search again, matching by meaning') : smartSearch.message}
                  disabled={!bibleSearchLocal || !smartSearch.allowed}
                  // This one retry, not the default: it used to call
                  // setBibleSearchLocal(false), which saved Online as the
                  // search mode for every search after, not just this one.
                  onClick={() => void search(entry.query, true)}
                >
                  {tr('Try online')}
                </Button>
              </div>
            )}

            {entry.results.map((r) => (
              <ResultCard
                key={`${entry.id}:${r.verse.ref}`}
                entryId={entry.id}
                result={r}
                selected={selectedKey === cardKey(entry.id, r.verse.ref)}
                starred={actions.isStarred(r.verse.ref)}
                onStar={starCard}
                onSelect={select}
                onGoLive={goLiveCard}
                onMenu={cardMenu}
              />
            ))}
          </section>
        ))}
      </div>

      <div className={s.composer}>
        <form className={s.composerForm} onSubmit={submit}>
          <input
            className={s.composerInput}
            aria-label={tr('Bible search')}
            placeholder={tr('Bible reference or phrase')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button
            variant="primary"
            type="submit"
            className={s.searchBtn}
            disabled={busy || !query.trim() || noTranslations}
            title={noTranslations ? tr('Install a translation before searching') : tr('Search (Enter)')}
          >
            {busy ? <Spinner /> : tr('Search')}
          </Button>
        </form>

        <div className={s.hintRow}>
          <span>
            {rich('{version} switches translation · {versions} compares', {
              version: <span className={s.hintCode}>@NKJV</span>,
              versions: <span className={s.hintCode}>Pro 4:20 NLT/MSG</span>
            })}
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
                label: tr('Offline'),
                title: tr('Match words and references')
              },
              {
                value: 'online',
                label: tr('Online'),
                title: smartSearch.allowed ? tr('Also match by meaning with AI (uses credits)') : smartSearch.message
              }
            ]}
          />
          {/* Only Online search asks the provider anything. */}
          <OfflineFallback when={!bibleSearchLocal} />
          <label className={s.threshold} title={tr('Minimum match score')}>
            {tr('Threshold')}
            <PercentField
              value={threshold}
              aria-label={tr('Match threshold, percent')}
              onCommit={(v) => void patchSettings({ bible: { threshold: v } })}
            />
            <span className={s.thresholdPct}>%</span>
          </label>
        </div>
      </div>
      {menu}
    </>
  )
}
