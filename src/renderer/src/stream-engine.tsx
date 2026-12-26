/**
 * The Live page's window: never shown, with a picture on it the size of the stream.
 *
 * With this computer as the switcher it draws the program (live/Composite)
 * and mixes its sound (live/Sound). With an ATEM sending its program back
 * over USB, it draws that instead, with the sound it comes in with. It
 * records itself for the stream, for the recording, or for both at once
 * (live/capture), and watches the cameras for automatic switching
 * (stream/watcher): the cameras themselves, or the windows of the ATEM's
 * multiview.
 */
import './i18n'
import './unmarked'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ProgramState, Settings, StreamSettings, StreamState, Theme, TimerState } from '@shared/types'
import type { LibraryLooks } from '@shared/ipc'
import { RESOLUTIONS } from '@shared/stream'
import { multiviewTiles } from '@shared/atem-multiview'
import type { AudioChannel, CameraControl } from '@shared/switcher'
import { keepSame, looksChanged } from './components/slide/outputLooks'
import { useAssetResolver } from './lib/assets'
import { preloadSlideFonts } from './lib/fonts'
import { speak } from './lib/language'
import { reportErrors } from './lib/reportErrors'
import { Capture, type StreamRun, type TakeRun } from './live/capture'
import { Composite, LivePicturesContext, type LivePictures } from './live/Composite'
import { canRecordH264, provenFormat } from './live/formats'
import { METER_MS, Mixer } from './live/mixer'
import { applyOwn, readOwn } from './live/ownControls'
import { LiveSound } from './live/Sound'
import { deviceName } from './stream/devices'
import { cameraFeeds, type WantedFeed } from './stream/feeds'
import { useFeeds } from './stream/useFeeds'
import { Watcher, type WatchedSource } from './stream/watcher'
import './theme/global.css'

/** What the main process asks of this window (services/stream), always as a user's gesture: a page captures itself only on one. */
interface LiveWindow {
  stream: (run: StreamRun) => Promise<void>
  prepare: (run: TakeRun) => Promise<{ video: string; audio: string | null }>
  start: (take: number) => void
  pause: (take: number, on: boolean) => void
  stop: (take: number) => Promise<void>
}
declare global {
  interface Window {
    __live?: LiveWindow
  }
}

// Every face, as on the screens: the stream's picture is one of them.
preloadSlideFonts({ every: true })

const WATCH_MS = 500
const ONLINE_MS = 4000
/** How long a recording waits for cameras still opening. */
const CAMERAS_MS = 3000
/** How often what the cameras set by themselves (a shutter, a white balance) is read again. */
const OWN_MS = 5000

type DeviceState = 'ok' | 'missing' | 'failed'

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

/** How many real pixels one of the page's takes, which changes with the screen the window counts as on. */
const usePixels = (): number => {
  const [ratio, setRatio] = useState(window.devicePixelRatio)
  useEffect(() => {
    const at = window.matchMedia(`(resolution: ${ratio}dppx)`)
    const changed = (): void => setRatio(window.devicePixelRatio)
    at.addEventListener('change', changed)
    changed()
    return () => at.removeEventListener('change', changed)
  }, [ratio])
  return ratio
}

/** An ATEM's picture as its capture device has it. */
const AtemFeed: React.FC<{ stream: MediaStream | null; hidden?: boolean; onVideo?: (v: HTMLVideoElement | null) => void }> = ({ stream, hidden, onVideo }) => {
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
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', ...(hidden ? { visibility: 'hidden', zIndex: -1 } : {}) }}
    />
  )
}

const Engine: React.FC = () => {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [stream, setStream] = useState<StreamState | null>(null)
  const [program, setProgram] = useState<ProgramState | null>(null)
  const [timer, setTimer] = useState<TimerState | null>(null)
  const [themes, setThemes] = useState<Theme[]>([])
  const pixels = usePixels()
  const picture = useRef<HTMLDivElement | null>(null)
  const [own, setOwn] = useState<Record<string, CameraControl[]>>({})
  const [error, setError] = useState<string | null>(null)
  // Counted up as what is being recorded changes.
  const [, recorded] = useState(0)
  const resolveAsset = useAssetResolver()
  const mixer = useMemo(() => new Mixer(), [])
  const capture = useMemo(
    () => new Capture({ element: () => picture.current, sound: () => mixer.sound, failed: setError, changed: () => recorded((n) => n + 1) }),
    [mixer]
  )
  const watcher = useRef<Watcher | null>(null)
  const videos = useRef(new Map<string, HTMLVideoElement>())
  const multiview = useRef<HTMLVideoElement | null>(null)

  /* What it draws with: settings, the switcher, the program, as every screen gets them. */
  useEffect(() => {
    // Unchanged themes keep their identity, so the slides beneath are not fitted again after every edit.
    const adopt = (looks: LibraryLooks): void => {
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
    const off = window.autosermon.on((e) => {
      if (e.type === 'settings:changed') setSettings(e.settings)
      else if (e.type === 'stream:state') setStream(e.state)
      else if (e.type === 'program:state') setProgram(e.state)
      else if (e.type === 'timer:state') setTimer(e.state)
      else if (e.type === 'language:changed') speak(e)
      else if (e.type === 'library:changed') {
        // It draws no item names, so a song saved sends it for nothing.
        if (!looksChanged(e.collections, false)) return
        void window.autosermon['library:looks']({ names: false }).then(adopt)
      }
    })
    // Tested before anything is recorded, so the first press on Record waits for nothing.
    void provenFormat('video')
    void provenFormat('audio')
    return off
  }, [])
  useEffect(
    () => () => {
      capture.close()
      mixer.close()
    },
    [capture, mixer]
  )

  const s = settings?.stream
  const run = stream?.run ?? null
  const isAtem = s?.switcher === 'atem'
  /*
   * How the cameras are opened. While a stream is on air it is as it began:
   * changing the settings then waits for the next one, rather than taking
   * every camera off air to open it again.
   */
  const fps = run?.fps ?? s?.fps ?? 30
  const video = settings?.inputs.video
  const wanted = useMemo((): WantedFeed[] => {
    if (!s || !video) return []
    if (s.switcher === 'app') return cameraFeeds(video, fps)
    const size = { ...RESOLUTIONS['1080p'], fps }
    const mv = { key: 'multiview', label: s.atem.multiviewDevice, index: s.atem.multiviewDeviceIndex ?? 0, size }
    const pgm = { key: 'program', label: s.atem.programDevice, index: s.atem.programDeviceIndex ?? 0, size }
    return [...(mv.label ? [mv] : []), ...(pgm.label && !programIsMultiview(s) ? [pgm] : [])]
  }, [s, video, fps])
  /* Each camera opened once and kept while it is wanted; one that drops out comes back by itself. */
  const feeds = useFeeds(settings ? wanted : null)
  // What is asked after an await must be how things are then, not when it began.
  const feedsNow = useRef(feeds)
  feedsNow.current = feeds

  /* Each camera's own controls, set as its input says and read back. */
  const ownKey = JSON.stringify((isAtem ? [] : (video ?? [])).map((v) => [v.id, v.camera ?? null]))
  const cameras = useRef(video)
  cameras.current = video
  useEffect(() => {
    if (isAtem) return setOwn({})
    let gone = false
    const open = (cameras.current ?? []).flatMap((v) => {
      const track = feeds.get(`cam:${v.id}`)?.stream?.getVideoTracks()[0]
      return track ? [{ key: `cam:${v.id}`, track, set: v.camera }] : []
    })
    const read = async (): Promise<void> => {
      const out: Record<string, CameraControl[]> = {}
      for (const { key, track } of open) {
        const controls = await readOwn(track).catch(() => [])
        if (controls.length) out[key] = controls
      }
      if (!gone) setOwn((was) => (JSON.stringify(was) === JSON.stringify(out) ? was : out))
    }
    void Promise.all(open.map(({ track, set }) => applyOwn(track, set).catch(() => undefined))).then(read)
    const t = setInterval(() => void read(), OWN_MS)
    return () => {
      gone = true
      clearInterval(t)
    }
  }, [feeds, ownKey, isAtem])

  /* Says how it is, whenever that changes. */
  const devices = useMemo(() => {
    const out: Record<string, DeviceState> = {}
    for (const f of feeds.values()) if (f.status !== 'opening') out[deviceName(f.label, f.index)] = f.status
    return out
  }, [feeds])
  const status = JSON.stringify({
    ready: settings !== null && stream !== null && program !== null,
    devices,
    error: error ?? watcher.current?.error ?? null,
    h264: canRecordH264(),
    recording: capture.generation,
    cameras: own
  })
  useEffect(() => {
    void window.autosermon['stream:engineStatus'](JSON.parse(status))
  }, [status])
  const [, redraw] = useState(0)

  /* What the main process asks for. */
  useEffect(() => {
    /** A camera still opening is waited for: a recording that begins black looks broken. */
    const camerasOpen = async (): Promise<void> => {
      const until = Date.now() + CAMERAS_MS
      while (Date.now() < until && [...feedsNow.current.values()].some((f) => f.status === 'opening')) await new Promise((r) => setTimeout(r, 50))
    }
    window.__live = {
      stream: async (next) => {
        setError(null)
        await capture.begin(next)
      },
      prepare: async (next) => {
        setError(null)
        const [kinds] = await Promise.all([capture.prepare(next), camerasOpen()])
        return kinds
      },
      start: (take) => capture.start(take),
      pause: (take, on) => capture.pause(take, on),
      stop: (take) => capture.stop(take)
    }
  }, [capture])
  useEffect(() => {
    if (!run) void capture.endStream()
  }, [run, capture])

  /* The meters, while the page that shows them is open. */
  const metered = settings !== null && !isAtem
  useEffect(() => {
    if (!metered) return
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async (): Promise<void> => {
      const seen = await window.autosermon['stream:engineLevels'](mixer.levels()).catch(() => false)
      if (!gone) timer = setTimeout(() => void look(), seen ? METER_MS : 1000)
    }
    void look()
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [metered, mixer])

  /* Watching the sources for automatic switching. */
  const auto = s?.auto
  const watching = !!auto && auto.mode !== 'off'
  const view = stream?.switcher
  const sourcesToWatch = useCallback((): WatchedSource[] => {
    if (!view) return []
    const inputs = view.sources.filter((x) => x.kind === 'input')
    if (view.kind === 'app') {
      return inputs.flatMap((x) => {
        const v = videos.current.get(x.key)
        return v ? [{ key: x.key, label: x.long, video: v }] : []
      })
    }
    const mv = view.multiview
    const picture = multiview.current
    if (!mv || !picture) return []
    const out: WatchedSource[] = []
    for (const t of multiviewTiles(mv.windowCount, mv.layout, mv.swapped)) {
      const key = mv.windows.find((w) => w.index === t.window)?.source
      // Cameras only: the switcher's own sources have nobody in them.
      const input = inputs.find((x) => x.key === key)
      if (!input || out.some((o) => o.key === input.key)) continue
      out.push({ key: input.key, label: input.long || input.short, video: picture, crop: { x: t.x, y: t.y, w: t.w, h: t.h } })
    }
    return out
  }, [view])
  const lookRef = useRef(sourcesToWatch)
  lookRef.current = sourcesToWatch

  useEffect(() => {
    if (!watching || !auto) return
    const w = (watcher.current ??= new Watcher())
    if (auto.vision === 'offline') {
      let told = w.error
      // A detector that will not load, or loads and then fails on every frame, says so.
      const say = (): void => {
        if (w.error === told) return
        told = w.error
        redraw((n) => n + 1)
      }
      void w.load().then(say)
      const t = setInterval(() => {
        const sources = lookRef.current()
        w.forget(sources.map((x) => x.key))
        const seen = w.look(sources)
        if (Object.keys(seen).length) void window.autosermon['stream:engineSignals'](seen)
        say()
      }, WATCH_MS)
      return () => clearInterval(t)
    }
    const t = setInterval(() => {
      const still = w.still(lookRef.current())
      if (still) void window.autosermon['stream:engineFrame'](still)
    }, ONLINE_MS)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, auto?.vision])
  useEffect(() => () => watcher.current?.close(), [])

  const seconds = timer?.remaining ?? 0
  const active = timer?.running ?? false
  const label = timer?.label ?? undefined
  const pictures = useMemo(
    (): LivePictures => ({
      feeds,
      inputs: video ?? [],
      program,
      themes,
      timer: { seconds, active, label },
      resolveAsset,
      onVideo: (key, v) => (v ? videos.current.set(key, v) : videos.current.delete(key))
    }),
    [feeds, video, program, themes, seconds, active, label, resolveAsset]
  )

  /* The mixer's channels, or the one the ATEM's program comes in with. */
  const audio = settings?.inputs.audio
  const atemAudio = s?.atem.programAudio ?? null
  const channels = useMemo((): readonly AudioChannel[] => {
    if (!view) return []
    if (view.kind === 'app') return view.audio?.channels ?? []
    return atemAudio ? [{ id: atemAudio, name: '', source: null, mix: 'on', gainDb: 0, delayMs: 0 }] : []
  }, [view, atemAudio])
  const phones = isAtem ? null : (s?.panel.audio.headphones ?? null)
  useEffect(() => mixer.headphones(phones?.on === true, phones?.gainDb ?? 0, phones?.device ?? ''), [mixer, phones?.on, phones?.gainDb, phones?.device])

  if (!settings || !s || !view || !program) return null
  // While something is made of it, the size it began with.
  const size = capture.size ?? RESOLUTIONS[s.resolution]
  const box = { width: size.width / pixels, height: size.height / pixels }
  return (
    <LivePicturesContext.Provider value={pictures}>
      <div ref={picture} style={{ position: 'fixed', left: 0, top: 0, ...box, background: '#000', overflow: 'hidden', isolation: 'isolate' }}>
        {view.kind === 'app' ? (
          <Composite view={view} of="program" keep="all" width={box.width} height={box.height} />
        ) : (
          <>
            <AtemFeed stream={feeds.get('program')?.stream ?? (programIsMultiview(s) ? (feeds.get('multiview')?.stream ?? null) : null)} />
            {/* The multiview is watched, never painted. */}
            <AtemFeed stream={feeds.get('multiview')?.stream ?? null} hidden onVideo={(v) => (multiview.current = v)} />
          </>
        )}
        {capture.busy && <FrameKeeper fps={fps} />}
      </div>
      <LiveSound mixer={mixer} view={view} channels={channels} masterDb={isAtem ? 0 : (view.audio?.masterDb ?? 0)} inputs={audio ?? []} pictures={pictures} />
    </LivePicturesContext.Provider>
  )
}

reportErrors('stream')
createRoot(document.getElementById('root')!).render(<Engine />)
