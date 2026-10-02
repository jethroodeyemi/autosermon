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
import type { TranscriptLine } from '@shared/types'
import { PRESET_BACKGROUNDS, gradientBg, textSlide } from '@shared/defaults'
import { useStore } from '@/store'
import { ms } from '@/lib/format'
import { Button, InputGroup, SearchIcon, Spinner, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { HeardRail } from './HeardRail'
import s from './service.module.css'
import { keyLabel } from '@/lib/chord'
import { useModelSetup } from '@/hooks/useModelSetup'

/* -------------------------------------------------------- capture */

/**
 * 16 kHz mono, 100 ms per push.
 *
 * A word's last sample used to wait for a 4096-frame processor buffer and then
 * for a 250 ms chunk to fill before the main process saw it: a median of 251 ms
 * (p90 391) on the way to the recogniser, modelled over the real push cadence,
 * and missing from every latency the app reports, because `heardAt` is stamped
 * when audio reaches the main process. 1024 frames and 100 ms pushes bring it to
 * a median of 81 ms (p90 126), for ten small messages a second.
 */
const TARGET_RATE = 16_000
const CHUNK_SAMPLES = TARGET_RATE / 10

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
  /** Capture rate for the microphone. The wire format is always 16 kHz. */
  sampleRate: number
}

let snapshot: CaptureSnapshot = { error: null, denied: false }
const snapshotListeners = new Set<() => void>()

const publish = (next: CaptureSnapshot): void => {
  if (next.error === snapshot.error && next.denied === snapshot.denied) return
  snapshot = next
  snapshotListeners.forEach((fn) => fn())
}

/**
 * A windowed-sinc low-pass, carried across buffers.
 *
 * Decimating without one folds every frequency above the new Nyquist back
 * into the speech band, which is what the hand-written downsample here used
 * to do. Only reached when the AudioContext would not run at 16 kHz; state is
 * kept between calls so the filter does not restart, and click, on every
 * 4096-sample buffer.
 */
const makeLowPass = (ratio: number): ((input: Float32Array) => Float32Array) => {
  const taps = 65
  const mid = (taps - 1) / 2
  const cutoff = 0.45 / ratio
  const h = new Float32Array(taps)
  let sum = 0
  for (let i = 0; i < taps; i += 1) {
    const n = i - mid
    const sinc = n === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * n) / (Math.PI * n)
    // Hamming window, so the stop band is deep enough to matter.
    h[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)))
    sum += h[i]
  }
  for (let i = 0; i < taps; i += 1) h[i] /= sum

  const history = new Float32Array(taps - 1)
  return (input) => {
    const padded = new Float32Array(history.length + input.length)
    padded.set(history, 0)
    padded.set(input, history.length)
    const out = new Float32Array(input.length)
    for (let i = 0; i < input.length; i += 1) {
      let acc = 0
      for (let k = 0; k < taps; k += 1) acc += h[k] * (padded[i + history.length - k + mid] ?? 0)
      out[i] = acc
    }
    history.set(padded.subarray(padded.length - history.length))
    return out
  }
}

let teardownCapture: (() => void) | null = null
let captureKey = ''

const stopCapture = (): void => {
  teardownCapture?.()
  teardownCapture = null
  captureKey = ''
}

const startAudioCapture = (microphoneId: string, noiseReduction: boolean, captureRate: number): void => {
  let stopped = false
  const constraint: MediaTrackConstraints = {
    channelCount: 1,
    noiseSuppression: noiseReduction,
    /*
     * Never, and not the operator's to turn on.
     *
     * Echo cancellation removes from the microphone whatever the machine is
     * playing out of the speakers, which it can only do if it is given that
     * signal to subtract. Nothing here plays audio out — the capture graph
     * ends in a gain node held at zero, a few lines below, precisely so it
     * does not — so there is no echo to cancel and nothing to subtract.
     * Switched on, it is a filter fitting itself to silence and taking part
     * of a choir away with it, and this is a desk feed with the room's own
     * PA already in it.
     *
     * It was wired to the Noise reduction setting, which is a different
     * claim about a different problem.
     */
    echoCancellation: false,
    autoGainControl: true,
    /*
     * The Sample rate setting describes the microphone, and this is the only
     * place a microphone can be told about it. It used to reach the
     * AudioContext instead, which is not the device — so the setting changed
     * how the audio was resampled on the way out and never touched the input
     * it claimed to configure. `ideal`, not `exact`, so a device that cannot
     * do it still opens.
     */
    sampleRate: { ideal: captureRate }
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

      /*
       * What the device actually agreed to, which is not what was asked for.
       *
       * Every constraint above is a request: a device may refuse the rate,
       * ignore the channel count, or apply processing whatever was asked for.
       * Nothing recorded what was granted, so a question as basic as "is
       * automatic gain control on for this microphone" could only be argued
       * about. One line settles it for whoever has the recording afterwards.
       */
      const track = stream.getAudioTracks()[0]
      if (track) {
        const got = track.getSettings() as MediaTrackSettings & { autoGainControl?: boolean }
        console.info(
          `capture: ${track.label || 'device'} ${got.sampleRate ?? '?'}Hz ch=${got.channelCount ?? '?'} ` +
            `agc=${got.autoGainControl ?? '?'} ns=${got.noiseSuppression ?? '?'} aec=${got.echoCancellation ?? '?'}`
        )
      }

      /*
       * Run the graph at 16 kHz and let Chromium do the rate conversion.
       *
       * Every speech model here wants 16 kHz mono, and something has to get
       * the microphone's rate down to it. This used to run the graph at the
       * microphone's rate and decimate by hand, picking every third sample
       * with a linear interpolation between neighbours — which is not a
       * filter. Everything the microphone heard above 8 kHz folded back down
       * into the speech band as noise. On clean audio it made no difference;
       * with room noise present, word error against a fixed passage was 8.5%
       * that way and 2.1% through a proper resampler.
       *
       * Asking the AudioContext for 16 kHz hands the job to Chromium's own
       * resampler, which does filter. The manual path below stays for a
       * runtime that refuses the rate, but it low-passes first now.
       */
      let ctx: AudioContext
      try {
        ctx = new AudioContext({ sampleRate: TARGET_RATE })
      } catch {
        ctx = new AudioContext()
      }
      void ctx.resume().catch(() => undefined)
      const source = ctx.createMediaStreamSource(stream)
      const processor = ctx.createScriptProcessor(1024, 1, 1)
      // A silent sink keeps the processor pumping without echoing into the room.
      const sink = ctx.createGain()
      sink.gain.value = 0

      const ratio = ctx.sampleRate / TARGET_RATE
      let queue: number[] = []
      // Only built when the context would not run at 16 kHz; at ratio 1 there
      // is nothing to filter and nothing to interpolate.
      const lowPass = ratio > 1.001 ? makeLowPass(ratio) : null

      processor.onaudioprocess = (e) => {
        const raw = e.inputBuffer.getChannelData(0)
        if (!lowPass) {
          for (let i = 0; i < raw.length; i += 1) queue.push(raw[i] ?? 0)
        } else {
          const input = lowPass(raw)
          const outLength = Math.floor(input.length / ratio)
          for (let i = 0; i < outLength; i += 1) {
            const pos = i * ratio
            const i0 = Math.floor(pos)
            const frac = pos - i0
            const a = input[i0] ?? 0
            const b = input[i0 + 1] ?? a
            queue.push(a + (b - a) * frac)
          }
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
        publish({ error: 'Microphone access was denied.', denied: true })
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        publish({ error: 'Microphone unavailable.', denied: false })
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
  const key = [
    cur.mode,
    cur.language,
    cur.microphoneId,
    String(cur.noiseReduction),
    String(cur.sampleRate)
  ].join('|')
  if (!force && key === captureKey && teardownCapture) return
  stopCapture()
  captureKey = key
  // Remote mode is captured by the paired device; this window stays quiet.
  if (cur.mode === 'remote') return
  else startAudioCapture(cur.microphoneId, cur.noiseReduction, cur.sampleRate)
}

const captureInputs = (st: ReturnType<typeof useStore.getState>): CaptureInputs => ({
  state: st.transcription.state,
  mode: st.transcription.mode,
  language: st.settings?.transcription.language ?? 'en',
  microphoneId: st.settings?.transcription.microphoneId ?? 'default',
  noiseReduction: st.settings?.transcription.noiseReduction ?? false,
  sampleRate: st.settings?.transcription.sampleRate ?? 48000
})

useStore.subscribe(captureInputs, (cur) => syncCapture(cur), {
  equalityFn: (a, b) =>
    a.state === b.state &&
    a.mode === b.mode &&
    a.language === b.language &&
    a.microphoneId === b.microphoneId &&
    a.noiseReduction === b.noiseReduction &&
    a.sampleRate === b.sampleRate,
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
            error: 'Still no microphone access. Allow it in system privacy settings.',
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

const escapeRe = (v: string): string => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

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

const TranscriptPanelView: React.FC<TranscriptPanelProps> = ({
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
  const autoRunning = useStore((st) => st.director?.enabled === true)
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
  const { setup, retry: retrySetup } = useModelSetup()

  const [showTranscript, setShowTranscript] = useStickyFlag('as.tr.showTranscript', true)
  const [highlightVerses, setHighlightVerses] = useStickyFlag('as.tr.highlightVerses', true)
  const [highlightNotes, setHighlightNotes] = useStickyFlag('as.tr.highlightNotes', false)


  const listening = transcription.state === 'listening'
  /*
   * A Start kept until the speech model has downloaded (main's start()). The
   * button stays live, as Cancel, because the wait can be minutes long.
   */
  const waiting = transcription.state === 'starting' && setup?.startsAfter === true
  const busy = (transcription.state === 'starting' || transcription.state === 'stopping') && !waiting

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

  /*
   * Where a transcript line becomes a slide is the operator's call.
   *
   * It used to go into whatever item was selected, or into an invented
   * "Transcript notes" — see overlays/DestinationDialog for why that is the
   * wrong default during a live service.
   */
  const addAsSlide = useCallback(
    async (text: string): Promise<void> => {
      const slide = textSlide(text, {
        background: gradientBg(PRESET_BACKGROUNDS[activeItemSlides % PRESET_BACKGROUNDS.length])
      })
      setOverlay({ addSlideTo: { slides: [slide], label: 'Transcript notes' } })
    },
    [activeItemSlides, setOverlay]
  )

  const lineMenu = useCallback(
    (line: TranscriptLine): MenuItemSpec[] => [
      ...(showAddToSlide ? [{ label: 'Add as slide', onSelect: () => void addAsSlide(line.text) } as MenuItemSpec] : []),
      {
        label: 'Copy text',
        right: keyLabel('Mod+C'),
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
  /*
   * The words that produced a detection, which is what the transcript actually
   * contains — "Judges 4." rather than the "Judges 4:1" it resolved to.
   */
  const sourceTexts = useMemo(
    () =>
      detections
        .map((d) => (d.sourceText ?? '').trim())
        .filter((t) => t.length > 3 && t.length < 120)
        .slice(0, 40),
    [detections]
  )

  const marksFor = useCallback(
    (text: string): Mark[] => {
      const marks: Mark[] = []
      if (highlightVerses) {
        /*
         * Green means detected, and only that.
         *
         * This used to mark anything shaped like a reference as well, so a
         * line could be highlighted as scripture while the Detected panel
         * beside it held nothing — the app disagreeing with itself about
         * whether it had found a verse. What was actually found is the only
         * thing worth colouring.
         */
        detectionSources.forEach((ref) => collect(text, escapeRe(ref), s.markVerse, marks))
        sourceTexts.forEach((source) => collect(text, escapeRe(source), s.markVerse, marks))
      }
      if (highlightNotes) noteSources.forEach((note) => collect(text, escapeRe(note), s.markNote, marks))
      const q = query.trim()
      if (q.length > 1) collect(text, escapeRe(q), s.markQuery, marks)
      return marks
    },
    [detectionSources, highlightNotes, highlightVerses, noteSources, query, sourceTexts]
  )

  const startStopLabel = waiting
    ? 'Cancel'
    : busy
      ? transcription.state === 'starting'
        ? 'Starting'
        : 'Stopping'
      : listening
        ? 'Stop'
        : 'Start'

  return (
    <div className={s.transcript} data-tour="transcript">
      <div className={s.trHeader}>
        <span className={cx('label', s.trLabel)} title={label}>
          <span className={s.trLabelFull}>{label}</span>
          <span className={s.trLabelShort}>Transcript</span>
        </span>
        <span className={s.trClock} style={{ color: listening ? 'var(--fg)' : 'var(--fg-subtle)' }}>
          {ms(transcription.elapsed)}
        </span>
        <button
          type="button"
          className={cx(s.trBtn, listening && s.trBtnOn)}
          /*
           * Held on while the app is running the service, which needs to hear
           * the room to do anything at all. Stopping it there would leave a
           * director listening to silence and an operator with no sign of it.
           */
          title={
            autoRunning
              ? 'Controlled by Auto'
              : waiting
                ? 'Cancel starting transcription'
                : 'Start / stop transcription (Shift+T)'
          }
          disabled={busy || autoRunning}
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

      {/*
        The speech model a new install fetches by itself (main's auto-model.ts).
        Where the operator is looking when they first press Start, so the wait
        and anything that went wrong are said here, once.
      */}
      {setup && !(setup.state === 'manual' && transcription.state === 'error') && (
        <div
          className={cx(s.banner, setup.state === 'failed' && s.bannerDanger)}
          role={setup.state === 'downloading' ? 'status' : 'alert'}
          data-testid="model-setup"
        >
          {setup.state === 'downloading' ? (
            <>
              <p className={s.bannerText}>Downloading the speech model · {setup.percent}%</p>
              <div
                role="progressbar"
                aria-label="Speech model download"
                aria-valuenow={setup.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                style={{ height: 4, borderRadius: 2, background: 'var(--border)', overflow: 'hidden' }}
              >
                <div style={{ width: `${setup.percent}%`, height: '100%', background: 'var(--accent)' }} />
              </div>
              {setup.startsAfter ? <p className={s.bannerText}>Transcription starts when it finishes</p> : null}
            </>
          ) : (
            <>
              <p className={s.bannerText}>{setup.message}</p>
              <div className={s.bannerRow}>
                <Button size="xs" onClick={retrySetup}>
                  {setup.state === 'failed' ? 'Retry' : 'Check again'}
                </Button>
                <Button size="xs" variant="subtle" onClick={() => setSettingsPage('transcription')}>
                  Transcription settings
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {transcription.state === 'error' && (
        <div className={cx(s.banner, s.bannerDanger)} role="alert">
          <p className={s.bannerText}>{transcription.message ?? 'Transcription stopped unexpectedly.'}</p>
          <div className={s.bannerRow}>
            <Button size="xs" onClick={() => void toggleTranscription()}>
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
              <Button size="xs" variant="primary" onClick={capture.requestAccess}>
                Request access
              </Button>
            )}
            {/*
              Where the fix is: a refusal is the system's permission, anything
              else (unplugged, taken, gone) is the choice of microphone.
            */}
            {capture.denied ? (
              <Button size="xs" variant="subtle" onClick={() => setSettingsPage('permissions')}>
                Permissions
              </Button>
            ) : (
              <Button size="xs" variant="subtle" onClick={() => setSettingsPage('transcription', 'Microphone')}>
                Choose microphone
              </Button>
            )}
          </div>
        </div>
      )}

      <div className={s.trSearch}>
        <InputGroup style={{ flex: 1 }}>
          <SearchIcon size={12} color="var(--fg-subtle)" />
          <input
            value={query}
            placeholder="Search transcript"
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
        <label className={s.checkLabel} title="Auto-scroll">
          <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
          <span className={s.checkLabelText}>Auto-scroll</span>
        </label>
      </div>

      <HeardRail />

      <div className={s.trBody} ref={bodyRef}>
        {!showTranscript ? (
          <div className={s.trEmpty}>
            <p className={s.trEmptyText}>Transcript hidden</p>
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
                title={line.final ? undefined : 'Still being refined'}
                onContextMenu={(e) => openAt(e, lineMenu(line))}
              >
                <span className={s.lineTime}>{ms(line.t)}</span>
                <p className={s.lineText}>{renderMarked(line.text, marksFor(line.text))}</p>
                {showAddToSlide && (
                  <button
                    type="button"
                    className={s.lineAdd}
                    title="Add as slide"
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
            <p className={s.trEmptyText}>No lines match “{query.trim()}”</p>
            <Button size="xs" onClick={() => setQuery('')}>
              Clear search
            </Button>
          </div>
        ) : (
          <div className={s.trEmpty}>
            <div className={s.micIcon} aria-hidden>
              <div className={s.micIconInner} />
            </div>
            <p className={s.trEmptyText}>{listening ? 'Listening…' : 'Press Start to transcribe'}</p>
          </div>
        )}
      </div>

      {menu}
    </div>
  )
}

/** Memoised: the Presentation screen re-renders with its deck, and this has nothing to redraw then. */
export const TranscriptPanel = React.memo(TranscriptPanelView)
