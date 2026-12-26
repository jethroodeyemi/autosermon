/**
 * Live transcription rail.
 *
 * As well as rendering the transcript this module *is* the renderer-side audio
 * capture: the main process owns the ASR session, but microphone access lives
 * in a window, so this downsamples microphone audio to 16 kHz mono PCM16 — on
 * the audio thread where it can (captureWorklet) — and pushes 100 ms buffers
 * upstream. Capture is driven by a module-level store subscription
 * rather than the component, so a session keeps streaming while the operator is
 * on another screen. The panel itself is shared with the Bible screen, hence no
 * required props.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { TranscriptLine } from '@shared/types'
import { sermonLanguage } from '@shared/languages'
import { textLanguage } from '@shared/typesetting'
import { PRESET_BACKGROUNDS, gradientBg, textSlide } from '@shared/defaults'
import { folded } from '@shared/words'
import { useStore } from '@/store'
import { ms } from '@/lib/format'
import { Button, InputGroup, SearchIcon, Spinner, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { SermonLanguageSelect } from '@/components/SermonLanguage'
import { HeardRail } from './HeardRail'
import s from './service.module.css'
import { keyLabel } from '@/lib/chord'
import { useHotkeyLabel } from '@/hooks/useHotkeyLabel'
import { useModelSetup } from '@/hooks/useModelSetup'
import { useStableCallback } from '@/lib/useStableCallback'
import { makeHighlighter, type Highlighter, type Mark, type MarkGroup } from './transcriptMarks'
import { CAPTURE_PROCESSOR, PcmChunker, TARGET_RATE } from './captureDsp'
import captureWorkletUrl from './captureWorklet?worker&url'

/* -------------------------------------------------------- capture */

/*
 * 16 kHz mono, 100 ms per push (captureDsp).
 *
 * A word's last sample used to wait for a 4096-frame processor buffer and then
 * for a 250 ms chunk to fill before the main process saw it: a median of 251 ms
 * (p90 391) on the way to the recogniser, modelled over the real push cadence,
 * and missing from every latency the app reports, because `heardAt` is stamped
 * when audio reaches the main process. 1024 frames and 100 ms pushes bring it to
 * a median of 81 ms (p90 126), for ten small messages a second. The audio
 * worklet hands over 128 frames at a time, so a chunk leaves as it fills.
 */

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

/** Where the microphone's samples are cut into chunks, and how to let go of it. */
interface CaptureTap {
  node: AudioNode
  detach: () => void
}

/**
 * On the audio thread, where a busy window cannot drop audio (captureWorklet).
 * Null where the runtime has no worklets or the module would not load, and
 * the window-thread tap below does the same job.
 */
const workletTap = async (ctx: AudioContext, send: (pcm: ArrayBuffer) => void): Promise<CaptureTap | null> => {
  if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return null
  try {
    await ctx.audioWorklet.addModule(captureWorkletUrl)
    const node = new AudioWorkletNode(ctx, CAPTURE_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      // Mixed down to one channel before it arrives, as the ScriptProcessor's single input did.
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers'
    })
    node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => send(e.data)
    return {
      node,
      detach: () => {
        node.port.onmessage = null
        node.port.postMessage('stop')
        node.port.close()
      }
    }
  } catch (err) {
    console.warn('capture: the audio worklet did not load; capturing on the window thread', err)
    return null
  }
}

/** The window-thread fallback: a long task here loses the audio that arrives during it. */
const scriptTap = (ctx: AudioContext, send: (pcm: ArrayBuffer) => void): CaptureTap => {
  const processor = ctx.createScriptProcessor(1024, 1, 1)
  const chunker = new PcmChunker(ctx.sampleRate / TARGET_RATE, (pcm) => send(pcm.buffer as ArrayBuffer))
  processor.onaudioprocess = (e) => chunker.push(e.inputBuffer.getChannelData(0))
  return {
    node: processor,
    detach: () => {
      processor.onaudioprocess = null
    }
  }
}

/** What the microphone is asked for; the wire format is always 16 kHz. */
const MICROPHONE_RATE = 48_000

let teardownCapture: (() => void) | null = null
let captureKey = ''

const stopCapture = (): void => {
  teardownCapture?.()
  teardownCapture = null
  captureKey = ''
}

const startAudioCapture = (microphoneId: string, noiseReduction: boolean): void => {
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
    // The rate most USB interfaces run at. `ideal`, not `exact`, so a device that cannot do it still opens.
    sampleRate: { ideal: MICROPHONE_RATE }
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
      // A silent sink keeps the tap pumping without echoing into the room.
      const sink = ctx.createGain()
      sink.gain.value = 0
      const send = (pcm: ArrayBuffer): void => {
        void window.autosermon['transcribe:pushAudio'](pcm, false).catch(() => undefined)
      }

      let tap: CaptureTap | null = null
      const release = (): void => {
        tap?.detach()
        try {
          source.disconnect()
          tap?.node.disconnect()
          sink.disconnect()
        } catch {
          /* nodes already detached */
        }
        stream.getTracks().forEach((t) => t.stop())
        void ctx.close().catch(() => undefined)
      }
      // A stop while the worklet loads: nothing was sent, so there is nothing to end.
      teardownCapture = () => {
        stopped = true
        release()
      }

      void workletTap(ctx, send).then((fromWorklet) => {
        if (stopped) {
          fromWorklet?.detach()
          return
        }
        tap = fromWorklet ?? scriptTap(ctx, send)
        source.connect(tap.node)
        tap.node.connect(sink)
        sink.connect(ctx.destination)

        teardownCapture = () => {
          stopped = true
          release()
          void window.autosermon['transcribe:pushAudio'](new ArrayBuffer(0), true).catch(() => undefined)
        }
      })
    })
    .catch((err: unknown) => {
      const name = err instanceof Error ? err.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        publish({ error: tr('Microphone access was denied.'), denied: true })
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        publish({ error: tr('Microphone unavailable.'), denied: false })
      } else {
        publish({ error: tr('Could not open the microphone. {reason}', { reason: err instanceof Error ? err.message : '' }).trim(), denied: false })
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
  else startAudioCapture(cur.microphoneId, cur.noiseReduction)
}

const captureInputs = (st: ReturnType<typeof useStore.getState>): CaptureInputs => ({
  state: st.transcription.state,
  mode: st.transcription.mode,
  language: st.settings ? sermonLanguage(st.settings) : 'en',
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
            error: tr('Microphone access was denied. Allow it in system privacy settings.'),
            denied: true
          })
        }
      })
      .catch(() => publish({ error: tr('Could not ask the system for microphone access.'), denied: false }))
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

/** Marks come in order and never overlap (transcriptMarks). */
const renderMarked = (text: string, marks: Mark[]): React.ReactNode => {
  if (marks.length === 0) return text
  const parts: React.ReactNode[] = []
  let cursor = 0
  for (const m of marks) {
    if (m.start > cursor) parts.push(text.slice(cursor, m.start))
    parts.push(
      <mark key={m.start} className={m.className}>
        {text.slice(m.start, m.end)}
      </mark>
    )
    cursor = m.end
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

/* -------------------------------------------------------------- lines */

/**
 * The newest lines drawn; "Show earlier lines" adds as many again above.
 *
 * A paragraph ends at a pause or after 25 seconds, so a two-hour service is
 * several hundred of them, and every one used to be drawn and laid out again
 * for each word the recogniser revised. Two hundred is most of an hour. A
 * search still looks through, and shows, every line of the session.
 */
const TAIL = 200

interface RowProps {
  line: TranscriptLine
  highlight: Highlighter
  showAdd: boolean
  onMenu: (e: React.MouseEvent, line: TranscriptLine) => void
  onAdd: (text: string) => void
}

/**
 * One line, drawn again only when it changes.
 *
 * The store keeps a finished line's object when a later one is revised, so a
 * provisional word redraws the open line and nothing above it.
 */
const TranscriptRow = React.memo(function TranscriptRow({ line, highlight, showAdd, onMenu, onAdd }: RowProps) {
  return (
    <div className={cx(s.line, !line.final && s.lineInterim)} onContextMenu={(e) => onMenu(e, line)}>
      <span className={s.lineTime}>{ms(line.t)}</span>
      <p className={s.lineText} lang={textLanguage(line.text)}>{renderMarked(line.text, highlight(line.text))}</p>
      {showAdd && (
        <button
          type="button"
          className={s.lineAdd}
          title={tr('Add as slide')}
          aria-label={tr('Add "{text}" as a slide', { text: line.text.slice(0, 40) })}
          onClick={() => onAdd(line.text)}
        >
          +
        </button>
      )}
    </div>
  )
})

interface LinesProps {
  showTranscript: boolean
  onShowTranscript: (next: boolean) => void
  highlightVerses: boolean
  highlightNotes: boolean
  showAddToSlide: boolean
  listening: boolean
  onMenu: (e: React.MouseEvent, line: TranscriptLine) => void
  onAdd: (text: string) => void
}

/**
 * The transcript itself, apart from the header above it.
 *
 * Its own component so a revised word redraws the list and the session clock
 * ticking redraws neither: the header and its banners change with the
 * transcription's state, this changes with the words.
 */
const TranscriptLines = React.memo(function TranscriptLines({
  showTranscript,
  onShowTranscript,
  highlightVerses,
  highlightNotes,
  showAddToSlide,
  listening,
  onMenu,
  onAdd
}: LinesProps) {
  const transcript = useStore((st) => st.transcript)
  const detections = useStore((st) => st.detections)
  const aiNotes = useStore((st) => st.aiNotes)
  const query = useStore((st) => st.transcriptQuery)
  const setQuery = useStore((st) => st.setTranscriptQuery)
  const autoScroll = useStore((st) => st.autoScroll)

  const bodyRef = useRef<HTMLDivElement>(null)
  const q = query.trim()
  const lines = useMemo(() => {
    const needle = folded(q)
    return needle ? transcript.filter((l) => folded(l.text).includes(needle)) : transcript
  }, [transcript, q])

  // Lines revealed above the newest TAIL; a new session starts from none.
  const [earlier, setEarlier] = useState(0)
  const empty = transcript.length === 0
  useEffect(() => {
    if (empty) setEarlier(0)
  }, [empty])
  const from = q ? 0 : Math.max(0, lines.length - TAIL - earlier)
  const shown = from > 0 ? lines.slice(from) : lines

  /*
   * What is coloured, as text: the matcher is built again only when that
   * text changes, not each time a card is read or starred, because a new
   * matcher draws every line again.
   */
  const marksKey = useMemo(() => {
    const groups: MarkGroup[] = []
    if (highlightVerses) {
      /*
       * Green means detected, and only that.
       *
       * This used to mark anything shaped like a reference as well, so a
       * line could be highlighted as scripture while the Detected panel
       * beside it held nothing — the app disagreeing with itself about
       * whether it had found a verse. What was actually found is the only
       * thing worth colouring.
       *
       * The words that produced a detection are marked too, which is what
       * the transcript actually contains — "Judges 4." rather than the
       * "Judges 4:1" it resolved to.
       */
      const refs = detections.map((d) => d.ref).filter(Boolean).slice(0, 40)
      const heard = detections
        .map((d) => (d.sourceText ?? '').trim())
        .filter((t) => t.length > 3 && t.length < 120)
        .slice(0, 40)
      groups.push({ className: s.markVerse, sources: [...refs, ...heard] })
    }
    if (highlightNotes) {
      const notes = aiNotes.map((n) => n.text.trim()).filter((t) => t.length > 8).slice(0, 40)
      groups.push({ className: s.markNote, sources: notes })
    }
    if (q.length > 1) groups.push({ className: s.markQuery, sources: [q] })
    return JSON.stringify(groups)
  }, [aiNotes, detections, highlightNotes, highlightVerses, q])
  const highlight = useMemo(() => makeHighlighter(JSON.parse(marksKey) as MarkGroup[]), [marksKey])

  /*
   * Follow the newest words: before paint, so the list is never drawn a
   * frame behind, and only when the lines changed — not for a click on
   * "Show earlier lines", which would throw the operator back to the bottom.
   */
  const last = lines[lines.length - 1]
  useLayoutEffect(() => {
    if (!autoScroll || !showTranscript) return
    const el = bodyRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [autoScroll, showTranscript, last, lines.length])

  return (
    <div className={s.trBody} ref={bodyRef}>
      {!showTranscript ? (
        <div className={s.trEmpty}>
          <p className={s.trEmptyText}>{tr('Transcript hidden')}</p>
          <Button size="xs" onClick={() => onShowTranscript(true)}>
            {tr('Show transcript')}
          </Button>
        </div>
      ) : shown.length > 0 ? (
        <div className={s.lines}>
          {from > 0 && (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <Button size="xs" variant="subtle" onClick={() => setEarlier((n) => n + TAIL)}>
                {tr('Show earlier lines')}
              </Button>
            </div>
          )}
          {shown.map((line) => (
            <TranscriptRow
              key={line.id}
              line={line}
              highlight={highlight}
              showAdd={showAddToSlide}
              onMenu={onMenu}
              onAdd={onAdd}
            />
          ))}
        </div>
      ) : transcript.length > 0 ? (
        <div className={s.trEmpty}>
          <p className={s.trEmptyText}>{tr('No lines match “{text}”', { text: q })}</p>
          <Button size="xs" onClick={() => setQuery('')}>
            {tr('Clear search')}
          </Button>
        </div>
      ) : (
        <div className={s.trEmpty}>
          <div className={s.micIcon} aria-hidden>
            <div className={s.micIconInner} />
          </div>
          <p className={s.trEmptyText}>{listening ? tr('Listening…') : tr('Press Start to transcribe')}</p>
          <SermonLanguageSelect />
        </div>
      )}
    </div>
  )
})

/* ------------------------------------------------------------- header */

/** The session clock: the one part of the panel that changes every second. */
const TranscriptClock: React.FC = () => {
  const elapsed = useStore((st) => st.transcription.elapsed)
  const listening = useStore((st) => st.transcription.state === 'listening')
  return (
    <span className={s.trClock} style={{ color: listening ? 'var(--fg)' : 'var(--fg-subtle)' }}>
      {ms(elapsed)}
    </span>
  )
}

/**
 * The speech model a new install fetches by itself (main's auto-model.ts).
 * Where the operator is looking when they first press Start, so the wait
 * and anything that went wrong are said here, once.
 *
 * Its own component because the setup travels on every status, a new object
 * each second while listening, and only this banner draws it.
 */
const ModelSetupBanner: React.FC = () => {
  const { setup, retry } = useModelSetup()
  const failedToStart = useStore((st) => st.transcription.state === 'error')
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  if (!setup || (setup.state === 'manual' && failedToStart)) return null
  return (
    <div
      className={cx(s.banner, setup.state === 'failed' && s.bannerDanger)}
      role={setup.state === 'downloading' ? 'status' : 'alert'}
      data-testid="model-setup"
    >
      {setup.state === 'downloading' ? (
        <>
          <p className={s.bannerText}>
            {setup.startsAfter ? tr('Starting transcription') : tr('Setting up transcription')} · {setup.percent}%
          </p>
          <div
            role="progressbar"
            aria-label={tr('Transcription setup')}
            aria-valuenow={setup.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            style={{ height: 4, borderRadius: 2, background: 'var(--border)', overflow: 'hidden' }}
          >
            <div style={{ width: `${setup.percent}%`, height: '100%', background: 'var(--fg)' }} />
          </div>
        </>
      ) : (
        <>
          <p className={s.bannerText}>{setup.message}</p>
          <div className={s.bannerRow}>
            <Button size="xs" onClick={retry}>
              {setup.state === 'failed' ? tr('Retry') : tr('Check again')}
            </Button>
            <Button size="xs" variant="subtle" onClick={() => setSettingsPage('transcription')}>
              {tr('Transcription settings')}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

/* -------------------------------------------------------------- panel */

export interface TranscriptPanelProps {
  /** Section label — "Live transcription" on Service, "Live transcript" on Bible. */
  label?: string
  /** Hides the per-line "add as slide" button where there is no deck to add to. */
  showAddToSlide?: boolean
}

const TranscriptPanelView: React.FC<TranscriptPanelProps> = ({
  label = tr('Live transcription'),
  showAddToSlide = true
}) => {
  /*
   * The status piece by piece: main sends a new one every second while
   * listening, with the clock and the level in it, and only the clock needs
   * that (TranscriptClock).
   */
  const state = useStore((st) => st.transcription.state)
  const message = useStore((st) => st.transcription.message)
  const startsAfterSetup = useStore((st) => st.transcription.setup?.startsAfter === true)
  const query = useStore((st) => st.transcriptQuery)
  const setQuery = useStore((st) => st.setTranscriptQuery)
  const autoScroll = useStore((st) => st.autoScroll)
  const setAutoScroll = useStore((st) => st.setAutoScroll)
  const toggleTranscription = useStore((st) => st.toggleTranscription)
  const toggleKey = useHotkeyLabel('toggleTranscription')
  const autoRunning = useStore((st) => st.director?.enabled === true)
  const newTranscriptSession = useStore((st) => st.newTranscriptSession)
  const noiseReduction = useStore((st) => st.settings?.transcription.noiseReduction ?? false)
  const patchSettings = useStore((st) => st.patchSettings)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const setScreen = useStore((st) => st.setScreen)
  const setVerseTab = useStore((st) => st.setVerseTab)
  const runSearch = useStore((st) => st.runSearch)

  const { menu, openUnder, openAt } = useMenu()
  const { push } = useToast()
  const capture = useTranscriptionCapture()

  const [showTranscript, setShowTranscript] = useStickyFlag('as.tr.showTranscript', true)
  const [highlightVerses, setHighlightVerses] = useStickyFlag('as.tr.highlightVerses', true)
  const [highlightNotes, setHighlightNotes] = useStickyFlag('as.tr.highlightNotes', false)

  const listening = state === 'listening'
  /*
   * A Start kept until the speech model has downloaded (main's start()). The
   * button stays live, as Cancel, because the wait can be minutes long.
   */
  const waiting = state === 'starting' && startsAfterSetup
  const busy = (state === 'starting' || state === 'stopping') && !waiting

  /*
   * Where a transcript line becomes a slide is the operator's call.
   *
   * It used to go into whatever item was selected, or into an invented
   * "Transcript notes" — see overlays/DestinationDialog for why that is the
   * wrong default during a live service.
   *
   * The selected item is read when the line is added, not watched: watching
   * it searched the whole library on every change to the store.
   */
  const addAsSlide = useStableCallback((text: string): void => {
    const st = useStore.getState()
    const slides = st.items.find((i) => i.id === st.activeItemId)?.slides.length ?? 0
    const slide = textSlide(text, {
      background: gradientBg(PRESET_BACKGROUNDS[slides % PRESET_BACKGROUNDS.length])
    })
    setOverlay({ addSlideTo: { slides: [slide], label: tr('Transcript notes') } })
  })

  const lineMenu = useCallback(
    (line: TranscriptLine): MenuItemSpec[] => [
      ...(showAddToSlide ? [{ label: tr('Add as slide'), onSelect: () => addAsSlide(line.text) } as MenuItemSpec] : []),
      {
        label: tr('Copy text'),
        right: keyLabel('Mod+C'),
        onSelect: () => {
          void window.autosermon['system:clipboardWrite'](line.text)
          push('info', tr('Line copied.'))
        }
      },
      {
        label: tr('Search Bible for this'),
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
        label: tr('Noise reduction'),
        checked: noiseReduction,
        onSelect: () => void patchSettings({ transcription: { noiseReduction: !noiseReduction } })
      },
      { label: tr('Display options'), header: true },
      { label: tr('Transcript'), checked: showTranscript, onSelect: () => setShowTranscript(!showTranscript) },
      {
        label: tr('Highlight detected verses'),
        checked: highlightVerses,
        onSelect: () => setHighlightVerses(!highlightVerses)
      },
      { label: tr('Highlight AI notes'), checked: highlightNotes, onSelect: () => setHighlightNotes(!highlightNotes) },
      { sep: true },
      { label: tr('+ New session'), onSelect: () => void newTranscriptSession() },
      { label: tr('Transcript history'), onSelect: () => setOverlay({ transcriptHistoryOpen: true }) },
      { label: tr('Transcription settings'), onSelect: () => setSettingsPage('transcription') },
      { label: tr('Bible & AI settings'), onSelect: () => setSettingsPage('bible') }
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

  // Stable, so the memoised rows are not drawn again for a new handler.
  const onLineMenu = useStableCallback((e: React.MouseEvent, line: TranscriptLine) => openAt(e, lineMenu(line)))

  const startStopLabel = waiting
    ? tr('Cancel')
    : busy
      ? state === 'starting'
        ? tr('Starting')
        : tr('Stopping')
      : listening
        ? tr('Stop')
        : tr('Start')

  return (
    <div className={s.transcript} data-tour="transcript">
      <div className={s.trHeader}>
        <span className={cx('label', s.trLabel)} title={label}>
          <span className={s.trLabelFull}>{label}</span>
          <span className={s.trLabelShort}>{tr('Transcript')}</span>
        </span>
        <TranscriptClock />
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
              ? tr('Controlled by Auto')
              : waiting
                ? tr('Cancel starting transcription')
                : toggleKey
                  ? tr('Start / stop transcription ({key})', { key: toggleKey })
                  : tr('Start / stop transcription')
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
          title={tr('Transcription options')}
          aria-label={tr('Transcription options')}
          onClick={(e) => openUnder(e, optionItems(), 262)}
        >
          ···
        </button>
      </div>

      <ModelSetupBanner />

      {state === 'error' && (
        <div className={cx(s.banner, s.bannerDanger)} role="alert">
          <p className={s.bannerText}>{message ?? tr('Transcription stopped unexpectedly.')}</p>
          <div className={s.bannerRow}>
            <Button size="xs" onClick={() => void toggleTranscription()}>
              {tr('Try again')}
            </Button>
            <Button size="xs" variant="subtle" onClick={() => setSettingsPage('transcription')}>
              {tr('Transcription settings')}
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
                {tr('Request access')}
              </Button>
            )}
            {/* Unplugged, taken or gone: the fix is the choice of microphone. */}
            {!capture.denied && (
              <Button size="xs" variant="subtle" onClick={() => setSettingsPage('transcription')}>
                {tr('Choose microphone')}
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
            placeholder={tr('Search transcript')}
            aria-label={tr('Search transcript')}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className={s.iconX}
              title={tr('Clear search')}
              aria-label={tr('Clear transcript search')}
              onClick={() => setQuery('')}
            >
              ×
            </button>
          )}
        </InputGroup>
        <label className={s.checkLabel} title={tr('Auto-scroll')}>
          <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
          <span className={s.checkLabelText}>{tr('Auto-scroll')}</span>
        </label>
      </div>

      <HeardRail />

      <TranscriptLines
        showTranscript={showTranscript}
        onShowTranscript={setShowTranscript}
        highlightVerses={highlightVerses}
        highlightNotes={highlightNotes}
        showAddToSlide={showAddToSlide}
        listening={listening}
        onMenu={onLineMenu}
        onAdd={addAsSlide}
      />

      {menu}
    </div>
  )
}

/** Memoised: the Presentation screen re-renders with its deck, and this has nothing to redraw then. */
export const TranscriptPanel = React.memo(TranscriptPanelView)
