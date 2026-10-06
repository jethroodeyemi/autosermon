/**
 * The media controls: the video on the media layer, played, paused, sought,
 * looped and given its sound, between the program and the Props, Messages,
 * Stage and Timer tabs, as ProPresenter keeps its transport above its tabs.
 *
 * Asked for from the desk: a background or a clip sent from the media dock
 * could only be put up and taken down. Every screen follows these controls
 * at once (program:mediaTransport); where the video is comes from when it
 * went up and where it was paused, so this reads it without asking a screen.
 */
import React, { useEffect, useMemo, useState } from 'react'
import type { MediaTransport as Command } from '@shared/types'
import { useStore } from '@/store'
import { useAssetResolver } from '@/lib/assets'
import { cx } from '@/components/ui'
import r from './rail.module.css'

/** 1:05, or 1:02:05 past the hour. */
export const clockOf = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

const send = (command: Command): void => {
  void window.autosermon['program:mediaTransport'](command)
}

const glyph = (children: React.ReactNode): React.JSX.Element => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
)
const RestartIcon = (): React.JSX.Element => glyph(<><path d="M6 5v14" /><path d="M18 6l-9 6 9 6z" /></>)
const BackIcon = (): React.JSX.Element => glyph(<><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></>)
const ForwardIcon = (): React.JSX.Element => glyph(<><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" /></>)
const PlayIcon = (): React.JSX.Element => glyph(<path d="M7 5l12 7-12 7z" fill="currentColor" />)
const PauseIcon = (): React.JSX.Element => glyph(<><path d="M8 5v14" /><path d="M16 5v14" /></>)
const LoopIcon = (): React.JSX.Element => glyph(<><path d="M17 2l4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" /></>)
const SoundIcon = ({ on }: { on: boolean }): React.JSX.Element =>
  glyph(
    on ? (
      <><path d="M11 5L6 9H2v6h4l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></>
    ) : (
      <><path d="M11 5L6 9H2v6h4l5 4z" /><path d="M22 9l-6 6M16 9l6 6" /></>
    )
  )
const ClearIcon = (): React.JSX.Element => glyph(<path d="M6 6l12 12M18 6L6 18" />)

/** A video's length from its file, when the library has not measured it yet. */
function useLength(url: string | undefined, known: number | undefined): number | undefined {
  const [measured, setMeasured] = useState<{ url: string; seconds: number } | null>(null)
  useEffect(() => {
    if (known || !url) return
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.muted = true
    const done = (): void => {
      if (Number.isFinite(v.duration) && v.duration > 0) setMeasured({ url, seconds: v.duration })
      v.removeAttribute('src')
      v.load()
    }
    v.addEventListener('loadedmetadata', done, { once: true })
    v.src = url
    return () => {
      v.removeEventListener('loadedmetadata', done)
      v.removeAttribute('src')
      v.load()
    }
  }, [url, known])
  return known ?? (measured && measured.url === url ? measured.seconds : undefined)
}

export const MediaTransport: React.FC = () => {
  const media = useStore((st) => st.program.media)
  const mediaAt = useStore((st) => st.program.mediaAt)
  const pausedAt = useStore((st) => st.program.mediaPausedAt)
  const library = useStore((st) => st.media)
  const clearMedia = useStore((st) => st.clearMedia)
  const resolveAsset = useAssetResolver()
  const video = media?.type === 'video' ? media : null
  const asset = useMemo(() => (video?.assetId ? library.find((a) => a.id === video.assetId) : undefined), [library, video?.assetId])
  const length = useLength(video?.assetId ? resolveAsset(video.assetId) : video?.value || undefined, asset?.duration)
  const loop = video?.loop !== false
  const soundOn = video ? video.muted === false : false
  const paused = typeof pausedAt === 'number'

  // Ticks while it plays, to move the bar and the times.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!video || paused) return
    const t = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(t)
  }, [video, paused])

  const elapsed = paused ? pausedAt : Math.max(0, ((now || Date.now()) - (mediaAt ?? now)) / 1000)
  const position = length ? (loop ? elapsed % length : Math.min(elapsed, length)) : elapsed
  const ended = !paused && !loop && length !== undefined && elapsed >= length
  // What the middle button does: Play when there is nothing playing.
  const playable = !video || paused || ended

  /** Where the bar is being dragged to; sent when it is let go. */
  const [drag, setDrag] = useState<number | null>(null)
  const commitDrag = (): void => {
    if (drag === null) return
    send({ action: 'seek', seconds: drag })
    setDrag(null)
  }

  const name = asset?.name.replace(/\.[^.]+$/, '') ?? (video ? 'Video' : '')
  const shown = drag ?? position

  return (
    <div className={r.transport} data-media-transport="" aria-label="Media controls">
      <div className={r.transportHead}>
        <span className={cx(r.transportName, !video && r.transportIdle)} title={asset?.name}>
          {video ? name : 'No video playing'}
        </span>
        {video && (
          <span className={r.transportTime} data-media-time="">
            {clockOf(shown)}
            {length ? ` / ${clockOf(length)}` : ''}
          </span>
        )}
      </div>
      <input
        type="range"
        className={r.transportBar}
        aria-label="Position"
        title="Position"
        min={0}
        max={length ? Math.max(0.1, length) : 1}
        step={0.1}
        value={length ? Math.min(shown, length) : 0}
        disabled={!video || !length}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={commitDrag}
        onKeyUp={commitDrag}
        onBlur={commitDrag}
      />
      <div className={r.transportButtons} role="toolbar" aria-label="Playback">
        <button type="button" className={r.transportBtn} title="Restart" aria-label="Restart" disabled={!video} onClick={() => send({ action: 'restart' })}>
          <RestartIcon />
        </button>
        <button type="button" className={r.transportBtn} title="Back 10 seconds" aria-label="Back 10 seconds" disabled={!video} onClick={() => send({ action: 'skip', seconds: -10 })}>
          <BackIcon />
        </button>
        <button
          type="button"
          className={cx(r.transportBtn, r.transportPlay)}
          title={playable ? 'Play' : 'Pause'}
          aria-label={playable ? 'Play' : 'Pause'}
          disabled={!video}
          onClick={() => send({ action: playable ? 'play' : 'pause' })}
        >
          {playable ? <PlayIcon /> : <PauseIcon />}
        </button>
        <button type="button" className={r.transportBtn} title="Forward 10 seconds" aria-label="Forward 10 seconds" disabled={!video} onClick={() => send({ action: 'skip', seconds: 10 })}>
          <ForwardIcon />
        </button>
        <span className="spacer" />
        <button
          type="button"
          className={cx(r.transportBtn, loop && video && r.transportOn)}
          title="Loop"
          aria-label="Loop"
          aria-pressed={Boolean(video) && loop}
          disabled={!video}
          onClick={() => send({ action: 'loop', on: !loop })}
        >
          <LoopIcon />
        </button>
        <button
          type="button"
          className={cx(r.transportBtn, soundOn && r.transportOn)}
          title={soundOn ? 'Sound on the audience screens' : 'Sound off'}
          aria-label="Sound"
          aria-pressed={soundOn}
          disabled={!video}
          onClick={() => send({ action: 'sound', on: !soundOn })}
        >
          <SoundIcon on={soundOn} />
        </button>
        <input
          type="range"
          className={r.transportVolume}
          aria-label="Volume"
          title="Volume"
          min={0}
          max={100}
          step={1}
          value={Math.round((video?.volume ?? 1) * 100)}
          disabled={!video || !soundOn}
          onChange={(e) => send({ action: 'volume', level: Number(e.target.value) / 100 })}
        />
        <button type="button" className={r.transportBtn} title="Clear media" aria-label="Clear media" disabled={!media} onClick={() => void clearMedia()}>
          <ClearIcon />
        </button>
      </div>
    </div>
  )
}
