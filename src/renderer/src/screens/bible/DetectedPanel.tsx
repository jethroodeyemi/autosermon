/**
 * The Detected rail: scripture the transcript triggered, plus AI notes,
 * merged into one time-ordered feed with the auto-live / paraphrase / AI note
 * switches that govern how the feed fills.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AiNote, Detection } from '@shared/types'
import {
  Button,
  ConfirmDialog,
  Segmented,
  Toggle,
  cx,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { HELD_BACK, heldBack } from '@/lib/heldNotes'
import { onScreen } from '@/lib/live'
import { useStableCallback } from '@/lib/useStableCallback'
import { useStore, type DetFilter } from '@/store'
import { PercentField, preview, useVerseActions } from './VerseCard'
import { feedTime } from './feedTime'
import s from './bible.module.css'
import { keyLabel } from '@/lib/chord'

const FILTERS: Array<{ value: DetFilter; label: string; title: string }> = [
  { value: 'All', label: 'All', title: 'Verses and notes' },
  { value: 'Verses', label: 'Verses', title: 'Detected verses' },
  { value: 'AI Notes', label: 'Notes', title: 'AI notes' },
  { value: 'Starred', label: '★', title: 'Starred' }
]

type FeedRow =
  | { kind: 'detection'; at: number; id: string; detection: Detection }
  | { kind: 'note'; at: number; id: string; note: AiNote }

const noteTypeLabel: Record<AiNote['type'], string> = {
  point: 'Point',
  quote: 'Quote',
  application: 'Application',
  summary: 'Summary'
}

/** Marks one detection read without a round-trip; the feed is session state. */
const markRead = (id: string): void =>
  useStore.setState((st) => ({ detections: st.detections.map((d) => (d.id === id ? { ...d, read: true } : d)) }))

/** A detection the operator sent themselves is read, and carries the live tag. */
const markLive = (id: string): void =>
  useStore.setState((st) => ({
    detections: st.detections.map((d) => (d.id === id ? { ...d, read: true, wentLive: true } : d))
  }))

/**
 * Stars a detection, or removes a verse that only exists because it was
 * starred — the same rule the star button in the Bible tab follows.
 */
const unstarOrToggle = (d: Detection): void => {
  if (d.manual && d.starred) {
    useStore.setState((st) => ({ detections: st.detections.filter((x) => x.id !== d.id) }))
    return
  }
  useStore.getState().starDetection(d.id)
}

const markAllRead = (): void =>
  useStore.setState((st) => ({ detections: st.detections.map((d) => (d.read ? d : { ...d, read: true })) }))

const starNote = (id: string): void =>
  useStore.setState((st) => ({ aiNotes: st.aiNotes.map((n) => (n.id === id ? { ...n, starred: !n.starred } : n)) }))

const starNoteRow = (n: AiNote): void => starNote(n.id)

export const DetectedPanel: React.FC = () => {
  const detections = useStore((st) => st.detections)
  const aiNotes = useStore((st) => st.aiNotes)
  const detFilter = useStore((st) => st.detFilter)
  const setDetFilter = useStore((st) => st.setDetFilter)
  const autoLive = useStore((st) => st.autoLive)
  const autoRunning = useStore((st) => st.director?.enabled === true)
  const autoLiveTitle = autoRunning
    ? 'Put songs, verses and notes up automatically'
    : 'Send detected verses live automatically'
  const setAutoLive = useStore((st) => st.setAutoLive)
  /*
   * Settings, status and program value by value: each arrives as a new
   * object — the status every second while listening, the program on every
   * slide change — and the feed draws none of the rest of them.
   */
  const directColor = useStore((st) => st.settings?.bible?.general?.directColor ?? '#22c55e')
  const paraphraseColor = useStore((st) => st.settings?.bible?.general?.paraphraseColor ?? '#f97316')
  const paraPct = useStore((st) => st.settings?.bible?.paraphrase?.threshold ?? 60)
  const autoLivePct = useStore((st) => st.settings?.bible?.general?.autoLiveThreshold ?? 85)
  const paraphraseOn = useStore((st) => st.settings?.bible?.paraphrase?.enabled ?? false)
  const aiNotesOn = useStore((st) => st.settings?.bible?.aiNotes?.enabled ?? false)
  const followNewDetections = useStore((st) => st.settings?.bible?.general?.followNewDetections === true)
  const hoverPreview = useStore((st) => st.settings?.bible?.general?.hoverPreview ?? false)
  const patchSettings = useStore((st) => st.patchSettings)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const listening = useStore((st) => st.transcription.state === 'listening' || st.transcription.state === 'starting')
  /*
   * What is on the screen right now.
   *
   * The card used to light up on click, which said "you picked this", not
   * "the congregation is reading this" — and after a detection went live by
   * itself, nothing in the feed showed which one. Read from the program, so
   * it is right however the verse got there: a click, Auto live, a hotkey or
   * the Bible tab.
   */
  const liveRef = useStore((st) => {
    const content = onScreen(st.program)
    return content?.type === 'scripture' ? content.ref : null
  })
  const liveNoteId = useStore((st) => {
    const content = onScreen(st.program)
    return content?.type === 'note' ? content.note.id : null
  })
  /*
   * Whether anything can write the notes. They come from an AI provider — a
   * local Ollama counts — and with none the switch turned on and nothing ever
   * arrived, which is what an operator running everything locally met on
   * 27 Sep. Unknown until the providers have been read, and then not said.
   */
  const noNoteWriter = useStore((st) => st.aiProviders.length > 0 && !st.aiProviders.some((p) => p.configured))

  const actions = useVerseActions()
  // Stable on their own, unlike the object that carries them.
  const { goLiveVerses, goLiveNote } = actions
  const { menu, openAt, openUnder } = useMenu()
  const { push } = useToast()
  const panelRef = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const selectedRef = useRef<string | null>(null)
  selectedRef.current = selected

  /*
   * Shift+Enter sends the selected detection or note, as the card menu says.
   *
   * The panel had no handler of its own, so the key fell through to the
   * chapter browser's or the search results' window-wide listener and sent
   * whatever verse was selected over there. It answers only while the
   * keyboard is in this panel — a row is focused by the click that selects
   * it — and in the capture phase, so it runs first and the other two see
   * the key already handled.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || !e.shiftKey || e.defaultPrevented) return
      const panel = panelRef.current
      const focused = document.activeElement as HTMLElement | null
      if (!panel || !focused || !panel.contains(focused)) return
      if (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA' || focused.isContentEditable) return
      const id = focused.closest<HTMLElement>('[data-row-id]')?.dataset.rowId ?? selectedRef.current
      if (!id) return
      const st = useStore.getState()
      const detection = st.detections.find((d) => d.id === id)
      if (detection) {
        e.preventDefault()
        setSelected(id)
        markLive(id)
        void goLiveVerses(detection.verses, detection.ref, 'detection')
        return
      }
      const note = st.aiNotes.find((n) => n.id === id)
      if (note) {
        e.preventDefault()
        setSelected(id)
        void goLiveNote(note)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [goLiveVerses, goLiveNote])
  /** Detections whose heard-text the operator has asked to see in full. */
  const [openQuotes, setOpenQuotes] = useState<ReadonlySet<string>>(() => new Set())

  /* -------------------------------------------------------- the feed */

  const rows = useMemo<FeedRow[]>(() => {
    const wantVerses = detFilter === 'All' || detFilter === 'Verses'
    const wantNotes = detFilter === 'All' || detFilter === 'AI Notes'
    const starredOnly = detFilter === 'Starred'
    const out: FeedRow[] = []
    for (const d of detections) {
      /*
       * Verses is a record of what the speaker said, so a verse the operator
       * starred out of a search does not belong in it — it was never
       * detected. All still holds everything in the panel, and Starred is
       * where a starred verse is meant to be found.
       */
      const wanted = starredOnly ? d.starred : d.manual ? detFilter === 'All' : wantVerses
      if (wanted) out.push({ kind: 'detection', at: d.at, id: d.id, detection: d })
    }
    for (const n of aiNotes) {
      if (starredOnly ? n.starred : wantNotes) out.push({ kind: 'note', at: n.at, id: n.id, note: n })
    }
    return out.sort((a, b) => b.at - a.at)
  }, [detections, aiNotes, detFilter])

  const unread = detections.filter((d) => !d.read).length

  /* --- new detections: follow them (the search history is kept by the store) --- */

  const seen = useRef<string | null>(null)
  useEffect(() => {
    const newest = detections[0]
    if (!newest || newest.id === seen.current) return
    const first = seen.current === null
    seen.current = newest.id
    if (first) return
    if (followNewDetections) bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [detections, followNewDetections])

  /* ------------------------------------------------------- menu items */

  const exportDetected = useCallback(async () => {
    if (detections.length === 0) {
      push('warn', 'Nothing has been detected yet.')
      return
    }
    const body = detections
      .slice()
      .sort((a, b) => a.at - b.at)
      .map(
        (d) =>
          `${new Date(d.at).toLocaleTimeString()}  ${d.ref}  (${d.kind}, ${Math.round(d.confidence)}%)\n` +
          `${d.verses.map((v) => `${v.verse}. ${v.text}`).join('\n')}` +
          (d.sourceText ? `\n  heard: ${d.sourceText}` : '')
      )
      .join('\n\n')
    const text = `AutoSermon detected verses\n${new Date().toLocaleString()}\n\n${body}\n`
    // The main process reports whether the file was actually written, or
    // cancelled, so this never claims success before anything is saved.
    await window.autosermon['bible:exportDetections'](text).catch(() => undefined)
  }, [detections, push])

  // "Clear detected" always empties both lists (the confirm says so), so its
  // enabled state follows the real totals, not the active filter's view of
  // them — otherwise the Starred tab could enable it with one starred verse
  // and the click would also take every unstarred detection and AI note with it.
  const nothingToClear = detections.length === 0 && aiNotes.length === 0

  const panelMenu = useCallback(
    (): MenuItemSpec[] => [
      { label: 'Clear detected', disabled: nothingToClear, onSelect: () => setConfirmClear(true) },
      { label: 'Export detected verses', disabled: detections.length === 0, onSelect: () => void exportDetected() },
      { label: 'Mark all as read', disabled: unread === 0, onSelect: markAllRead },
      { sep: true },
      { label: 'Bible & AI settings…', onSelect: () => setSettingsPage('bible') }
    ],
    [nothingToClear, detections.length, unread, exportDetected, setSettingsPage]
  )

  const detectionMenu = (d: Detection): MenuItemSpec[] => [
    {
      label: 'Go live',
      right: keyLabel('Shift+Enter'),
      onSelect: () => {
        markLive(d.id)
        void actions.goLiveVerses(d.verses, d.ref, 'detection')
      }
    },
    { label: 'Add as slide', onSelect: () => void actions.addSlide(verseText(d), d.ref) },
    { label: 'Open in Bible tab', onSelect: () => void actions.openInBibleTab(d.ref, d.verses[0]?.verse) },
    { label: 'Copy text', onSelect: () => void actions.copyText(`${verseText(d)}\n${d.ref}`) },
    ...(d.sourceText
      ? [
          {
            label: openQuotes.has(d.id) ? 'Hide what was heard' : 'Show what was heard',
            checked: openQuotes.has(d.id),
            onSelect: () =>
              setOpenQuotes((was) => {
                const next = new Set(was)
                if (!next.delete(d.id)) next.add(d.id)
                return next
              })
          },
          { label: 'Copy what was heard', onSelect: () => void actions.copyText(d.sourceText ?? '') }
        ]
      : []),
    {
      label: d.manual ? 'Unstar' : 'Star',
      checked: d.starred,
      onSelect: () => unstarOrToggle(d)
    },
    { sep: true },
    { label: 'Compare translations', onSelect: () => actions.compare(d.ref) },
    { label: 'Mark as read', disabled: d.read, onSelect: () => markRead(d.id) }
  ]

  const noteMenu = (n: AiNote): MenuItemSpec[] => [
    { label: 'Go live', right: keyLabel('Shift+Enter'), onSelect: () => void actions.goLiveNote(n) },
    { label: 'Add as slide', onSelect: () => void actions.addNoteSlide(n) },
    { label: 'Copy text', onSelect: () => void actions.copyText(n.text) },
    { label: 'Star', checked: n.starred, onSelect: () => starNote(n.id) },
    { sep: true },
    { label: 'Bible & AI settings…', onSelect: () => setSettingsPage('bible', 'AI notes') }
  ]

  /*
   * The rows' handlers, one of each for the whole feed and resolved by the
   * card they are called with, so a memoised row is drawn again only when its
   * own card or its highlight changes.
   */
  const onSelectDetection = useStableCallback((d: Detection) => {
    setSelected(d.id)
    markRead(d.id)
  })
  const onGoLiveDetection = useStableCallback((d: Detection) => {
    markLive(d.id)
    void goLiveVerses(d.verses, d.ref, 'detection')
  })
  const onAddDetectionSlide = useStableCallback((d: Detection) => void actions.addSlide(verseText(d), d.ref))
  const onOpenDetection = useStableCallback((d: Detection) => void actions.openInBibleTab(d.ref, d.verses[0]?.verse))
  // Not markRead(): the menu's own "Mark as read" item reads d.read from this
  // same row, and marking it here first (before the menu was built from a
  // stale copy) left it permanently enabled and clicking it a no-op.
  const onDetectionMenu = useStableCallback((e: React.MouseEvent, d: Detection) => openAt(e, detectionMenu(d)))
  const onSelectNote = useStableCallback((n: AiNote) => setSelected(n.id))
  const onGoLiveNote = useStableCallback((n: AiNote) => void goLiveNote(n))
  const onAddNoteSlide = useStableCallback((n: AiNote) => void actions.addNoteSlide(n))
  const onNoteMenu = useStableCallback((e: React.MouseEvent, n: AiNote) => openAt(e, noteMenu(n)))

  /* ------------------------------------------------------------ empty */

  const emptyBody =
    detections.length + aiNotes.length > 0 ? (
      <>
        <p className={s.emptyCopy}>
          {detFilter === 'Starred'
            ? 'Nothing starred yet'
            : detFilter === 'AI Notes'
              ? 'No AI notes yet'
              : detFilter === 'Verses'
                ? 'No verses detected yet'
                : 'Nothing in this session yet'}
        </p>
        <Button size="md" onClick={() => setDetFilter('All')}>
          Show all
        </Button>
      </>
    ) : (
      <>
        <p className={s.emptyCopy}>
          {listening
            ? 'Listening…'
            : 'Start transcription to detect verses and notes'}
        </p>
        <Button size="md" onClick={() => void patchSettings({ bible: { aiNotes: { enabled: !aiNotesOn } } })}>
          {aiNotesOn ? 'Disable AI notes' : 'Enable AI notes'}
        </Button>
      </>
    )

  /* ------------------------------------------------------------ render */

  return (
    <aside
      ref={panelRef}
      className={s.detPanel}
      data-tour="detected"
      onContextMenu={(e) => openAt(e, panelMenu())}
    >
      <div className={s.detHeader}>
        <span className={s.detTitle} title={unread > 0 ? `${unread} unread` : undefined}>
          Detected
        </span>
        <Segmented<DetFilter>
          size="xs"
          value={detFilter}
          onChange={setDetFilter}
          options={FILTERS.map((f) => ({ value: f.value, label: f.label, title: f.title }))}
        />
        <Button
          size="sm"
          icon
          title="Detected options"
          aria-label="Detected options"
          onClick={(e) => openUnder(e, panelMenu())}
        >
          ···
        </Button>
      </div>

      <div className={s.detToggles}>
        <div className={s.togRow}>
          {/*
            Free while the app is running the service too (8 Oct): off, the
            service is still followed and nothing goes up by itself.
          */}
          <Toggle checked={autoLive} onChange={setAutoLive} title={autoLiveTitle} />
          <button
            type="button"
            className={s.togLabel}
            title={autoLiveTitle}
            onClick={() => setAutoLive(!autoLive)}
          >
            Auto live
          </button>
          {/*
            How sure a paraphrase must be before it goes out on its own.
            A reference the preacher read is sent whatever this says; this is
            for wording the app judges to resemble a verse, which is where the
            wrong ones came from. High keeps the congregation safe rather than
            catching more matches — the rest wait in the panel.
          */}
          <label className={s.numField} title="Paraphrases below this stay in the panel">
            <PercentField
              value={autoLivePct}
              disabled={!autoLive}
              aria-label="Auto live confidence for paraphrases, percent"
              onCommit={(v) => void patchSettings({ bible: { general: { autoLiveThreshold: v } } })}
            />
            <span>%</span>
          </label>
        </div>

        <div className={s.togRow}>
          <Toggle
            checked={paraphraseOn}
            onChange={(next) => void patchSettings({ bible: { paraphrase: { enabled: next } } })}
            title="Detect paraphrased scripture"
          />
          <button
            type="button"
            className={s.togLabel}
            title="Detect paraphrased scripture"
            onClick={() => void patchSettings({ bible: { paraphrase: { enabled: !paraphraseOn } } })}
          >
            Paraphrase
          </button>
          {/*
            No "Offline results" chip here: paraphrase detection always runs
            on this computer, so there is nothing for it to fall back from.
          */}
          <label className={s.numField} title="Minimum match score">
            <PercentField
              value={paraPct}
              aria-label="Paraphrase match threshold, percent"
              onCommit={(v) => void patchSettings({ bible: { paraphrase: { threshold: v } } })}
            />
            %
          </label>
        </div>

        <div className={s.togRow}>
          <Toggle
            checked={aiNotesOn}
            onChange={(next) => void patchSettings({ bible: { aiNotes: { enabled: next } } })}
            title="Take AI notes while transcribing"
          />
          <button
            type="button"
            className={s.togLabel}
            title="Take AI notes while transcribing"
            onClick={() => void patchSettings({ bible: { aiNotes: { enabled: !aiNotesOn } } })}
          >
            AI notes
          </button>
          {noNoteWriter && (
            <button
              type="button"
              className={s.fallbackChip}
              title="Set up an AI provider"
              onClick={() => setSettingsPage('ai')}
            >
              Needs an AI provider
            </button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className={s.detEmpty}>{emptyBody}</div>
      ) : (
        <div className={cx(s.detBody, 'scroll')} ref={bodyRef}>
          {rows.map((row) =>
            row.kind === 'detection' ? (
              <DetectionRow
                key={row.id}
                detection={row.detection}
                color={
                  row.detection.manual
                    ? 'var(--warn)'
                    : row.detection.kind === 'paraphrase'
                      ? paraphraseColor
                      : directColor
                }
                selected={selected === row.id}
                live={liveRef !== null && liveRef === row.detection.ref}
                hoverPreview={hoverPreview}
                onSelect={onSelectDetection}
                onGoLive={onGoLiveDetection}
                onAddSlide={onAddDetectionSlide}
                onOpen={onOpenDetection}
                onStar={unstarOrToggle}
                onMenu={onDetectionMenu}
                quoteOpen={openQuotes.has(row.detection.id)}
              />
            ) : (
              <NoteRow
                key={row.id}
                note={row.note}
                selected={selected === row.id}
                live={liveNoteId === row.note.id}
                onSelect={onSelectNote}
                onGoLive={onGoLiveNote}
                onAddSlide={onAddNoteSlide}
                onStar={starNoteRow}
                onMenu={onNoteMenu}
              />
            )
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmClear}
        title="Clear detected"
        message="Remove all detected verses and AI notes?"
        confirmLabel="Clear"
        danger
        onConfirm={() => {
          useStore.setState({ detections: [], aiNotes: [] })
          seen.current = null
          push('info', 'Detected feed cleared.')
        }}
        onClose={() => setConfirmClear(false)}
      />
      {menu}
    </aside>
  )
}

const verseText = (d: Detection): string => d.verses.map((v) => v.text).join(' ')

/* ------------------------------------------------------------- rows */

interface DetectionRowProps {
  detection: Detection
  color: string
  selected: boolean
  /** This reference is what the congregation is looking at. */
  live: boolean
  hoverPreview: boolean
  onSelect: (d: Detection) => void
  onGoLive: (d: Detection) => void
  onAddSlide: (d: Detection) => void
  onOpen: (d: Detection) => void
  onStar: (d: Detection) => void
  onMenu: (e: React.MouseEvent, d: Detection) => void
  /** Whether the words that were heard are shown in full or clamped. */
  quoteOpen: boolean
}

/*
 * Memoised, with handlers that take the card: the feed holds hundreds of
 * them by the end of a service, and a new detection or a slide change used
 * to draw every one again.
 */
const DetectionRow = React.memo(function DetectionRow({
  detection: d,
  color,
  selected,
  live,
  hoverPreview,
  onSelect,
  onGoLive,
  onAddSlide,
  onOpen,
  onStar,
  onMenu,
  quoteOpen
}: DetectionRowProps) {
  return (
    <div
      className={cx(s.detRow, selected && s.detRowOn, live && s.detRowLive)}
      title={`${d.ref} · ${d.manual ? 'starred from a search' : d.kind === 'paraphrase' ? 'paraphrase' : 'direct quote'} · click to go live`}
      // Focusable, so the click that selects a row also brings Shift+Enter here.
      tabIndex={0}
      data-row-id={d.id}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        onSelect(d)
        // A detection is a candidate the operator is choosing to show, and
        // there is no preview stage, so the click sends it.
        if (!e.shiftKey && !e.metaKey && !e.ctrlKey) onGoLive(d)
      }}
      /*
       * Stopped here, not sent live again: the click above already fires for
       * both clicks of a double-click, so going live a third time on the
       * dblclick as well sent one double-click's detection live three times.
       */
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => onMenu(e, d)}
    >
      <span className={s.detRule} style={{ background: color }} aria-hidden />
      <div className={s.detHead}>
        {!d.read && <span className={s.detUnread} style={{ background: color }} title="Unread" />}
        <span className={s.detRef}>{d.ref}</span>
        {/*
          The version its words are in: the one in use when it was heard. A
          service moves between versions, and a card from before a switch reads
          in the old one (8 Oct).
        */}
        {d.verses[0]?.translation && (
          <span className={s.detVersion} title="Bible version" data-det-version="">
            {d.verses[0].translation}
          </span>
        )}
        {d.manual ? (
          <span className={s.detConf} title="Starred from a search">
            starred
          </span>
        ) : (
          <span className={s.detConf} title={`${d.kind === 'paraphrase' ? 'Paraphrase' : 'Direct'} match confidence`}>
            {Math.round(d.confidence)}%
          </span>
        )}
        {d.wentLive && <span className={s.detSent} title="Sent to the output in this session">sent</span>}
        {d.chapterOpening && !d.wentLive && (
          <span className={s.detHeld} title="Only the chapter was heard: send it yourself">
            {HELD_BACK}
          </span>
        )}
        {d.outsidePassage && !d.chapterOpening && !d.wentLive && (
          <span className={s.detHeld} title="Quoted in passing: send it yourself">
            {HELD_BACK}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <span className={s.detTime}>{feedTime(d.at)}</span>
        <button
          type="button"
          className={cx(s.starBtn, d.starred && s.starOn)}
          title={d.starred ? 'Unstar' : 'Star'}
          aria-label={d.starred ? `Unstar ${d.ref}` : `Star ${d.ref}`}
          aria-pressed={d.starred}
          onClick={(e) => {
            e.stopPropagation()
            onStar(d)
          }}
        >
          {d.starred ? '★' : '☆'}
        </button>
      </div>

      {d.verses.length > 0 ? (
        <p className={s.detText}>{d.verses.map((v) => v.text).join(' ')}</p>
      ) : (
        <p className={s.detSource}>No verse text in the current translation.</p>
      )}
      {/*
        The words that were heard, which are context rather than content.
        A recogniser window can run to a paragraph, and printed whole it pushed
        the verse, the confidence and the buttons off the panel — one detection
        filling the rail. Three lines is enough to recognise what was said and to
        judge a paraphrase by; the right-click menu shows the rest.
      */}
      {d.sourceText && (
        <p className={cx(s.detSource, !quoteOpen && s.detSourceClamp)}>“{d.sourceText}”</p>
      )}

      <div className={s.detActions}>
        <Button
          variant="golive"
          title={hoverPreview ? preview(d.verses.map((v) => v.text).join(' ')) : undefined}
          onClick={(e) => {
            e.stopPropagation()
            onGoLive(d)
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          Go live
        </Button>
        <Button
          size="xs"
          onClick={(e) => {
            e.stopPropagation()
            onAddSlide(d)
          }}
        >
          Add as slide
        </Button>
        <Button
          size="xs"
          variant="ghost"
          title="Open in Bible tab"
          onClick={(e) => {
            e.stopPropagation()
            onOpen(d)
          }}
        >
          Open
        </Button>
      </div>
    </div>
  )
})

interface NoteRowProps {
  note: AiNote
  selected: boolean
  /** This note is what the congregation is looking at. */
  live: boolean
  onSelect: (note: AiNote) => void
  onGoLive: (note: AiNote) => void
  onAddSlide: (note: AiNote) => void
  onStar: (note: AiNote) => void
  onMenu: (e: React.MouseEvent, note: AiNote) => void
}

// Memoised as the detection row is.
const NoteRow = React.memo(function NoteRow({
  note,
  selected,
  live,
  onSelect,
  onGoLive,
  onAddSlide,
  onStar,
  onMenu
}: NoteRowProps) {
  return (
    <div
      className={cx(s.detRow, selected && s.detRowOn, live && s.detRowLive)}
      title="AI note · click to go live"
      tabIndex={0}
      data-row-id={note.id}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        onSelect(note)
        // A detection is a candidate the operator is choosing to show, and
        // there is no preview stage, so the click sends it.
        if (!e.shiftKey && !e.metaKey && !e.ctrlKey) onGoLive(note)
      }}
      // Same fix as the detection row: not sent live a third time on dblclick.
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => onMenu(e, note)}
    >
      <span className={s.detRule} style={{ background: 'var(--info)' }} aria-hidden />
      <div className={s.detHead}>
        <span className={s.noteType}>{noteTypeLabel[note.type]}</span>
        {/*
          Clicking a row sends it, and nothing in the feed separated a note the
          app puts up by itself from one it has already refused to. The wording
          is there to be read; this only has to name the state.
        */}
        {heldBack(note) && (
          <span className={s.detHeld} title="Not sent live automatically">
            {HELD_BACK}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <span className={s.detTime}>{feedTime(note.at)}</span>
        <button
          type="button"
          className={cx(s.starBtn, note.starred && s.starOn)}
          title={note.starred ? 'Unstar' : 'Star'}
          aria-label={note.starred ? 'Unstar this note' : 'Star this note'}
          aria-pressed={note.starred}
          onClick={(e) => {
            e.stopPropagation()
            onStar(note)
          }}
        >
          {note.starred ? '★' : '☆'}
        </button>
      </div>
      <p className={s.detText}>{note.text}</p>
      <div className={s.detActions}>
        <Button
          variant="golive"
          onClick={(e) => {
            e.stopPropagation()
            onGoLive(note)
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          Go live
        </Button>
        <Button
          size="xs"
          onClick={(e) => {
            e.stopPropagation()
            onAddSlide(note)
          }}
        >
          Add as slide
        </Button>
      </div>
    </div>
  )
})
