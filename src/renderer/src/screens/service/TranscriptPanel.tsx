/**
 * Live transcription rail.
 *
 * As well as rendering the transcript this module *is* the renderer-side audio
 * capture: the main process owns the ASR session, but microphone access lives
 * in a window, so browser mode runs `webkitSpeechRecognition` here and cloud /
 * local modes downsample microphone audio to 16 kHz mono PCM16 and push ~250 ms
 * buffers upstream. Capture is driven by a module-level store subscription
 * rather than the component, so a session keeps streaming while the operator is
 * on another screen. The panel itself is shared with the Bible screen, hence no
 * required props.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { BibleBook, TranscriptLine } from '@shared/types'
import { PRESET_BACKGROUNDS, gradientBg, textSlide } from '@shared/defaults'
import { useStore } from '@/store'
import { ms } from '@/lib/format'
import { Button, InputGroup, SearchIcon, Spinner, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import s from './service.module.css'

/* ------------------------------------------------- speech recognition */

interface SpeechAlternative {
  transcript: string
}
interface SpeechResult {
  isFinal: boolean
  length: number
  [index: number]: SpeechAlternative
}
interface SpeechResultList {
  length: number
  [index: number]: SpeechResult
}
interface SpeechEvent {
  resultIndex: number
  results: SpeechResultList
}
interface SpeechRecognizer {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((e: SpeechEvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type SpeechRecognizerCtor = new () => SpeechRecognizer

const recognizerCtor = (): SpeechRecognizerCtor | null => {
  const w = window as unknown as {
    webkitSpeechRecognition?: SpeechRecognizerCtor
    SpeechRecognition?: SpeechRecognizerCtor
  }
  return w.webkitSpeechRecognition ?? w.SpeechRecognition ?? null
}

/* -------------------------------------------------------- capture */

/** 16 kHz mono, 250 ms per push. */
const TARGET_RATE = 16_000
const CHUNK_SAMPLES = TARGET_RATE / 4

interface CaptureSnapshot {
  error: string | null
  denied: boolean
}

interface CaptureInputs {
  state: string
  mode: string
  language: string
  microphoneId: string
  noiseReduction: boolean
}

let snapshot: CaptureSnapshot = { error: null, denied: false }
const snapshotListeners = new Set<() => void>()

const publish = (next: CaptureSnapshot): void => {
  if (next.error === snapshot.error && next.denied === snapshot.denied) return
  snapshot = next
  snapshotListeners.forEach((fn) => fn())
}

let teardownCapture: (() => void) | null = null
let captureKey = ''

const stopCapture = (): void => {
  teardownCapture?.()
  teardownCapture = null
  captureKey = ''
}

const startBrowserCapture = (language: string): void => {
  const Ctor = recognizerCtor()
  if (!Ctor) {
    publish({
      error: 'Browser speech recognition is unavailable here. Switch to Cloud or Local in Transcription settings.',
      denied: false
    })
    return
  }
  let stopped = false
  const rec = new Ctor()
  rec.continuous = true
  rec.interimResults = true
  rec.lang = language.includes('-') ? language : `${language}-US`
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i += 1) {
      const result = e.results[i]
      const text = result?.[0]?.transcript ?? ''
      if (text.trim()) void window.autosermon['transcribe:pushText'](text.trim(), result.isFinal)
    }
  }
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      publish({ error: 'Microphone access was denied, so nothing can be transcribed.', denied: true })
    } else if (e.error === 'audio-capture') {
      publish({ error: 'No microphone was found. Check the input device in Transcription settings.', denied: false })
    } else if (e.error === 'network') {
      publish({
        error: 'Speech recognition needs a network connection and could not reach the service.',
        denied: false
      })
    } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
      publish({ error: `Speech recognition error: ${e.error}`, denied: false })
    }
  }
  // The engine gives up after long silences; restart it until we say stop.
  rec.onend = () => {
    if (stopped) return
    try {
      rec.start()
    } catch {
      /* already restarting */
    }
  }
  try {
    rec.start()
    publish({ error: null, denied: false })
  } catch (err) {
    publish({
      error: `Could not start speech recognition. ${err instanceof Error ? err.message : ''}`.trim(),
      denied: false
    })
  }

  teardownCapture = () => {
    stopped = true
    rec.onend = null
    rec.onresult = null
    rec.onerror = null
    try {
      rec.abort()
    } catch {
      /* already gone */
    }
  }
}

const startAudioCapture = (microphoneId: string, noiseReduction: boolean): void => {
  let stopped = false
  const constraint: MediaTrackConstraints = {
    channelCount: 1,
    noiseSuppression: noiseReduction,
    echoCancellation: noiseReduction,
    autoGainControl: true
  }
  if (microphoneId && microphoneId !== 'default') constraint.deviceId = { exact: microphoneId }

  // Replaced once the stream opens; until then this only records the stop.
  teardownCapture = () => {
    stopped = true
  }

  void navigator.mediaDevices
    .getUserMedia({ audio: constraint })
    .then((stream) => {
      if (stopped) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      publish({ error: null, denied: false })

      const ctx = new AudioContext()
      void ctx.resume().catch(() => undefined)
      const source = ctx.createMediaStreamSource(stream)
      const processor = ctx.createScriptProcessor(4096, 1, 1)
      // A silent sink keeps the processor pumping without echoing into the room.
      const sink = ctx.createGain()
      sink.gain.value = 0

      const ratio = ctx.sampleRate / TARGET_RATE
      let queue: number[] = []

      processor.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0)
        const outLength = Math.floor(input.length / ratio)
        for (let i = 0; i < outLength; i += 1) {
          const pos = i * ratio
          const i0 = Math.floor(pos)
          const frac = pos - i0
          const a = input[i0] ?? 0
          const b = input[i0 + 1] ?? a
          queue.push(a + (b - a) * frac)
        }
        while (queue.length >= CHUNK_SAMPLES) {
          const slice = queue.slice(0, CHUNK_SAMPLES)
          queue = queue.slice(CHUNK_SAMPLES)
          const pcm = new Int16Array(CHUNK_SAMPLES)
          for (let i = 0; i < CHUNK_SAMPLES; i += 1) {
            const v = Math.max(-1, Math.min(1, slice[i]))
            pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff
          }
          void window.autosermon['transcribe:pushAudio'](pcm.buffer, false).catch(() => undefined)
        }
      }

      source.connect(processor)
      processor.connect(sink)
      sink.connect(ctx.destination)

      teardownCapture = () => {
        stopped = true
        processor.onaudioprocess = null
        try {
          source.disconnect()
          processor.disconnect()
          sink.disconnect()
        } catch {
          /* nodes already detached */
        }
        stream.getTracks().forEach((t) => t.stop())
        void window.autosermon['transcribe:pushAudio'](new ArrayBuffer(0), true).catch(() => undefined)
        void ctx.close().catch(() => undefined)
      }
    })
    .catch((err: unknown) => {
      const name = err instanceof Error ? err.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        publish({ error: 'Microphone access was denied, so nothing can be transcribed.', denied: true })
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        publish({
          error: 'The selected microphone is unavailable. Pick another input in Transcription settings.',
          denied: false
        })
      } else {
        publish({ error: `Could not open the microphone. ${err instanceof Error ? err.message : ''}`.trim(), denied: false })
      }
    })
}

const syncCapture = (cur: CaptureInputs, force = false): void => {
  if (cur.state !== 'listening') {
    stopCapture()
    publish({ error: null, denied: false })
    return
  }
  const key = [cur.mode, cur.language, cur.microphoneId, String(cur.noiseReduction)].join('|')
  if (!force && key === captureKey && teardownCapture) return
  stopCapture()
  captureKey = key
  // Remote mode is captured by the paired device; this window stays quiet.
  if (cur.mode === 'remote') return
  if (cur.mode === 'browser') startBrowserCapture(cur.language)
  else startAudioCapture(cur.microphoneId, cur.noiseReduction)
}

const captureInputs = (st: ReturnType<typeof useStore.getState>): CaptureInputs => ({
  state: st.transcription.state,
  mode: st.transcription.mode,
  language: st.settings?.transcription.language ?? 'en',
  microphoneId: st.settings?.transcription.microphoneId ?? 'default',
  noiseReduction: st.settings?.transcription.noiseReduction ?? false
})

useStore.subscribe(captureInputs, (cur) => syncCapture(cur), {
  equalityFn: (a, b) =>
    a.state === b.state &&
    a.mode === b.mode &&
    a.language === b.language &&
    a.microphoneId === b.microphoneId &&
    a.noiseReduction === b.noiseReduction,
  fireImmediately: true
})

const subscribeSnapshot = (fn: () => void): (() => void) => {
  snapshotListeners.add(fn)
  return () => {
    snapshotListeners.delete(fn)
  }
}

interface CaptureState extends CaptureSnapshot {
  requestAccess: () => void
}

/** Surfaces the module-level capture status, plus the permission retry. */
function useTranscriptionCapture(): CaptureState {
  const current = useSyncExternalStore(subscribeSnapshot, () => snapshot)

  const requestAccess = useCallback(() => {
    void window.autosermon['system:requestPermission']('microphone')
      .then((perm) => {
        if (perm.microphone === 'granted') {
          publish({ error: null, denied: false })
          syncCapture(captureInputs(useStore.getState()), true)
        } else {
          publish({
            error: 'AutoSermon still does not have microphone access. Grant it in your system privacy settings.',
            denied: true
          })
        }
      })
      .catch(() => publish({ error: 'Could not ask the system for microphone access.', denied: false }))
  }, [])

  return { error: current.error, denied: current.denied, requestAccess }
}

/* -------------------------------------------------- display toggles */

const readFlag = (key: string, fallback: boolean): boolean => {
  try {
    const raw = window.localStorage.getItem(key)
    return raw === null ? fallback : raw === '1'
  } catch {
    return fallback
  }
}

/** Small persisted UI switch — the design's transcription display options. */
function useStickyFlag(key: string, fallback: boolean): [boolean, (next: boolean) => void] {
  const [value, setValue] = useState(() => readFlag(key, fallback))
  const set = useCallback(
    (next: boolean) => {
      setValue(next)
      try {
        window.localStorage.setItem(key, next ? '1' : '0')
      } catch {
        /* private mode — the toggle just will not persist */
      }
    },
    [key]
  )
  return [value, set]
}

/* ------------------------------------------------------- highlighting */

const FALLBACK_BOOKS = [
  'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth', '1 Samuel', '2 Samuel',
  '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra', 'Nehemiah', 'Esther', 'Job', 'Psalm', 'Psalms',
  'Proverbs', 'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel', 'Hosea',
  'Joel', 'Amos', 'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah', 'Malachi',
  'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians', '2 Corinthians', 'Galatians', 'Ephesians',
  'Philippians', 'Colossians', '1 Thessalonians', '2 Thessalonians', '1 Timothy', '2 Timothy', 'Titus', 'Philemon',
  'Hebrews', 'James', '1 Peter', '2 Peter', '1 John', '2 John', '3 John', 'Jude', 'Revelation'
]

const escapeRe = (v: string): string => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const buildReferenceSource = (names: string[]): string => {
  const alt = names
    .filter((n) => n.length > 1)
    .sort((a, b) => b.length - a.length)
    .map(escapeRe)
    .join('|')
  return `\\b(?:${alt})\\.?\\s+\\d{1,3}(?::\\d{1,3}(?:\\s*[-–]\\s*\\d{1,3})?)?`
}

interface Mark {
  start: number
  end: number
  className: string
}

const collect = (text: string, source: string, className: string, marks: Mark[]): void => {
  const re = new RegExp(source, 'gi')
  let match = re.exec(text)
  while (match) {
    if (match[0].length) marks.push({ start: match.index, end: match.index + match[0].length, className })
    if (re.lastIndex === match.index) re.lastIndex += 1
    match = re.exec(text)
  }
}

const renderMarked = (text: string, marks: Mark[]): React.ReactNode => {
  if (marks.length === 0) return text
  const sorted = marks.slice().sort((a, b) => a.start - b.start || b.end - a.end)
  const parts: React.ReactNode[] = []
  let cursor = 0
  sorted.forEach((m, i) => {
    if (m.start < cursor) return
    if (m.start > cursor) parts.push(text.slice(cursor, m.start))
    parts.push(
      <mark key={`${m.start}-${i}`} className={m.className}>
        {text.slice(m.start, m.end)}
      </mark>
    )
    cursor = m.end
  })
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

/* -------------------------------------------------------------- panel */

export interface TranscriptPanelProps {
  /** Section label — "Live transcription" on Service, "Live transcript" on Bible. */
  label?: string
  /** Hides the per-line "add as slide" button where there is no deck to add to. */
  showAddToSlide?: boolean
}

export const TranscriptPanel: React.FC<TranscriptPanelProps> = ({
  label = 'Live transcription',
  showAddToSlide = true
}) => {
  const transcription = useStore((st) => st.transcription)
  const transcript = useStore((st) => st.transcript)
  const detections = useStore((st) => st.detections)
  const aiNotes = useStore((st) => st.aiNotes)
  const query = useStore((st) => st.transcriptQuery)
  const setQuery = useStore((st) => st.setTranscriptQuery)
  const autoScroll = useStore((st) => st.autoScroll)
  const setAutoScroll = useStore((st) => st.setAutoScroll)
  const toggleTranscription = useStore((st) => st.toggleTranscription)
  const newTranscriptSession = useStore((st) => st.newTranscriptSession)
  const noiseReduction = useStore((st) => st.settings?.transcription.noiseReduction ?? false)
  const translation = useStore((st) => st.translation)
  const patchSettings = useStore((st) => st.patchSettings)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const setScreen = useStore((st) => st.setScreen)
  const setVerseTab = useStore((st) => st.setVerseTab)
  const runSearch = useStore((st) => st.runSearch)
  const activeItemId = useStore((st) => st.activeItemId)
  const activeItemSlides = useStore((st) => st.items.find((i) => i.id === st.activeItemId)?.slides.length ?? 0)
  const addSlides = useStore((st) => st.addSlides)
  const createItem = useStore((st) => st.createItem)

  const { menu, openUnder, openAt } = useMenu()
  const { push } = useToast()
  const capture = useTranscriptionCapture()

  const [showTranscript, setShowTranscript] = useStickyFlag('as.tr.showTranscript', true)
  const [highlightVerses, setHighlightVerses] = useStickyFlag('as.tr.highlightVerses', true)
  const [highlightNotes, setHighlightNotes] = useStickyFlag('as.tr.highlightNotes', false)

  const [books, setBooks] = useState<BibleBook[]>([])
  useEffect(() => {
    let alive = true
    void window.autosermon['bible:books'](translation)
      .then((list) => {
        if (alive) setBooks(list)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [translation])

  const referenceSource = useMemo(() => {
    const names = books.length ? books.flatMap((b) => [b.name, b.abbr]).filter(Boolean) : FALLBACK_BOOKS
    return buildReferenceSource(names)
  }, [books])

  const listening = transcription.state === 'listening'
  const busy = transcription.state === 'starting' || transcription.state === 'stopping'

  const bodyRef = useRef<HTMLDivElement>(null)
  const lines = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? transcript.filter((l) => l.text.toLowerCase().includes(q)) : transcript
  }, [transcript, query])

  useEffect(() => {
    if (!autoScroll) return
    const el = bodyRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length, autoScroll, transcript])

  const addAsSlide = useCallback(
    async (text: string): Promise<void> => {
      try {
        let itemId = activeItemId
        if (!itemId) {
          const created = await createItem({ name: 'Transcript notes', kind: 'presentation' })
          itemId = created.id
        }
        const slide = textSlide(text, {
          background: gradientBg(PRESET_BACKGROUNDS[activeItemSlides % PRESET_BACKGROUNDS.length])
        })
        await addSlides(itemId, [slide])
        push('success', 'Line added as a slide.')
      } catch (err) {
        push('error', `Could not add the slide. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [activeItemId, activeItemSlides, addSlides, createItem, push]
  )

  const lineMenu = useCallback(
    (line: TranscriptLine): MenuItemSpec[] => [
      ...(showAddToSlide ? [{ label: 'Add as slide', onSelect: () => void addAsSlide(line.text) } as MenuItemSpec] : []),
      {
        label: 'Copy text',
        right: '⌘C',
        onSelect: () => {
          void window.autosermon['system:clipboardWrite'](line.text)
          push('info', 'Line copied.')
        }
      },
      {
        label: 'Search Bible for this',
        onSelect: () => {
          setScreen('verses')
          setVerseTab('chat')
          void runSearch(line.text)
        }
      }
    ],
    [addAsSlide, push, runSearch, setScreen, setVerseTab, showAddToSlide]
  )

  const optionItems = useCallback(
    (): MenuItemSpec[] => [
      {
        label: 'Noise reduction',
        checked: noiseReduction,
        onSelect: () => void patchSettings({ transcription: { noiseReduction: !noiseReduction } })
      },
      { label: 'Display options', header: true },
      { label: 'Transcript', checked: showTranscript, onSelect: () => setShowTranscript(!showTranscript) },
      {
        label: 'Highlight detected verses',
        checked: highlightVerses,
        onSelect: () => setHighlightVerses(!highlightVerses)
      },
      { label: 'Highlight AI notes', checked: highlightNotes, onSelect: () => setHighlightNotes(!highlightNotes) },
      { sep: true },
      { label: '+ New session', onSelect: () => void newTranscriptSession() },
      { label: 'Transcript history', onSelect: () => setOverlay({ transcriptHistoryOpen: true }) },
      { label: 'Transcription settings', onSelect: () => setSettingsPage('transcription') },
      { label: 'Bible & AI settings', onSelect: () => setSettingsPage('bible') }
    ],
    [
      highlightNotes,
      highlightVerses,
      newTranscriptSession,
      noiseReduction,
      patchSettings,
      setHighlightNotes,
      setHighlightVerses,
      setOverlay,
      setSettingsPage,
      setShowTranscript,
      showTranscript
    ]
  )

  const noteSources = useMemo(
    () => aiNotes.map((n) => n.text.trim()).filter((t) => t.length > 8).slice(0, 40),
    [aiNotes]
  )
  const detectionSources = useMemo(() => detections.map((d) => d.ref).filter(Boolean).slice(0, 40), [detections])

  const marksFor = useCallback(
    (text: string): Mark[] => {
      const marks: Mark[] = []
      if (highlightVerses) {
        collect(text, referenceSource, s.markVerse, marks)
        detectionSources.forEach((ref) => collect(text, escapeRe(ref), s.markVerse, marks))
      }
      if (highlightNotes) noteSources.forEach((note) => collect(text, escapeRe(note), s.markNote, marks))
      const q = query.trim()
      if (q.length > 1) collect(text, escapeRe(q), s.markQuery, marks)
      return marks
    },
    [detectionSources, highlightNotes, highlightVerses, noteSources, query, referenceSource]
  )

  const startStopLabel = busy
    ? transcription.state === 'starting'
      ? 'Starting'
      : 'Stopping'
    : listening
      ? 'Stop'
      : 'Start'

  return (
    <div className={s.transcript} data-tour="transcript">
      <div className={s.trHeader}>
        <span className="label" style={{ flex: 1 }}>
          {label}
        </span>
        <span className={s.trClock} style={{ color: listening ? 'var(--fg)' : 'var(--fg-subtle)' }}>
          {ms(transcription.elapsed)}
        </span>
        <button
          type="button"
          className={cx(s.trBtn, listening && s.trBtnOn)}
          title="Start / stop transcription (Shift+T)"
          disabled={busy}
          onClick={() => void toggleTranscription()}
        >
          {busy ? <Spinner /> : <span className={cx(s.trBtnDot, listening && s.trBtnDotSquare)} />}
          {startStopLabel}
        </button>
        <button
          type="button"
          className={s.smallBtn}
          style={{ width: 26, height: 26, fontSize: 13, borderRadius: 'var(--r)' }}
          title="Transcription options"
          aria-label="Transcription options"
          onClick={(e) => openUnder(e, optionItems(), 262)}
        >
          ···
        </button>
      </div>

      {transcription.state === 'error' && (
        <div className={cx(s.banner, s.bannerDanger)} role="alert">
          <p className={s.bannerText}>{transcription.message ?? 'Transcription stopped unexpectedly.'}</p>
          <div className={s.bannerRow}>
            <Button size="xs" onClick={() => void toggleTranscription()} title="Try starting transcription again">
              Try again
            </Button>
            <Button size="xs" variant="subtle" onClick={() => setSettingsPage('transcription')}>
              Transcription settings
            </Button>
          </div>
        </div>
      )}

      {capture.error && (
        <div className={cx(s.banner, capture.denied && s.bannerDanger)} role="alert">
          <p className={s.bannerText}>{capture.error}</p>
          <div className={s.bannerRow}>
            {capture.denied && (
              <Button
                size="xs"
                variant="primary"
                onClick={capture.requestAccess}
                title="Ask the system for microphone access"
              >
                Request access
              </Button>
            )}
            <Button size="xs" variant="subtle" onClick={() => setSettingsPage('permissions')}>
              Permissions
            </Button>
          </div>
        </div>
      )}

      <div className={s.trSearch}>
        <InputGroup style={{ flex: 1 }}>
          <SearchIcon size={12} color="var(--fg-subtle)" />
          <input
            value={query}
            placeholder="Search transcript"
            title="Search within the transcript"
            aria-label="Search transcript"
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className={s.iconX}
              title="Clear search"
              aria-label="Clear transcript search"
              onClick={() => setQuery('')}
            >
              ×
            </button>
          )}
        </InputGroup>
        <label className={s.checkLabel} title="Follow the latest line">
          <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
          Auto-scroll
        </label>
      </div>

      <div className={s.trBody} ref={bodyRef}>
        {!showTranscript ? (
          <div className={s.trEmpty}>
            <p className={s.trEmptyText}>
              The transcript is hidden. Turn it back on from the ··· menu under Display options.
            </p>
            <Button size="xs" onClick={() => setShowTranscript(true)}>
              Show transcript
            </Button>
          </div>
        ) : lines.length > 0 ? (
          <div className={s.lines}>
            {lines.map((line) => (
              <div
                key={line.id}
                className={cx(s.line, !line.final && s.lineInterim)}
                title={line.final ? 'Right-click for options' : 'Still being refined · right-click for options'}
                onContextMenu={(e) => openAt(e, lineMenu(line))}
              >
                <span className={s.lineTime}>{ms(line.t)}</span>
                <p className={s.lineText}>{renderMarked(line.text, marksFor(line.text))}</p>
                {showAddToSlide && (
                  <button
                    type="button"
                    className={s.lineAdd}
                    title="Add this line as a slide"
                    aria-label={`Add "${line.text.slice(0, 40)}" as a slide`}
                    onClick={() => void addAsSlide(line.text)}
                  >
                    +
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : transcript.length > 0 ? (
          <div className={s.trEmpty}>
            <p className={s.trEmptyText}>No transcript line matches “{query.trim()}”.</p>
            <Button size="xs" onClick={() => setQuery('')}>
              Clear search
            </Button>
          </div>
        ) : (
          <div className={s.trEmpty}>
            <div className={s.micIcon} aria-hidden>
              <div className={s.micIconInner} />
            </div>
            <p className={s.trEmptyText}>
              {listening
                ? 'Listening… the first words will appear here within a few seconds.'
                : showAddToSlide
                  ? 'Press Start to transcribe. Any line can be dropped into a slide with +.'
                  : 'Press Start. Bible references are detected automatically as the speaker talks.'}
            </p>
          </div>
        )}
      </div>

      {menu}
    </div>
  )
}
