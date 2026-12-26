/** The recording and the stream as the page shows them, whichever of this computer and the ATEM makes each. */
import { tr } from '@shared/i18n'
import { useEffect, useState } from 'react'
import { hms } from '@/lib/format'
import { useStore } from '@/store'
import type { DiskSpace } from './disk'
import { useLive } from './live'

export interface Making {
  on: boolean
  /** Asked for, or ending: not to be pressed again. */
  busy: boolean
  paused: boolean
  /** "00:12:33". */
  time: string
}

/** Seconds since a time on the wall clock, counted while it is on. */
const useSince = (at: number | null): number => {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (at === null) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [at])
  return at === null ? 0 : Math.max(0, Math.round((now - at) / 1000))
}

/** Whether the ATEM records onto its own disk, rather than this computer. */
export const useAtemRecords = (): boolean => {
  const where = useStore((s) => s.settings?.recorder.where)
  const { view } = useLive()
  return view.kind === 'atem' && where === 'atem'
}

export const useRecording = (): Making => {
  const own = useStore((s) => s.recorder)
  const { view } = useLive()
  if (useAtemRecords()) {
    const r = view.recording
    return { on: r !== null && r.state !== 'idle', busy: r?.state === 'stopping', paused: false, time: hms(r?.seconds ?? 0) }
  }
  const part = own.video.state !== 'idle' ? own.video : own.audio
  return { on: part.state !== 'idle', busy: false, paused: part.state === 'paused', time: hms(part.elapsed) }
}

/** What a recording's sound takes beside its picture, in bits a second: its own track, and the audio file. */
const SOUND_BITS = 400_000

/** How long the disk recorded to lasts at the size it is recorded at; null when that is not known. */
export const useMinutesLeft = (disk: DiskSpace | null): number | null => {
  const bits = useStore((s) => s.settings?.recorder.videoBitrate ?? 0)
  const { view } = useLive()
  if (useAtemRecords()) return view.recording?.minutesLeft ?? null
  return disk && bits > 0 ? Math.floor((disk.free * 8) / (bits + SOUND_BITS) / 60) : null
}

/** "5 h 20 min left". */
export const timeLeft = (minutes: number | null): string =>
  minutes === null
    ? ''
    : minutes < 60
      ? tr('{minutes} min left', { minutes })
      : minutes < 600
        ? tr('{hours} h {minutes} min left', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
        : tr('{hours} h left', { hours: Math.floor(minutes / 60) })

export const useStreaming = (): Making & { atem: boolean } => {
  const { state, view, stream } = useLive()
  const since = useSince(state.startedAt)
  if (view.kind === 'atem' && stream.sender === 'atem') {
    const s = view.streaming
    return { atem: true, on: s !== null && s.state !== 'idle', busy: s?.state === 'stopping', paused: false, time: hms(s?.seconds ?? 0) }
  }
  return { atem: false, on: state.status !== 'idle', busy: state.status === 'stopping', paused: false, time: hms(since) }
}
