/**
 * This computer's switcher, drawn: the stream window's program, which is
 * what is recorded and streamed, and the Live page's Preview and Program.
 * All of them lay the same sources by the same numbers
 * (shared/switcher-picture.ts), so what the operator sees is what goes out.
 *
 * Each source keeps an element of its own while it is on a bus or held
 * ready, and a cut or a transition only restyles it: a camera is never
 * opened, nor a slide laid out, at the moment it goes to air.
 */
import { tr } from '@shared/i18n'
import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { Output, ProgramState, StreamSourceKey, Theme, VideoInput } from '@shared/types'
import { MAX_INPUTS, type BoxBorder, type BoxPlace, type KeySettings, type PlayerView, type SuperSettings, type SwitcherView } from '@shared/switcher'
import { boxRect, patternHole, pictureAt, pictureMoves, slidesScreen, type PictureCss, type PictureOf } from '@shared/switcher-picture'
import { chromaRow, lumaRow, matrixValues } from '@shared/keying'
import { pictureFilter } from '@shared/inputs'
import { sizeOf } from '@shared/sizes'
import { MediaFrame, SilentMedia } from '@/components/slide/MediaFrame'
import { ProgramView } from '@/components/slide/ProgramView'
import { useFramedPicture } from '@/framing/useFramedPicture'
import type { Feed } from '@/stream/feeds'
import { VideoKeyer, type KeyLevels } from './keyer'

/** What the sources are drawn from, the same in every window that draws them. */
export interface LivePictures {
  /** The cameras open here, by source. */
  feeds: ReadonlyMap<StreamSourceKey, Feed>
  inputs: readonly VideoInput[]
  program: ProgramState | null
  themes: Theme[]
  timer: { seconds: number; active: boolean; label: string | undefined }
  resolveAsset: (id: string) => string | undefined
  /** On the operator's page: a camera with no picture says why. What goes out is black. */
  tell?: boolean
  /** Each camera's own element, for whoever watches it. */
  onVideo?: (source: StreamSourceKey, video: HTMLVideoElement | null) => void
}
export const LivePicturesContext = createContext<LivePictures | null>(null)

const FILL: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' }
const CENTRED: React.CSSProperties = { ...FILL, display: 'grid', placeItems: 'center' }

/* -------------------------------------------------------------- sources */

const failureText = (feed: Feed | undefined): string => (!feed || feed.status === 'opening' ? tr('Opening…') : feed.status === 'failed' ? tr('Cannot open') : tr('Not connected'))

/** A camera, framed and corrected as its input says (Settings → Inputs, and the page's camera controls). */
const CameraPicture: React.FC<{ source: StreamSourceKey; watched: boolean }> = ({ source, watched }) => {
  const live = useContext(LivePicturesContext)
  const feed = live?.feeds.get(source)
  const stream = feed?.stream ?? null
  const input = live?.inputs.find((v) => `cam:${v.id}` === source) ?? null
  const ref = useRef<HTMLVideoElement>(null)
  useFramedPicture(ref, input, stream !== null, 'cover', undefined)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (v.srcObject !== stream) v.srcObject = stream
    if (stream) void v.play().catch(() => undefined)
  }, [stream])
  const onVideo = watched ? live?.onVideo : undefined
  useLayoutEffect(() => {
    if (!onVideo) return
    onVideo(source, ref.current)
    return () => onVideo(source, null)
  }, [onVideo, source])
  return (
    <>
      <video ref={ref} muted playsInline style={{ ...FILL, objectFit: 'cover', filter: pictureFilter(input?.picture) || undefined }} />
      {live?.tell && !stream && <div style={{ ...CENTRED, background: '#0c0c0e', color: '#8b8b93', fontSize: 12 }}>{failureText(feed)}</div>}
    </>
  )
}

/** A screen of the app, whole in the picture; keyed, on nothing. */
const ScreenPicture: React.FC<{ output: Output | null; width: number; height: number; clear: boolean }> = ({ output, width, height, clear }) => {
  const live = useContext(LivePicturesContext)
  // The same object while the screen is: made anew each time, it would be drawn again with every tick of the timer.
  const shown = useMemo(() => (output && clear ? { ...output, background: 'transparent' } : output), [output, clear])
  if (!live?.program) return null
  const size = sizeOf(output)
  const scale = Math.min(width / size.width, height / size.height)
  const [w, h] = [size.width * scale, size.height * scale]
  return (
    <div style={{ position: 'absolute', left: (width - w) / 2, top: (height - h) / 2 }}>
      <ProgramView
        state={live.program}
        width={w}
        output={shown}
        themes={live.themes}
        timerSeconds={live.timer.seconds}
        timerActive={live.timer.active}
        timerLabel={live.timer.label}
        resolveAsset={live.resolveAsset}
      />
    </div>
  )
}

/** What a media player holds. `at` places a clip on a clock other than the player's own: a sting's. `heard`: for its sound (Sound.tsx). */
export const PlayerPicture: React.FC<{ player: PlayerView | undefined; at?: { startedAt: number | null; pausedAt: number | null }; heard?: boolean }> = ({
  player,
  at,
  heard = false
}) => {
  const live = useContext(LivePicturesContext)
  const src = player?.media ? live?.resolveAsset(player.media.id) : undefined
  if (!player || !src) return null
  const clock = at ?? player
  return (
    <MediaFrame
      kind={player.clip ? 'video' : 'image'}
      src={src}
      fit="contain"
      autoPlay={at ? at.startedAt !== null : player.playing}
      loop={at ? false : player.loop}
      muted={!heard}
      startedAt={clock.startedAt ?? 0}
      pausedAt={clock.startedAt === null ? (clock.pausedAt ?? 0) : undefined}
      style={FILL}
    />
  )
}

const BAR = ['#bfbfbf', '#bfbf00', '#00bfbf', '#00bf00', '#bf00bf', '#bf0000', '#0000bf']

const Bars: React.FC = () => (
  <div style={{ ...FILL, display: 'flex' }}>
    {BAR.map((c) => (
      <div key={c} style={{ flex: 1, background: c }} />
    ))}
  </div>
)

/** A box of a key or the super source: its picture whole behind the crop, and its border around it. */
const Box: React.FC<React.PropsWithChildren<{ place: BoxPlace; border: BoxBorder; width: number; height: number }>> = ({ place, border, width, height, children }) => {
  const r = boxRect(place)
  const [w, h] = [r.width * width, r.height * height]
  return (
    <div
      style={{
        position: 'absolute',
        left: r.left * width,
        top: r.top * height,
        width: w,
        height: h,
        overflow: 'hidden',
        boxShadow: border.on && border.width > 0 ? `0 0 0 ${border.width * width}px ${border.color}` : undefined
      }}
    >
      {/* Drawn at the whole picture's size and scaled: words break where they break full size. */}
      <div style={{ position: 'absolute', left: r.inner.left * w, top: r.inner.top * h, width, height, transform: `scale(${place.size})`, transformOrigin: '0 0' }}>{children}</div>
    </div>
  )
}

const SuperPicture: React.FC<{ view: SwitcherView; settings: SuperSettings; width: number; height: number }> = ({ view, settings, width, height }) => (
  <>
    {settings.background && <Source view={view} source={settings.background} width={width} height={height} />}
    {settings.boxes.map(
      (b, i) =>
        b.on &&
        b.source && (
          <Box key={i} place={b} border={settings.border} width={width} height={height}>
            <Source view={view} source={b.source} width={width} height={height} />
          </Box>
        )
    )}
  </>
)

/**
 * One source, filling a picture `width` by `height`.
 *
 * `clear`: over another picture, so a screen is drawn on nothing rather than
 * its own background. `watched`: the camera's one element that is looked at
 * for automatic switching.
 */
export const Source: React.FC<{ view: SwitcherView; source: StreamSourceKey; width: number; height: number; clear?: boolean; watched?: boolean }> = ({
  view,
  source,
  width,
  height,
  clear = false,
  watched = false
}) => {
  const live = useContext(LivePicturesContext)
  if (source.startsWith('cam:')) return <CameraPicture source={source} watched={watched} />
  if (source === 'slides' || source.startsWith('screen:')) {
    const outputs = live?.program?.outputs ?? []
    const output = source === 'slides' ? slidesScreen(outputs, view) : (outputs.find((o) => `screen:${o.id}` === source) ?? null)
    return source === 'slides' || output ? <ScreenPicture output={output} width={width} height={height} clear={clear} /> : null
  }
  if (source.startsWith('media:')) return <PlayerPicture player={view.players.find((p) => p.source === source)} />
  if (source === 'super') return view.super ? <SuperPicture view={view} settings={view.super} width={width} height={height} /> : null
  if (source === 'bars') return <Bars />
  const color = view.colors.find((c) => c.source === source)?.color
  return color || source === 'black' ? <div style={{ ...FILL, background: color ?? '#000' }} /> : null
}

/* ----------------------------------------------------------------- keys */

/** Whether a source is a video as it plays, which the graphics card keys; anything else is drawn, and a filter keys it. */
const isVideo = (view: SwitcherView, source: StreamSourceKey | null): boolean =>
  !!source && (source.startsWith('cam:') || view.players.some((p) => p.source === source && p.clip && p.media !== null))

/** A picture keyed by an SVG filter: what a colour matrix can do, for whatever the page draws. */
const FilterKeyed: React.FC<React.PropsWithChildren<{ levels: KeyLevels }>> = ({ levels, children }) => {
  const id = `key${useId().replace(/[^\w-]/g, '')}`
  const row = 'luma' in levels ? lumaRow(levels.luma) : chromaRow(levels.chroma)
  return (
    <>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
        <filter id={id} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values={matrixValues(row)} />
        </filter>
      </svg>
      <div style={{ ...FILL, filter: `url(#${id})` }}>{children}</div>
    </>
  )
}

/**
 * A video keyed on the graphics card. The video itself plays underneath,
 * all but clear (one that is not painted at all is not played at its rate),
 * and the keyed picture is drawn over it, placed and corrected as it is.
 */
const VideoKeyed: React.FC<{ levels: KeyLevels; fill: React.ReactNode; hole?: React.ReactNode; width: number; height: number }> = ({ levels, fill, hole, width, height }) => {
  const under = useRef<HTMLDivElement>(null)
  const holeRef = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  // Counted up to begin again on a new canvas, after the card took the last one back; past that, the filter keys it.
  const [attempt, again] = useReducer((n: number) => n + 1, 0)
  const set = useRef(levels)
  set.current = levels
  useEffect(() => {
    const el = canvas.current
    if (!el || attempt > 2) return
    let keyer: VideoKeyer
    try {
      keyer = new VideoKeyer(el)
    } catch (err) {
      console.warn('[live] a key could not be drawn on the graphics card', err)
      for (let n = attempt; n <= 2; n++) again()
      return
    }
    let raf = 0
    let last = ''
    const look = (): void => {
      raf = requestAnimationFrame(look)
      if (keyer.lost) {
        cancelAnimationFrame(raf)
        again()
        return
      }
      const video = under.current?.querySelector('video')
      const cut = holeRef.current?.querySelector('video') ?? null
      if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || (cut && !cut.videoWidth)) return
      // As sharp as it is shown, and no sharper than it is.
      const scale = Math.min(1, (Math.max(width, height * (video.videoWidth / video.videoHeight)) * window.devicePixelRatio) / video.videoWidth)
      const [w, h] = [Math.max(2, Math.round(video.videoWidth * scale)), Math.max(2, Math.round(video.videoHeight * scale))]
      const now = `${video.currentTime}|${cut?.currentTime ?? ''}|${w}x${h}|${JSON.stringify(set.current)}`
      if (now !== last) {
        last = now
        try {
          keyer.draw(video, cut, set.current, w, h)
        } catch {
          // A frame the browser will not hand over: the last one stays.
        }
      }
      if (el.style.transform !== video.style.transform) el.style.transform = video.style.transform
      if (el.style.filter !== video.style.filter) el.style.filter = video.style.filter
      if (el.style.objectFit !== video.style.objectFit) el.style.objectFit = video.style.objectFit
    }
    raf = requestAnimationFrame(look)
    return () => {
      cancelAnimationFrame(raf)
      keyer.close()
    }
  }, [attempt, width, height])
  if (attempt > 2) return <FilterKeyed levels={levels}>{fill}</FilterKeyed>
  const unseen: React.CSSProperties = { ...FILL, opacity: 0.002, overflow: 'hidden' }
  return (
    <>
      <div ref={under} style={unseen}>
        {fill}
      </div>
      {hole && (
        <div ref={holeRef} style={unseen}>
          {hole}
        </div>
      )}
      <canvas key={attempt} ref={canvas} data-keyed="" style={FILL} />
    </>
  )
}

/** A key's picture as it lies over the program: cut by its brightness or its colour, through a pattern, or in a box. */
const KeyPicture: React.FC<{ view: SwitcherView; settings: Pick<KeySettings, 'fill' | 'key' | 'luma'> & Partial<KeySettings>; width: number; height: number }> = ({
  view,
  settings,
  width,
  height
}) => {
  const { fill, key, type = 'luma', luma, chroma, pattern, dve } = settings
  const box = { width, height }
  if (!fill) return null
  // Its own transparency: a screen drawn on nothing, a picture with a clear background.
  const clear = type === 'luma' && luma.preMultiplied
  const picture = <Source view={view} source={fill} clear={clear} {...box} />
  if (type === 'dve' && dve)
    return (
      <Box place={dve} border={dve.border} {...box}>
        {picture}
      </Box>
    )
  if (type === 'pattern' && pattern) return <div style={{ ...FILL, ...patternHole(pattern, width, height) }}>{picture}</div>
  if (clear) return picture
  const levels: KeyLevels = type === 'chroma' && chroma ? { chroma } : { luma }
  if (!isVideo(view, fill)) return <FilterKeyed levels={levels}>{picture}</FilterKeyed>
  const own = 'luma' in levels && key !== fill && isVideo(view, key)
  return <VideoKeyed levels={levels} fill={picture} hole={own && key ? <Source view={view} source={key} {...box} /> : undefined} {...box} />
}

/* -------------------------------------------------------------- picture */

/** Draws again on every frame while something moves. */
const useFrames = (moving: boolean): void => {
  const [, frame] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!moving) return
    let raf = requestAnimationFrame(function next() {
      frame()
      raf = requestAnimationFrame(next)
    })
    return () => cancelAnimationFrame(raf)
  }, [moving])
}

/** One picture in the stack; `null` is held ready, unseen. */
const Layer: React.FC<React.PropsWithChildren<{ css: PictureCss | null; z: number; moving?: boolean; name?: string }>> = ({ css, z, moving, name, children }) => (
  <div data-layer={name} style={{ ...FILL, overflow: 'hidden', zIndex: z, ...(css ?? { visibility: 'hidden' }), willChange: moving ? 'opacity, transform' : undefined }}>
    {children}
  </div>
)

/** The bus sources there are, whichever are on the buses. */
const busSources = (view: SwitcherView, keep: 'all' | 'cameras' | 'used'): StreamSourceKey[] =>
  keep === 'used'
    ? []
    : view.sources
        .filter((s) =>
          s.kind === 'input'
            ? true
            : keep === 'all' &&
              (s.kind === 'slides' ||
                (s.kind === 'media' && view.players.some((p) => p.source === s.key && p.media !== null)) ||
                (s.kind === 'super' && view.super?.boxes.some((b) => b.on && b.source !== null) === true))
        )
        .map((s) => s.key)

/**
 * A switcher's picture, filling its box.
 *
 * `keep`: what is held ready off air. The stream window holds every source a
 * press could take; the page holds the cameras.
 */
export const Composite: React.FC<{ view: SwitcherView; of: PictureOf; width: number; height: number; keep?: 'all' | 'cameras' | 'used' }> = ({
  view,
  of,
  width,
  height,
  keep = 'used'
}) => {
  const moving = pictureMoves(view, of)
  useFrames(moving)
  const box = { width, height }
  const p = pictureAt(view, of, Date.now(), width, height)
  const used = p.back.map((b) => b.source)
  // In one order whatever is on air: an element moved in the page starts its video again.
  const held = busSources(view, keep)
  const mounted = [...held, ...[...used].filter((s) => !held.includes(s)).sort()]
  const { transition: t } = view
  const sting = t.style === 'sting' && t.sting && (of !== 'preview' || t.preview) ? view.players[t.sting.player] : undefined
  const ready = (up: boolean): boolean => up || keep === 'all'
  return (
    <SilentMedia.Provider value>
      <div data-composite={of} style={{ ...FILL, overflow: 'hidden', background: '#000', isolation: 'isolate' }}>
        {mounted.map((source) => {
          const at = used.indexOf(source)
          return (
            <Layer key={source} name={source} css={at < 0 ? null : p.back[at].css} z={at < 0 ? 0 : at === 0 ? 1 : 3} moving={moving && at >= 0}>
              <Source view={view} source={source} watched={keep === 'all'} {...box} />
            </Layer>
          )
        })}
        {p.border && (
          <Layer css={p.border.css} z={2} name="border">
            <Source view={view} source={p.border.source} {...box} />
          </Layer>
        )}
        {view.keys.map((k, i) => {
          const at = p.keys[i]
          return k.fill && ready(at !== null) ? (
            <Layer key={`key${i}`} name={`key:${i + 1}`} css={at?.css ?? null} z={at?.moving ? 4 : 7} moving={at?.moving}>
              <KeyPicture view={view} settings={k} {...box} />
            </Layer>
          ) : null
        })}
        {p.dip && (
          <Layer css={{ opacity: p.dip.opacity }} z={5} name="dip">
            <Source view={view} source={p.dip.source} {...box} />
          </Layer>
        )}
        {/* Held on its first frame while the style is chosen, so it starts on the press. */}
        {sting?.media && (
          <Layer css={p.sting ? {} : null} z={6} name="sting">
            <PlayerPicture player={sting} at={p.sting ?? HELD} />
          </Layer>
        )}
        {view.dsks.map((k, i) =>
          k.fill && ready(p.dsks[i] > 0) ? (
            <Layer key={`dsk${i}`} name={`dsk:${i + 1}`} css={p.dsks[i] > 0 ? { opacity: p.dsks[i] } : null} z={8} moving={moving}>
              <KeyPicture view={view} settings={{ fill: k.fill, key: k.key, luma: k.luma }} {...box} />
            </Layer>
          ) : null
        )}
        {p.black > 0 && <Layer css={{ opacity: p.black }} z={9} name="black"><div style={{ ...FILL, background: '#000' }} /></Layer>}
      </div>
    </SilentMedia.Provider>
  )
}

const HELD = { startedAt: null, pausedAt: 0 }

/** The box an element has, as it changes: every picture here is drawn to a size in pixels. */
export function useBox<T extends HTMLElement>(): [React.RefObject<T>, { width: number; height: number }] {
  const ref = useRef<T>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (): void => {
      const [width, height] = [el.clientWidth, el.clientHeight]
      setBox((was) => (was.width === width && was.height === height ? was : { width, height }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, box]
}

/** The cameras the switcher takes, of the inputs there are. */
export const switcherInputs = (video: readonly VideoInput[] | undefined): readonly VideoInput[] => (video ?? []).slice(0, MAX_INPUTS)
