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
import { useStore, type DetFilter } from '@/store'
import { OfflineFallback } from './OfflineFallback'
import { preview, useVerseActions } from './VerseCard'
import s from './bible.module.css'
import { keyLabel } from '@/lib/chord'

const FILTERS: Array<{ value: DetFilter; label: string; title: string }> = [
  { value: 'All', label: 'All', title: 'Everything in this feed' },
  { value: 'Verses', label: 'Verses', title: 'Scripture the transcript detected' },
  { value: 'AI Notes', label: 'Notes', title: 'AI notes' },
  { value: 'Starred', label: '★', title: 'Starred items' }
]

type FeedRow =
  | { kind: 'detection'; at: number; id: string; detection: Detection }
  | { kind: 'note'; at: number; id: string; note: AiNote }

const clampPct = (raw: string): number => Math.max(0, Math.min(100, Math.round(Number(raw) || 0)))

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

export const DetectedPanel: React.FC = () => {
  const detections = useStore((st) => st.detections)
  const aiNotes = useStore((st) => st.aiNotes)
  const detFilter = useStore((st) => st.detFilter)
  const setDetFilter = useStore((st) => st.setDetFilter)
  const autoLive = useStore((st) => st.autoLive)
  const autoRunning = useStore((st) => st.director?.enabled === true)
  const setAutoLive = useStore((st) => st.setAutoLive)
  const settings = useStore((st) => st.settings)
  const patchSettings = useStore((st) => st.patchSettings)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const transcription = useStore((st) => st.transcription)
  const program = useStore((st) => st.program)
  /*
   * Whether anything can write the notes. They come from an AI provider — a
   * local Ollama counts — and with none the switch turned on and nothing ever
   * arrived, which is what an operator running everything locally met on
   * 27 Sep. Unknown until the providers have been read, and then not said.
   */
  const noNoteWriter = useStore((st) => st.aiProviders.length > 0 && !st.aiProviders.some((p) => p.configured))

  const actions = useVerseActions()
  const { menu, openAt, openUnder } = useMenu()
  const { push } = useToast()
  const bodyRef = useRef<HTMLDivElement>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  /** Detections whose heard-text the operator has asked to see in full. */
  const [openQuotes, setOpenQuotes] = useState<ReadonlySet<string>>(() => new Set())

  const bible = settings?.bible
  const general = bible?.general
  const directColor = general?.directColor ?? '#22c55e'
  const paraphraseColor = general?.paraphraseColor ?? '#f97316'
  const paraPct = bible?.paraphrase.threshold ?? 60
  const autoLivePct = general?.autoLiveThreshold ?? 85
  const paraphraseOn = bible?.paraphrase.enabled ?? false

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

  /*
   * What is on the screen right now.
   *
   * The card used to light up on click, which said "you picked this", not
   * "the congregation is reading this" — and after a detection went live by
   * itself, nothing in the feed showed which one. Read from the program, so
   * it is right however the verse got there: a click, Auto live, a hotkey or
   * the Bible tab.
   */
  const liveContent = program.live && !program.blackout ? program.content : null
  const liveRef = liveContent?.type === 'scripture' ? liveContent.ref : null
  const liveNoteId = liveContent?.type === 'note' ? liveContent.note.id : null

  /* --- new detections: follow them, and mirror into the search history --- */

  const seen = useRef<string | null>(null)
  useEffect(() => {
    const newest = detections[0]
    if (!newest || newest.id === seen.current) return
    const first = seen.current === null
    seen.current = newest.id
    if (first) return
    if (general?.addDetectedToHistory) actions.addToHistory(newest.ref, newest.verses)
    if (general?.followNewDetections) bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [detections, general?.addDetectedToHistory, general?.followNewDetections, actions])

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
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'detected-verses.txt'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      push('success', `Exported ${detections.length} detected verses.`)
    } catch {
      await actions.copyText(text)
    }
  }, [detections, push, actions])

  const panelMenu = useCallback(
    (): MenuItemSpec[] => [
      { label: 'Clear detected', disabled: rows.length === 0, onSelect: () => setConfirmClear(true) },
      { label: 'Export detected verses', disabled: detections.length === 0, onSelect: () => void exportDetected() },
      { label: 'Mark all as read', disabled: unread === 0, onSelect: markAllRead },
      { sep: true },
      { label: 'Bible & AI settings…', onSelect: () => setSettingsPage('bible') }
    ],
    [rows.length, detections.length, unread, exportDetected, setSettingsPage]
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
    { label: 'Open in Bible tab', onSelect: () => void actions.openInBibleTab(d.ref) },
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

  /* ------------------------------------------------------------ empty */

  const listening = transcription.state === 'listening' || transcription.state === 'starting'
  const aiNotesOn = bible?.aiNotes.enabled ?? false

  const emptyBody =
    detections.length + aiNotes.length > 0 ? (
      <>
        <p className={s.emptyCopy}>
          {detFilter === 'Starred'
            ? 'Nothing is starred yet. Star a verse or a note to keep it here for the rest of the service.'
            : detFilter === 'AI Notes'
              ? 'No AI notes yet. Notes appear as the sermon is transcribed.'
              : detFilter === 'Verses'
                ? 'No scripture has been detected yet. Verses the speaker reads or paraphrases appear here; verses you star from a search are under ★.'
                : 'Nothing in this session yet.'}
        </p>
        <Button size="md" title="Show everything detected" onClick={() => setDetFilter('All')}>
          Show all
        </Button>
      </>
    ) : (
      <>
        <p className={s.emptyCopy}>
          {listening
            ? 'Listening. Detected verses and AI notes will appear here as the speaker talks.'
            : 'Start transcription to see detected verses and AI notes here. Auto live pushes them to the program instantly.'}
        </p>
        <Button
          size="md"
          title="Toggle AI notes"
          onClick={() => void patchSettings({ bible: { aiNotes: { enabled: !aiNotesOn } } })}
        >
          {aiNotesOn ? 'Disable AI notes' : 'Enable AI notes'}
        </Button>
      </>
    )

  /* ------------------------------------------------------------ render */

  return (
    <aside className={s.detPanel} data-tour="detected" onContextMenu={(e) => openAt(e, panelMenu())}>
      <div className={s.detHeader}>
        <span
          className={s.detTitle}
          title={unread > 0 ? `Detected — ${unread} not seen yet` : 'Detected verses and AI notes'}
        >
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
            Held on while the app is running the service.
            Scripture held back there means the detector goes on finding verses
            and the screens go on showing nothing, which looks exactly like the
            app being broken.
          */}
          <Toggle
            checked={autoLive}
            onChange={setAutoLive}
            disabled={autoRunning}
            title={
              autoRunning
                ? 'The app is running the service and puts scripture up itself. Stop it from the Auto button.'
                : 'Send detected verses to the program automatically'
            }
          />
          <button
            type="button"
            className={s.togLabel}
            title={
              autoRunning
                ? 'The app is running the service and puts scripture up itself. Stop it from the Auto button.'
                : 'Send detected verses to the program automatically'
            }
            disabled={autoRunning}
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
            <input
              type="number"
              min={0}
              max={100}
              value={autoLivePct}
              aria-label="Auto live confidence for paraphrases, percent"
              disabled={!autoLive}
              onChange={(e) =>
                void patchSettings({ bible: { general: { autoLiveThreshold: clampPct(e.target.value) } } })
              }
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
          <OfflineFallback when={paraphraseOn && (bible?.paraphrase.mode ?? 'online') !== 'offline'} />
          <label className={s.numField} title="Match threshold — edit the value">
            <input
              type="number"
              min={0}
              max={100}
              value={paraPct}
              aria-label="Paraphrase match threshold, percent"
              onChange={(e) => void patchSettings({ bible: { paraphrase: { threshold: clampPct(e.target.value) } } })}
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
              title="AI notes are written by an AI provider, and none is set up — a local Ollama works offline. Click to open AI provider settings."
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
                hoverPreview={general?.hoverPreview ?? false}
                onSelect={() => {
                  setSelected(row.id)
                  markRead(row.detection.id)
                }}
                onGoLive={() => {
                  markLive(row.detection.id)
                  void actions.goLiveVerses(row.detection.verses, row.detection.ref, 'detection')
                }}
                onAddSlide={() => void actions.addSlide(verseText(row.detection), row.detection.ref)}
                onOpen={() => void actions.openInBibleTab(row.detection.ref)}
                onStar={() => unstarOrToggle(row.detection)}
                onMenu={(e) => {
                  markRead(row.detection.id)
                  openAt(e, detectionMenu(row.detection))
                }}
                quoteOpen={openQuotes.has(row.detection.id)}
              />
            ) : (
              <NoteRow
                key={row.id}
                note={row.note}
                selected={selected === row.id}
                live={liveNoteId === row.note.id}
                onSelect={() => setSelected(row.id)}
                onGoLive={() => void actions.goLiveNote(row.note)}
                onAddSlide={() => void actions.addNoteSlide(row.note)}
                onStar={() => starNote(row.note.id)}
                onMenu={(e) => openAt(e, noteMenu(row.note))}
              />
            )
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmClear}
        title="Clear detected"
        message="Remove every detected verse and AI note from this session's feed? The transcript itself is kept."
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
  onSelect: () => void
  onGoLive: () => void
  onAddSlide: () => void
  onOpen: () => void
  onStar: () => void
  onMenu: (e: React.MouseEvent) => void
  /** Whether the words that were heard are shown in full or clamped. */
  quoteOpen: boolean
}

const DetectionRow: React.FC<DetectionRowProps> = ({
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
}) => (
  <div
    className={cx(s.detRow, selected && s.detRowOn, live && s.detRowLive)}
    title={`${d.ref} · ${d.manual ? 'starred from a search' : d.kind === 'paraphrase' ? 'paraphrase' : 'direct quote'} · click to go live · right-click for options`}
    onClick={(e) => {
      onSelect()
      // A detection is a candidate the operator is choosing to show, and
      // there is no preview stage, so the click sends it.
      if (!e.shiftKey && !e.metaKey && !e.ctrlKey) onGoLive()
    }}
    onDoubleClick={onGoLive}
    onContextMenu={onMenu}
  >
    <span className={s.detRule} style={{ background: color }} aria-hidden />
    <div className={s.detHead}>
      {!d.read && <span className={s.detUnread} style={{ background: color }} title="Not seen yet" />}
      <span className={s.detRef}>{d.ref}</span>
      {d.manual ? (
        <span className={s.detConf} title="Starred from a search, not heard in the sermon">
          starred
        </span>
      ) : (
        <span className={s.detConf} title={`${d.kind === 'paraphrase' ? 'Paraphrase' : 'Direct'} match confidence`}>
          {Math.round(d.confidence)}%
        </span>
      )}
      <span style={{ flex: 1 }} />
      <span className={s.detTime}>{new Date(d.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      <button
        type="button"
        className={cx(s.starBtn, d.starred && s.starOn)}
        title={d.starred ? 'Unstar' : 'Star'}
        aria-label={d.starred ? `Unstar ${d.ref}` : `Star ${d.ref}`}
        aria-pressed={d.starred}
        onClick={(e) => {
          e.stopPropagation()
          onStar()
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
        title={hoverPreview ? preview(d.verses.map((v) => v.text).join(' ')) : 'Send to program output'}
        onClick={(e) => {
          e.stopPropagation()
          onGoLive()
        }}
      >
        Go live
      </Button>
      <Button
        size="xs"
        title="Add this verse to the current item as a slide"
        onClick={(e) => {
          e.stopPropagation()
          onAddSlide()
        }}
      >
        Add as slide
      </Button>
      <Button
        size="xs"
        variant="ghost"
        title="Open this reference in the Bible tab"
        onClick={(e) => {
          e.stopPropagation()
          onOpen()
        }}
      >
        Open
      </Button>
    </div>
  </div>
)

interface NoteRowProps {
  note: AiNote
  selected: boolean
  /** This note is what the congregation is looking at. */
  live: boolean
  onSelect: () => void
  onGoLive: () => void
  onAddSlide: () => void
  onStar: () => void
  onMenu: (e: React.MouseEvent) => void
}

const NoteRow: React.FC<NoteRowProps> = ({ note, selected, live, onSelect, onGoLive, onAddSlide, onStar, onMenu }) => (
  <div
    className={cx(s.detRow, selected && s.detRowOn, live && s.detRowLive)}
    title="AI note · click to go live · right-click for options"
    onClick={(e) => {
      onSelect()
      // A detection is a candidate the operator is choosing to show, and
      // there is no preview stage, so the click sends it.
      if (!e.shiftKey && !e.metaKey && !e.ctrlKey) onGoLive()
    }}
    onDoubleClick={onGoLive}
    onContextMenu={onMenu}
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
        <span className={s.detHeld} title="Reads as raw transcript, so it does not go up on its own">
          {HELD_BACK}
        </span>
      )}
      <span style={{ flex: 1 }} />
      <span className={s.detTime}>{new Date(note.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      <button
        type="button"
        className={cx(s.starBtn, note.starred && s.starOn)}
        title={note.starred ? 'Unstar' : 'Star'}
        aria-label={note.starred ? 'Unstar this note' : 'Star this note'}
        aria-pressed={note.starred}
        onClick={(e) => {
          e.stopPropagation()
          onStar()
        }}
      >
        {note.starred ? '★' : '☆'}
      </button>
    </div>
    <p className={s.detText}>{note.text}</p>
    <div className={s.detActions}>
      <Button
        variant="golive"
        title="Send this note to the program output"
        onClick={(e) => {
          e.stopPropagation()
          onGoLive()
        }}
      >
        Go live
      </Button>
      <Button
        size="xs"
        title="Add this note to the current item as a slide"
        onClick={(e) => {
          e.stopPropagation()
          onAddSlide()
        }}
      >
        Add as slide
      </Button>
    </div>
  </div>
)
