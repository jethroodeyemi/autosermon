/**
 * What the stream window's mixer hears (mixer.ts): the microphones and feeds
 * in Settings → Inputs, what the app plays, and the media players' clips.
 *
 * The app's own sound is its program once more, drawn nowhere: each clip an
 * <audio> element by the same rules and the same clock as the screens', and
 * the Audio tab's track beside it. A channel that is off opens nothing: a
 * headset asked for its microphone plays everything else as a phone would.
 */
import React, { useEffect, useMemo, useRef } from 'react'
import type { AudioInput, ProgramState } from '@shared/types'
import { APP_SOUND, channelShare, type AudioChannel, type SwitcherView } from '@shared/switcher'
import { onAirShares, transitionPosition } from '@shared/switcher-picture'
import { HeardBy, HeardOnly } from '@/components/slide/MediaFrame'
import { ProgramView } from '@/components/slide/ProgramView'
import { FeedKeeper, microphone, type WantedFeed } from '@/stream/feeds'
import { PlayerPicture, type LivePictures } from './Composite'
import type { Mixer } from './mixer'

/** How often the sound that follows a picture is brought up to date while one is changing. */
const FOLLOW_MS = 40

/** The track in the Audio tab, kept where the program has it. */
const Track: React.FC<{ track: NonNullable<ProgramState['audio']>; src: string; take: (player: HTMLMediaElement) => () => void }> = ({ track, src, take }) => {
  const ref = useRef<HTMLAudioElement>(null)
  useEffect(() => (ref.current ? take(ref.current) : undefined), [take])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const sync = (): void => {
      el.volume = track.volume
      const at = track.pausedAt ?? Math.max(0, (Date.now() - track.startedAt) / 1000)
      if (Number.isFinite(el.duration) && Math.abs(el.currentTime - at) > 0.5) el.currentTime = Math.min(at, el.duration)
      if (track.pausedAt !== undefined) el.pause()
      else if (el.paused && !el.ended) void el.play().catch(() => undefined)
    }
    if (el.readyState >= HTMLMediaElement.HAVE_METADATA) sync()
    el.addEventListener('loadedmetadata', sync)
    return () => el.removeEventListener('loadedmetadata', sync)
  }, [track, src])
  return <audio ref={ref} crossOrigin="anonymous" src={src} preload="auto" />
}

export const LiveSound: React.FC<{
  mixer: Mixer
  view: SwitcherView
  /** The mixer's channels: this computer's, or the one an ATEM's program comes in with. */
  channels: readonly AudioChannel[]
  masterDb: number
  inputs: readonly AudioInput[]
  pictures: LivePictures
}> = ({ mixer, view, channels, masterDb, inputs, pictures }) => {
  useEffect(() => {
    mixer.set(
      channels.map((c) => ({ id: c.id, gainDb: c.gainDb, delayMs: c.delayMs ?? 0 })),
      masterDb
    )
  }, [mixer, channels, masterDb])

  /* As much of each as is on air, followed through a transition. */
  const { transition } = view
  const following = transition.active && transition.clock !== null && !transition.preview
  useEffect(() => {
    const follow = (): void => {
      const now = Date.now()
      const onAir = onAirShares(view, now)
      mixer.mix(Object.fromEntries(channels.map((c) => [c.id, channelShare(c.mix, c.source, onAir)])))
      if (timer && transitionPosition(view.transition, now) >= 1) clearInterval(timer)
    }
    let timer: ReturnType<typeof setInterval> | undefined
    follow()
    if (following) timer = setInterval(follow, FOLLOW_MS)
    return () => clearInterval(timer)
  }, [mixer, view, channels, following])

  /* The microphones that are on, kept open and opened again when one drops out. */
  const wanted = useMemo(
    (): WantedFeed[] =>
      channels.flatMap((c) => {
        const input = c.mix === 'off' ? undefined : inputs.find((a) => a.id === c.id)
        return input?.device ? [{ key: c.id, label: input.device, index: input.deviceIndex ?? 0 }] : []
      }),
    [channels, inputs]
  )
  const keeper = useRef<FeedKeeper | null>(null)
  useEffect(() => {
    const playing = new Map<string, { stream: MediaStream; end: () => void }>()
    const k = new FeedKeeper((feeds) => {
      for (const [id, p] of playing) {
        if (feeds.get(id)?.stream === p.stream) continue
        p.end()
        playing.delete(id)
      }
      for (const [id, f] of feeds) if (f.stream && !playing.has(id)) playing.set(id, { stream: f.stream, end: mixer.addStream(id, f.stream) })
    }, microphone)
    keeper.current = k
    return () => {
      k.close()
      for (const p of playing.values()) p.end()
      keeper.current = null
    }
  }, [mixer])
  useEffect(() => keeper.current?.set(wanted), [wanted])

  /* The app's players, each into its own channel. */
  const takers = useMemo(() => {
    const taker = (id: string) => (player: HTMLMediaElement) => mixer.addElement(id, player)
    return { app: taker(APP_SOUND), players: new Map(view.players.map((p) => [p.source, taker(p.source)])) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mixer, view.players.length])
  const on = (id: string): boolean => channels.some((c) => c.id === id && c.mix !== 'off')
  const { program, resolveAsset, themes } = pictures
  const track = program?.audio
  const trackSrc = track ? resolveAsset(track.assetId) : undefined
  const sting = transition.style === 'sting' && transition.active && transition.clock ? transition.sting : null

  return (
    <div aria-hidden style={{ display: 'none' }}>
      <HeardOnly.Provider value>
        {program && on(APP_SOUND) && (
          <>
            <HeardBy.Provider value={takers.app}>
              <ProgramView state={program} themes={themes} width={192} resolveAsset={resolveAsset} />
            </HeardBy.Provider>
            {track && trackSrc && <Track track={track} src={trackSrc} take={takers.app} />}
          </>
        )}
        {view.players.map(
          (p, i) =>
            p.clip &&
            on(p.source) && (
              <HeardBy.Provider key={p.source} value={takers.players.get(p.source) ?? null}>
                <PlayerPicture
                  heard
                  player={p}
                  at={sting?.player === i && transition.clock ? { startedAt: transition.clock.at - transition.clock.from * sting.durationMs, pausedAt: null } : undefined}
                />
              </HeardBy.Provider>
            )
        )}
      </HeardOnly.Provider>
    </div>
  )
}
