/**
 * The stream window: never shown, the size of the stream.
 *
 * With this computer as the switcher, it paints what goes out: the camera on
 * air (or the slides, as the main screen shows them), a mix from the last one
 * while it runs, and the overlay screen's layers on top — the same
 * ProgramView every screen paints with, on a clear background. With an ATEM
 * sending its program back over USB, it paints that instead.
 *
 * It records itself when the main process says a stream is on (recorder.ts),
 * and watches each source for automatic switching (watcher.ts): the cameras
 * themselves, or the windows of the ATEM's multiview.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { DisplayLayout, Output, ProgramState, Settings, StreamSettings, StreamState, Theme, TimerState } from '@shared/types'
import type { LibraryLooks } from '@shared/ipc'
import { defaultLayouts } from '@shared/defaults'
import { isStageOutput } from '@shared/stage'
import { RESOLUTIONS } from '@shared/stream'
import { multiviewTiles } from '@shared/atem-multiview'
import { ProgramView } from './components/slide/ProgramView'
import { keepSame, looksChanged } from './components/slide/outputLooks'
import { useAssetResolver } from './lib/assets'
import { preloadSlideFonts } from './lib/fonts'
import { reportErrors } from './lib/reportErrors'
import { deviceName } from './stream/devices'
import { FeedKeeper, type FeedSize, type WantedFeed } from './stream/feeds'
import { StreamRecorder, canRecordH264, type RecordRun } from './stream/recorder'
import { Watcher, type WatchedSource } from './stream/watcher'
import './theme/global.css'

declare global {
  interface Window {
    __streamRecord?: (run: RecordRun) => Promise<void>
  }
}

// Every face, as on the screens: the livestream's picture is one of them.
preloadSlideFonts({ every: true })

const WATCH_MS = 500
const ONLINE_MS = 4000

type DeviceState = 'ok' | 'missing' | 'failed'

/*
 * The pictures it paints, drawn again only when what they show changes: the
 * stream's state arrives a few times a second while it is on air, and the
 * slides beneath it need not be laid out each time.
 */
const Picture = React.memo(ProgramView)

/** The ATEM's program and multiview on one capture device: opened once, for both. */
const programIsMultiview = (s: StreamSettings): boolean =>
  s.atem.programDevice === s.atem.multiviewDevice && (s.atem.programDeviceIndex ?? 0) === (s.atem.multiviewDeviceIndex ?? 0)

/**
 * One corner pixel, repainted every frame. A page is captured only when it
 * changes, so a still slide on air would send YouTube almost no frames, and
 * no key frames, and the stream would stall; this keeps the frames coming at
 * the stream's rate. Nobody can see a pixel go from black to almost black.
 */
const FrameKeeper: React.FC<{ fps: number }> = ({ fps }) => {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const g = ref.current?.getContext('2d')
    if (!g) return
    let odd = false
    const t = setInterval(() => {
      odd = !odd
      g.fillStyle = odd ? '#010101' : '#000000'
      g.fillRect(0, 0, 1, 1)
    }, 1000 / fps)
    return () => clearInterval(t)
  }, [fps])
  return <canvas ref={ref} width={1} height={1} style={{ position: 'absolute', right: 0, bottom: 0, width: 1, height: 1, zIndex: 10 }} />
}

/** A video element showing a stream, kept playing. */
const Feed: React.FC<{ stream: MediaStream | null; style?: React.CSSProperties; onVideo?: (v: HTMLVideoElement | null) => void }> = ({
  stream,
  style,
  onVideo
}) => {
  const ref = useRef<HTMLVideoElement | null>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (v.srcObject !== stream) v.srcObject = stream
    if (stream) void v.play().catch(() => undefined)
  }, [stream])
  return (
    <video
      ref={(v) => {
        ref.current = v
        onVideo?.(v)
      }}
      muted
      playsInline
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', ...style }}
    />
  )
}

const Engine: React.FC = () => {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [stream, setStream] = useState<StreamState | null>(null)
  const [program, setProgram] = useState<ProgramState | null>(null)
  const [timer, setTimer] = useState<TimerState | null>(null)
  const [layouts, setLayouts] = useState<DisplayLayout[]>(defaultLayouts())
  const [themes, setThemes] = useState<Theme[]>([])
  const [width, setWidth] = useState(window.innerWidth)
  const [feeds, setFeeds] = useState<Map<string, MediaStream>>(new Map())
  const [devices, setDevices] = useState<Record<string, DeviceState>>({})
  const [error, setError] = useState<string | null>(null)
  const resolveAsset = useAssetResolver()
  const recorder = useRef(new StreamRecorder())
  const watcher = useRef<Watcher | null>(null)
  const videos = useRef(new Map<string, HTMLVideoElement>())
  const multiview = useRef<HTMLVideoElement | null>(null)

  /* What it paints with: settings, the stream, the program, as every screen gets them. */
  useEffect(() => {
    // Unchanged layouts and themes keep their identity, so the slides beneath are not fitted again after every edit.
    const adopt = (looks: LibraryLooks): void => {
      if (looks.layouts.length) setLayouts((was) => keepSame(was, looks.layouts))
      setThemes((was) => keepSame(was, looks.themes))
    }
    void (async () => {
      const [s, st, p, t, looks] = await Promise.all([
        window.autosermon['settings:get'](),
        window.autosermon['stream:state'](),
        window.autosermon['program:state'](),
        window.autosermon['timer:state'](),
        // No item names: only a stage screen's Item object shows them.
        window.autosermon['library:looks']({ names: false })
      ])
      setSettings(s)
      setStream(st)
      setProgram(p)
      setTimer(t)
      adopt(looks)
    })()
    const onResize = (): void => setWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    const off = window.autosermon.on((e) => {
      if (e.type === 'settings:changed') setSettings(e.settings)
      else if (e.type === 'stream:state') setStream(e.state)
      else if (e.type === 'program:state') setProgram(e.state)
      else if (e.type === 'timer:state') setTimer(e.state)
      else if (e.type === 'library:changed') {
        // It paints no item names, so a song saved sends it for nothing.
        if (!looksChanged(e.collections, false)) return
        void window.autosermon['library:looks']({ names: false }).then(adopt)
      }
    })
    return () => {
      window.removeEventListener('resize', onResize)
      off()
    }
  }, [])

  const s = settings?.stream
  const run = stream?.run ?? null
  /*
   * The size the cameras are opened at. While a stream is on air it is the
   * size it started at: changing the settings then waits for the next one,
   * rather than taking every camera off air to open it again.
   */
  const size: FeedSize | null = run ? { width: run.width, height: run.height, fps: run.fps } : s ? { ...RESOLUTIONS[s.resolution], fps: s.fps } : null

  /* The devices the settings name: each camera, or the ATEM's multiview and program. */
  const wanted = useMemo((): WantedFeed[] => {
    if (!s) return []
    if (s.switcher === 'app') return s.cameras.map((c) => ({ key: `cam:${c.id}`, label: c.device, index: c.deviceIndex ?? 0 }))
    const mv = { key: 'multiview', label: s.atem.multiviewDevice, index: s.atem.multiviewDeviceIndex ?? 0 }
    const pgm = { key: 'program', label: s.atem.programDevice, index: s.atem.programDeviceIndex ?? 0 }
    return [...(mv.label ? [mv] : []), ...(pgm.label && !programIsMultiview(s) ? [pgm] : [])]
  }, [s])
  const wantedKey = JSON.stringify([wanted, size])

  /* Each camera opened once and kept while it is wanted; one that drops out comes back by itself. */
  const keeper = useRef<FeedKeeper | null>(null)
  useEffect(() => {
    const k = new FeedKeeper((now) => {
      const streams = new Map<string, MediaStream>()
      const states: Record<string, DeviceState> = {}
      for (const [key, f] of now) {
        if (f.stream) streams.set(key, f.stream)
        if (f.status !== 'opening') states[deviceName(f.label, f.index)] = f.status
      }
      // Kept as they were when nothing changed, so the status is reported, and published to every window, only on a change.
      setFeeds((was) => (was.size === streams.size && [...streams].every(([key, m]) => was.get(key) === m) ? was : streams))
      setDevices((was) => (JSON.stringify(was) === JSON.stringify(states) ? was : states))
    })
    keeper.current = k
    return () => {
      k.close()
      keeper.current = null
    }
  }, [])
  useEffect(() => {
    if (size) keeper.current?.set(wanted, size)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey])

  /* Says how it is, whenever that changes. */
  const report = useCallback(() => {
    void window.autosermon['stream:engineStatus']({
      ready: true,
      devices,
      error: error ?? watcher.current?.error ?? null,
      h264: canRecordH264(),
      recording: recorder.current.generation
    })
  }, [devices, error])
  useEffect(() => report(), [report])
  // What is said after an await must be how things are then, not when it began.
  const reportNow = useRef(report)
  reportNow.current = report

  /* Recording, started from the main process as a gesture, stopped when the run ends. */
  useEffect(() => {
    window.__streamRecord = async (run) => {
      setError(null)
      await recorder.current.start(run, (message) => setError(message))
      reportNow.current()
    }
  }, [])
  useEffect(() => {
    if (!run && recorder.current.generation !== null) {
      recorder.current.stop()
      reportNow.current()
    }
  }, [run])
  useEffect(() => () => recorder.current.stop(), [])

  /* Watching the sources for automatic switching. */
  const auto = s?.auto
  const watching = !!auto && auto.mode !== 'off'
  const sourcesToWatch = useCallback((): WatchedSource[] => {
    if (!s || !stream) return []
    if (s.switcher === 'app') {
      return s.cameras
        .map((c) => ({ key: `cam:${c.id}`, label: c.name, video: videos.current.get(`cam:${c.id}`) }))
        .filter((x): x is WatchedSource => !!x.video)
    }
    const mv = stream.atem.multiview
    const video = multiview.current
    if (!mv || !video) return []
    const tiles = multiviewTiles(mv.windowCount, mv.layout, mv.swapped)
    const inputs = new Map(stream.atem.inputs.map((i) => [i.id, i]))
    const out: WatchedSource[] = []
    for (const t of tiles) {
      const source = mv.windows.find((w) => w.index === t.window)?.source
      const input = source === undefined ? undefined : inputs.get(source)
      // Cameras only: the switcher's own sources have nobody in them.
      if (!input || input.kind !== 'external' || out.some((o) => o.key === `atem:${input.id}`)) continue
      out.push({ key: `atem:${input.id}`, label: input.long || input.short, video, crop: { x: t.x, y: t.y, w: t.w, h: t.h } })
    }
    return out
  }, [s, stream])
  const lookRef = useRef(sourcesToWatch)
  lookRef.current = sourcesToWatch

  useEffect(() => {
    if (!watching || !auto) return
    if (auto.vision === 'offline') {
      const w = (watcher.current ??= new Watcher())
      void w.load().then(() => reportNow.current())
      let told = w.error
      const t = setInterval(() => {
        const sources = lookRef.current()
        w.forget(sources.map((x) => x.key))
        const seen = w.look(sources)
        if (Object.keys(seen).length) void window.autosermon['stream:engineSignals'](seen)
        // A detector that loads and then fails on every frame says so too.
        if (w.error !== told) {
          told = w.error
          reportNow.current()
        }
      }, WATCH_MS)
      return () => clearInterval(t)
    }
    const w = (watcher.current ??= new Watcher())
    const t = setInterval(() => {
      const still = w.still(lookRef.current())
      if (still) void window.autosermon['stream:engineFrame'](still)
    }, ONLINE_MS)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, auto?.vision])
  useEffect(() => () => watcher.current?.close(), [])

  const overlayId = s?.overlayOutputId ?? null
  const outputs = program?.outputs
  const overlayOutput = useMemo((): Output | null => {
    const found = outputs?.find((o) => o.id === overlayId && !isStageOutput(o))
    return found ? { ...found, background: 'transparent' } : null
  }, [outputs, overlayId])
  // The slides as the congregation sees them: the first screen facing them that is not the overlay.
  const slidesOutput =
    outputs?.find((o) => !isStageOutput(o) && o.enabled && o.id !== overlayId) ?? outputs?.find((o) => !isStageOutput(o)) ?? null
  const timerSeconds = timer?.remaining ?? 0
  const timerActive = timer?.running ?? false
  const timerLabel = timer?.currentSessionName ?? undefined
  const timerHidden = timer?.hidden ?? false
  const viewProps = useMemo(
    () => (program ? { state: program, width, layouts, themes, timerSeconds, timerActive, timerLabel, timerHidden, resolveAsset } : null),
    [program, width, layouts, themes, timerSeconds, timerActive, timerLabel, timerHidden, resolveAsset]
  )

  if (!settings || !s || !stream || !viewProps) return null

  const onAir = stream.program
  const mix = stream.mix
  const mixStyle = (key: string): React.CSSProperties => {
    if (key === onAir) {
      if (!mix) return { zIndex: 2 }
      const elapsed = Date.now() - mix.startedAt
      return { zIndex: 2, animation: `stream-mix ${mix.durationMs}ms linear ${-elapsed}ms both` }
    }
    if (mix && key === mix.from) return { zIndex: 1 }
    return { zIndex: 0, visibility: 'hidden' }
  }
  const showOverlay = stream.overlay && overlayOutput !== null && onAir !== 'slides'

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000', overflow: 'hidden' }}>
      {s.switcher === 'app' ? (
        <>
          {s.cameras.map((c) => {
            const key = `cam:${c.id}`
            return (
              <Feed
                key={key}
                stream={feeds.get(key) ?? null}
                style={mixStyle(key)}
                onVideo={(v) => (v ? videos.current.set(key, v) : videos.current.delete(key))}
              />
            )
          })}
          <div style={{ position: 'absolute', inset: 0, ...mixStyle('slides') }}>
            <Picture {...viewProps} output={slidesOutput} />
          </div>
        </>
      ) : (
        <Feed stream={feeds.get('program') ?? (programIsMultiview(s) ? (feeds.get('multiview') ?? null) : null)} style={{ zIndex: 2 }} />
      )}
      {/* The multiview is watched, never painted. */}
      {s.switcher === 'atem' && (
        <Feed stream={feeds.get('multiview') ?? null} style={{ visibility: 'hidden', zIndex: -1 }} onVideo={(v) => (multiview.current = v)} />
      )}
      {run && <FrameKeeper fps={run.fps} />}
      {showOverlay && (
        <div style={{ position: 'absolute', inset: 0, zIndex: 3 }}>
          <Picture {...viewProps} output={overlayOutput} />
        </div>
      )}
    </div>
  )
}

reportErrors('stream')
createRoot(document.getElementById('root')!).render(<Engine />)
