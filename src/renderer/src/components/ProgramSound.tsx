/**
 * What the program plays on this computer rather than on the screens.
 *
 * - The audio layer: the track from the Audio tab, kept where the program
 *   says it is (when it started, where it paused), so a seek or a pause from
 *   the assistant, the phone or the tab lands the same. When it runs out the
 *   next one in its queue plays.
 * - The sound of a video input that has one (Settings → Inputs), while that
 *   input is on the video input layer.
 *
 * Here, in the operator's window, and only here: drawn on every screen it
 * would come out of the speakers once per screen, a beat apart. Mounted above
 * the pages, so it plays on whichever one is showing.
 */
import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useStore } from '@/store'
import { useAssetResolver } from '@/lib/assets'
import { closeStream, openSound } from '@/stream/devices'
import { VideoInputs } from './slide/LiveInput'

/** Where the track should be, in seconds, from the program's clock. */
export const wantedAt = (audio: { startedAt: number; pausedAt?: number }): number =>
  audio.pausedAt ?? Math.max(0, (Date.now() - audio.startedAt) / 1000)

/*
 * How long the track that is up runs, once the player has read it: the Audio
 * tab's time and seek bar. Only the player knows; the library does not read
 * an audio file's length.
 */
let trackLength = 0
const lengthHeard = new Set<() => void>()
const setTrackLength = (seconds: number): void => {
  const next = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  if (next === trackLength) return
  trackLength = next
  lengthHeard.forEach((f) => f())
}
const onLength = (f: () => void): (() => void) => {
  lengthHeard.add(f)
  return () => lengthHeard.delete(f)
}
/** Seconds; 0 until the player has read it. */
export const useTrackLength = (): number => useSyncExternalStore(onLength, () => trackLength)

const AudioLayer: React.FC = () => {
  const audio = useStore((st) => st.program.audio)
  const resolve = useAssetResolver()
  const el = useRef<HTMLAudioElement>(null)
  const src = audio ? resolve(audio.assetId) : undefined

  const sync = useCallback((): void => {
    const player = el.current
    if (!player || !audio || !src) return
    player.volume = audio.volume
    const at = wantedAt(audio)
    // Moved only when it is somewhere else: a nudge every change would stutter.
    if (Number.isFinite(player.duration) && Math.abs(player.currentTime - at) > 0.75) player.currentTime = Math.min(at, player.duration)
    if (audio.pausedAt !== undefined) player.pause()
    else if (player.paused) void player.play().catch(() => undefined)
  }, [audio, src])

  useEffect(() => {
    const player = el.current
    if (!player) return
    if (!src) {
      player.pause()
      player.removeAttribute('src')
      player.load()
      setTrackLength(0)
      return
    }
    if (player.getAttribute('src') !== src) {
      setTrackLength(0)
      player.setAttribute('src', src)
    }
    sync()
  }, [src, sync])

  return (
    <audio
      ref={el}
      data-audio-layer={audio?.assetId ?? ''}
      preload="auto"
      onLoadedMetadata={(e) => {
        setTrackLength(e.currentTarget.duration)
        sync()
      }}
      onDurationChange={(e) => setTrackLength(e.currentTarget.duration)}
      onEnded={() => void window.autosermon['program:audioTransport']({ action: 'ended' })}
      style={{ display: 'none' }}
    />
  )
}

/** A video input's own sound, while it is up. */
const VideoInputSound: React.FC = () => {
  const up = useStore((st) => st.program.videoInput)
  const inputs = useStore((st) => st.settings?.inputs)
  const el = useRef<HTMLAudioElement>(null)
  const input = up ? inputs?.video.find((v) => v.id === up.inputId) : undefined
  const sound = input?.audioInputId ? inputs?.audio.find((a) => a.id === input.audioInputId) : undefined
  const device = sound?.device ?? ''
  useEffect(() => {
    if (!device) return
    let stream: MediaStream | null = null
    let gone = false
    void openSound(device)
      .then((opened) => {
        if (gone) return closeStream(opened)
        stream = opened
        if (el.current) {
          el.current.srcObject = opened
          void el.current.play().catch(() => undefined)
        }
      })
      .catch(() => undefined)
    return () => {
      gone = true
      if (el.current) el.current.srcObject = null
      closeStream(stream)
    }
  }, [device])
  return device ? <audio ref={el} data-video-input-sound={sound?.id} style={{ display: 'none' }} /> : null
}

/** The video inputs by name for the window's thumbnails, which show a placeholder rather than opening them. */
export const ProgramSound: React.FC<React.PropsWithChildren> = ({ children }) => {
  const video = useStore((st) => st.settings?.inputs?.video)
  const value = useMemo(() => ({ inputs: video ?? [], live: false }), [video])
  return (
    <VideoInputs.Provider value={value}>
      <AudioLayer />
      <VideoInputSound />
      {children}
    </VideoInputs.Provider>
  )
}
