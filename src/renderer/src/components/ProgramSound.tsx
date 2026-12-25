/**
 * What the program plays on this computer rather than on the screens.
 *
 * - The audio layer: the track from the Audio tab, kept where the program
 *   says it is (when it started, where it paused), so a seek or a pause from
 *   the assistant, the phone or the tab lands the same. When it runs out, or
 *   will not play, the next one in its queue plays. Paused or played from
 *   outside the app (a media key, the system's media controls), the program
 *   is told, so the tab and every remote say the same.
 * - The sound of a video input that has one (Settings → Inputs), while that
 *   input is on the video input layer.
 * - A clip's sound (a video on the media layer, a slide, a prop) while no
 *   audience screen is open to play it, so a video can be tried with the
 *   screens off.
 *
 * Here, in the operator's window, and only here: drawn on every screen it
 * would come out of the speakers once per screen, a beat apart. Mounted above
 * the pages, so it plays on whichever one is showing.
 */
import { tr, trn } from '@shared/i18n'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { AudioTransport } from '@shared/types'
import { useStore } from '@/store'
import { useAssetResolver } from '@/lib/assets'
import { closeStream, deviceFailure, listDevices, openSound } from '@/stream/devices'
import { useToast } from '@/components/ui'
import { VideoInputs } from './slide/LiveInput'
import { HeardOnly } from './slide/MediaFrame'
import { ProgramView } from './slide/ProgramView'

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

/** A track by its name, without the .mp3 its format already says, as the Audio tab shows it. */
const title = (name: string): string => name.replace(/\.(mp3|m4a|aac|wav|ogg|oga|flac)$/i, '') || name

/** How soon a sound input that would not open, or stopped, is tried again. */
const SOUND_RETRY_MS = 3000

const transport = (command: AudioTransport): void => void window.autosermon['program:audioTransport'](command).catch(() => undefined)

const AudioLayer: React.FC = () => {
  const audio = useStore((st) => st.program.audio)
  const resolve = useAssetResolver()
  const { push } = useToast()
  const el = useRef<HTMLAudioElement>(null)
  const src = audio ? resolve(audio.assetId) : undefined
  /*
   * The pauses and plays asked of the player here and not yet heard back, so
   * the ones that come from outside the app are told from them.
   */
  const own = useRef({ pause: 0, play: 0 })
  // The tracks that would not play since one last did: once the whole queue has failed, it stops rather than going round.
  const failed = useRef(new Set<string>())

  const sync = useCallback((): void => {
    const player = el.current
    if (!player || !audio || !src) return
    player.volume = audio.volume
    const at = wantedAt(audio)
    // Moved only when it is somewhere else: a nudge every change would stutter.
    if (Number.isFinite(player.duration) && Math.abs(player.currentTime - at) > 0.75) player.currentTime = Math.min(at, player.duration)
    if (audio.pausedAt !== undefined) {
      if (!player.paused) {
        own.current.pause++
        player.pause()
      }
    } else if (player.paused) {
      own.current.play++
      void player.play().catch(() => undefined)
    }
  }, [audio, src])

  useEffect(() => {
    const player = el.current
    if (!player) return
    if (!src) {
      player.pause()
      player.removeAttribute('src')
      player.load()
      // Loading drops the events still to come.
      own.current = { pause: 0, play: 0 }
      failed.current.clear()
      setTrackLength(0)
      return
    }
    if (player.getAttribute('src') !== src) {
      setTrackLength(0)
      player.setAttribute('src', src)
      own.current = { pause: 0, play: 0 }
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
      onPlaying={() => failed.current.clear()}
      onPause={(e) => {
        if (own.current.pause > 0) {
          own.current.pause--
          return
        }
        // Paused from outside (a media key, the system's media controls): the program pauses with it. A track that ran out pauses too.
        if (audio && audio.pausedAt === undefined && !e.currentTarget.ended) transport({ action: 'pause' })
      }}
      onPlay={() => {
        if (own.current.play > 0) {
          own.current.play--
          return
        }
        if (audio && audio.pausedAt !== undefined) transport({ action: 'play' })
      }}
      onEnded={() => transport({ action: 'ended' })}
      onError={(e) => {
        /*
         * A file the player cannot read: the queue moves on as if it had run
         * out. Said for the first that fails since one last played, not for
         * every one of a queue that will not play, a second apart.
         */
        if (!audio || !src || e.currentTarget.getAttribute('src') !== src) return
        // Read when it is needed: the media list changes with every import, and the player has no other use for it.
        const media = useStore.getState().media
        const asset = media.find((a) => a.id === audio.assetId)
        if (failed.current.size === 0)
          push(
            'error',
            asset
              ? tr('Could not play “{name}”. Convert it to MP3.', { name: title(asset.name) })
              : tr('Could not play “that track”. Convert it to MP3.')
          )
        failed.current.add(audio.assetId)
        // A track deleted since the queue was made is passed over, like one that would not play.
        const left = audio.queue.filter((id) => !failed.current.has(id) && media.some((a) => a.id === id))
        if (left.length > 0) return transport({ action: 'ended' })
        if (failed.current.size > 1) push('error', trn(failed.current.size, 'Could not play {n} track. Convert it to MP3.', 'Could not play {n} tracks. Convert them to MP3.'))
        void window.autosermon['program:clearAudio']().catch(() => undefined)
      }}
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
  const index = sound?.deviceIndex ?? 0
  // Counted up to open it again, as LiveInput does the picture: a capture card that drops out and comes back brings its sound too.
  const [attempt, setAttempt] = useState(0)
  // The sound input first opened for it: a stand-in gives it back when it is listed again (LiveInput's rule).
  const home = useRef<{ key: string; id: string } | null>(null)
  useEffect(() => {
    if (!device) return
    const key = `${device}#${index}`
    const mine = home.current?.key === key ? home.current.id : undefined
    let stream: MediaStream | null = null
    let gone = false
    let open = false
    let timer: number | undefined
    const again = (): void => {
      if (!gone) setAttempt((n) => n + 1)
    }
    const later = (): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(again, SOUND_RETRY_MS)
    }
    const changed = (): void => {
      if (!open) return again()
      const now = stream?.getAudioTracks()[0]?.getSettings().deviceId
      if (!mine || now === mine) return
      void listDevices('audioinput')
        .then((list) => {
          if (!gone && list.some((d) => d.id === mine)) again()
        })
        .catch(() => undefined)
    }
    const ended = (): void => {
      open = false
      later()
    }
    navigator.mediaDevices.addEventListener('devicechange', changed)
    void openSound(device, index, mine)
      .then((opened) => {
        if (gone) return closeStream(opened)
        stream = opened
        open = true
        const id = opened.getAudioTracks()[0]?.getSettings().deviceId
        if (id && !mine) home.current = { key, id }
        opened.getAudioTracks().forEach((t) => t.addEventListener('ended', ended))
        if (el.current) {
          el.current.srcObject = opened
          void el.current.play().catch(() => undefined)
        }
      })
      .catch((err: unknown) => {
        // Unplugged waits for it to be plugged back in; anything else is tried again shortly.
        if (!gone && deviceFailure(err) !== 'missing') later()
      })
    return () => {
      gone = true
      window.clearTimeout(timer)
      navigator.mediaDevices.removeEventListener('devicechange', changed)
      stream?.getAudioTracks().forEach((t) => t.removeEventListener('ended', ended))
      if (el.current) el.current.srcObject = null
      closeStream(stream)
    }
  }, [device, index, attempt])
  return device ? <audio ref={el} data-video-input-sound={sound?.id} style={{ display: 'none' }} /> : null
}

interface GuardState {
  failed: boolean
  key: unknown
}

/** A copy of the program that cannot be played goes quiet rather than taking the window with it, and tries again with the next change. */
class SoundGuard extends React.Component<{ resetKey: unknown; children: React.ReactNode }, GuardState> {
  state: GuardState = { failed: false, key: this.props.resetKey }

  static getDerivedStateFromError(): Partial<GuardState> {
    return { failed: true }
  }

  static getDerivedStateFromProps(props: { resetKey: unknown }, state: GuardState): Partial<GuardState> | null {
    return Object.is(props.resetKey, state.key) ? null : { failed: false, key: props.resetKey }
  }

  componentDidCatch(err: unknown): void {
    console.warn('[sound] a clip could not be played here', err)
  }

  render(): React.ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

/**
 * A clip's sound while no audience screen is open (ProgramState.deskSound).
 * It was heard only from a screen, so with Audience off a video played in
 * silence and could not be tried before the screens were connected (13 Dec).
 * Here the program is played once more and drawn nowhere: each video is a
 * sound-only player (HeardOnly) on the screens' clock, and what quiets a clip
 * on a screen (muted, a blackout, the media controls' sound) quiets it here.
 * Once a screen opens, the sound is that screen's again.
 *
 * It is played inside a closed shadow root, so nothing that looks for the
 * desk's own pictures of the program (its previews, a test) finds this copy
 * as well.
 */
const ClipSound: React.FC = () => {
  const program = useStore((st) => st.program)
  const themes = useStore((st) => st.themes)
  const resolveAsset = useAssetResolver()
  const [root, setRoot] = useState<ShadowRoot | null>(null)
  const host = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    let own = heardRoots.get(el)
    if (!own) {
      own = el.attachShadow({ mode: 'closed' })
      heardRoots.set(el, own)
    }
    heardRoot = own
    setRoot(own)
  }, [])
  const on = program.deskSound === true
  return (
    <div ref={host} data-clip-sound={on ? 'on' : 'off'} aria-hidden style={{ display: 'none' }}>
      {root && on
        ? createPortal(
            <SoundGuard resetKey={`${program.contentAt ?? 0}|${program.mediaAt ?? 0}`}>
              <HeardOnly.Provider value>
                <ProgramView state={program} themes={themes} width={192} resolveAsset={resolveAsset} soundAs={null} />
              </HeardOnly.Provider>
            </SoundGuard>,
            root
          )
        : null}
    </div>
  )
}

/** Each host's closed shadow root, which only it was given (attachShadow answers once per element). */
const heardRoots = new WeakMap<Element, ShadowRoot>()
let heardRoot: ShadowRoot | null = null
/* The players ClipSound has up, for the tests: a closed root is out of reach of the page's own queries. */
;(window as unknown as { __HEARD__?: () => HTMLAudioElement[] }).__HEARD__ = () =>
  Array.from(heardRoot?.querySelectorAll('audio') ?? [])

/** The video inputs by name for the window's thumbnails, which show a placeholder rather than opening them. */
export const ProgramSound: React.FC<React.PropsWithChildren> = ({ children }) => {
  const video = useStore((st) => st.settings?.inputs?.video)
  const value = useMemo(() => ({ inputs: video ?? [], live: false }), [video])
  return (
    <VideoInputs.Provider value={value}>
      <AudioLayer />
      <VideoInputSound />
      <ClipSound />
      {children}
    </VideoInputs.Provider>
  )
}
