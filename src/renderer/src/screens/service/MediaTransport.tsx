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
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { MediaTransport as Command, Slide } from '@shared/types'
import { useStore } from '@/store'
import { useAssetResolver } from '@/lib/assets'
import { cx } from '@/components/ui'
import { BackIcon, ClearIcon, ForwardIcon, LoopIcon, PauseIcon, PlayIcon, RestartIcon, SoundIcon } from './transportIcons'
import { SliderSender } from './sliderSend'
import r from './rail.module.css'

/** 1:05, or 1:02:05 past the hour. */
export const clockOf = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Whether the first video on a slide plays muted; null when it has none. Matches program.ts slideVideoOf. */
const slideVideoMuted = (slide: Slide): boolean | null => {
  const layer = slide.layers.find((l) => l.kind === 'video' && l.visible !== false)
  if (layer && layer.kind === 'video') return layer.muted !== false
  if (slide.background?.type === 'video') return slide.background.muted !== false
  return null
}

const send = (command: Command): void => {
  void window.autosermon['program:mediaTransport'](command)
}

/** How long a slider shows its own value after the last one sent, if the program never comes back with it. */
const SLIDER_SETTLE_MS = 1000

/**
 * A slider that acts while it is dragged: the volume here and in the Audio
 * tab, sent a few times a second rather than at every step (sliderSend.ts).
 * Meanwhile it shows where it is held, not where the program has got to, and
 * follows the program again once that has caught up.
 */
export function useSliderSend(
  value: number,
  send: (value: number) => void
): { shown: number; change: (value: number) => void; commit: () => void } {
  const [held, setHeld] = useState<number | null>(null)
  const sendRef = useRef(send)
  sendRef.current = send
  const settle = useRef<number | null>(null)
  const sender = useRef<SliderSender | null>(null)
  if (!sender.current) {
    sender.current = new SliderSender((next) => {
      sendRef.current(next)
      // Not come back from the program in a moment (refused, or nothing up): the program's value again.
      if (settle.current !== null) window.clearTimeout(settle.current)
      settle.current = window.setTimeout(() => {
        settle.current = null
        if (!sender.current?.waiting) setHeld(null)
      }, SLIDER_SETTLE_MS)
    })
  }

  const change = useCallback((next: number): void => {
    setHeld(next)
    sender.current?.change(next)
  }, [])
  const commit = useCallback((): void => sender.current?.flush(), [])

  // The program has what was sent last, and nothing waits: the slider is the program's again.
  useEffect(() => {
    const s = sender.current
    if (s && !s.waiting && value === s.sent) setHeld(null)
  }, [value])

  // Gone mid-drag (the clip taken down, the tab switched): what was set is sent, not lost.
  useEffect(
    () => () => {
      sender.current?.flush()
      if (settle.current !== null) window.clearTimeout(settle.current)
    },
    []
  )

  return { shown: held ?? value, change, commit }
}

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
  const clearMedia = useStore((st) => st.clearMedia)
  const resolveAsset = useAssetResolver()
  const video = media?.type === 'video' ? media : null
  const assetId = video?.assetId
  // The one file, not the library: a poster arriving for another tile, or a file filed on a shelf, redraws nothing here.
  const asset = useStore((st) => (assetId ? st.media.find((a) => a.id === assetId) : undefined))
  const length = useLength(video?.assetId ? resolveAsset(video.assetId) : video?.value || undefined, asset?.duration)
  const loop = video?.loop !== false
  /*
   * With no clip on the media layer, Sound and Volume are the slide's video's
   * (ProgramState.slideSound): a video placed on a slide was silent unless its
   * "Play sound" box had been ticked in the editor (user, Nov 2026).
   */
  const slideMuted = useStore((st) => (st.program.content?.type === 'slide' ? slideVideoMuted(st.program.content.slide) : null))
  const slideSound = useStore((st) => st.program.slideSound)
  const onSlide = !video && slideMuted !== null
  const soundOn = video ? video.muted === false : onSlide ? !(slideSound?.muted ?? slideMuted) : false
  const paused = typeof pausedAt === 'number'

  /*
   * Where it is, from the clock at this render. A time kept from the last
   * tick was the moment a pause began, so Play after a long pause showed
   * 0:00 for a tick before it jumped to where the video stood.
   */
  const now = Date.now()
  const elapsed = paused ? pausedAt : Math.max(0, (now - (mediaAt ?? now)) / 1000)
  const position = length ? (loop ? elapsed % length : Math.min(elapsed, length)) : elapsed
  const ended = !paused && !loop && length !== undefined && elapsed >= length
  // What the middle button does: Play when there is nothing playing.
  const playable = !video || paused || ended

  // Ticks while it plays, to move the bar and the times; a clip that has ended has nothing left to move.
  const [, tick] = useState(0)
  const playing = Boolean(video) && !paused && !ended
  useEffect(() => {
    if (!playing) return
    const t = window.setInterval(() => tick((n) => n + 1), 250)
    return () => window.clearInterval(t)
  }, [playing])

  /** Where the bar is being dragged to; sent when it is let go. */
  const [drag, setDrag] = useState<number | null>(null)
  const commitDrag = (): void => {
    if (drag === null) return
    send({ action: 'seek', seconds: drag })
    setDrag(null)
  }

  const name = asset?.name.replace(/\.[^.]+$/, '') ?? (video ? tr('Video') : '')
  const shown = drag ?? position
  const volume = useSliderSend(Math.round((video?.volume ?? (onSlide ? slideSound?.volume : undefined) ?? 1) * 100), (level) =>
    send({ action: 'volume', level: level / 100 })
  )

  return (
    <div className={r.transport} data-media-transport="" aria-label={tr('Media controls')}>
      <div className={r.transportHead}>
        <span className={cx(r.transportName, !video && r.transportIdle)} title={asset?.name}>
          {video ? name : onSlide ? tr('Video on the slide') : tr('No video playing')}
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
        aria-label={tr('Position')}
        title={tr('Position')}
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
      <div className={r.transportButtons} role="toolbar" aria-label={tr('Playback')}>
        <button type="button" className={r.transportBtn} title={tr('Restart')} aria-label={tr('Restart')} disabled={!video} onClick={() => send({ action: 'restart' })}>
          <RestartIcon />
        </button>
        <button type="button" className={r.transportBtn} title={tr('Back 10 seconds')} aria-label={tr('Back 10 seconds')} disabled={!video} onClick={() => send({ action: 'skip', seconds: -10 })}>
          <BackIcon />
        </button>
        <button
          type="button"
          className={cx(r.transportBtn, r.transportPlay)}
          title={playable ? tr('Play') : tr('Pause')}
          aria-label={playable ? tr('Play') : tr('Pause')}
          disabled={!video}
          /*
           * A clip that has run to its end plays again from the start. Play
           * leaves that to the program, which can only tell the clip has
           * ended when the library knows its length, and often it does not.
           */
          onClick={() => send({ action: ended ? 'restart' : playable ? 'play' : 'pause' })}
        >
          {playable ? <PlayIcon /> : <PauseIcon />}
        </button>
        <button type="button" className={r.transportBtn} title={tr('Forward 10 seconds')} aria-label={tr('Forward 10 seconds')} disabled={!video} onClick={() => send({ action: 'skip', seconds: 10 })}>
          <ForwardIcon />
        </button>
        <span className="spacer" />
        <button
          type="button"
          className={cx(r.transportBtn, loop && video && r.transportOn)}
          title={tr('Loop')}
          aria-label={tr('Loop')}
          aria-pressed={Boolean(video) && loop}
          disabled={!video}
          onClick={() => send({ action: 'loop', on: !loop })}
        >
          <LoopIcon />
        </button>
        <button
          type="button"
          className={cx(r.transportBtn, soundOn && r.transportOn)}
          title={soundOn ? tr('Sound on the audience screens') : tr('Sound off')}
          aria-label={tr('Sound')}
          aria-pressed={soundOn}
          disabled={!video && !onSlide}
          onClick={() => send({ action: 'sound', on: !soundOn })}
        >
          <SoundIcon on={soundOn} />
        </button>
        <input
          type="range"
          className={r.transportVolume}
          aria-label={tr('Volume')}
          title={tr('Volume')}
          min={0}
          max={100}
          step={1}
          value={volume.shown}
          disabled={(!video && !onSlide) || !soundOn}
          onChange={(e) => volume.change(Number(e.target.value))}
          onPointerUp={volume.commit}
          onKeyUp={volume.commit}
          onBlur={volume.commit}
        />
        <button type="button" className={r.transportBtn} title={tr('Clear media')} aria-label={tr('Clear media')} disabled={!media} onClick={() => void clearMedia()}>
          <ClearIcon />
        </button>
      </div>
    </div>
  )
}
