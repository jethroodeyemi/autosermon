/**
 * Auto framing (shared/framing.ts), run in the operator window for each video
 * input that has it on and is on show somewhere: the screens, the stream, a
 * preview. Nothing runs, and no camera is opened, for an input nobody sees.
 *
 * Each follower opens its camera as the screens do (the same size and frame
 * rate, so the device is not asked to change), looks for people a few times
 * a second and tells every window where to aim. A window opened later hears
 * where within a second.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useState, useSyncExternalStore } from 'react'
import type { FrameTarget, Id, VideoInput } from '@shared/types'
import { resolutionSize } from '@shared/inputs'
import { followStep, framingOf, startFollow, type FollowState } from '@shared/framing'
import { useStore } from '@/store'
import { closeStream, deviceFailure, openCamera } from '@/stream/devices'
import { findPeople, holdPersonDetector, personDetector } from './people'

/** How often it looks: often enough to keep up with someone walking, seldom enough to cost little. */
const LOOK_MS = 200
/** While someone is followed, every this many looks is at the whole picture, for anyone the looks near them miss. */
const WHOLE_EVERY = 6
/** Where it aims is told again this often, for windows opened since. */
const RETELL_MS = 1000

export type FollowStatus = { state: 'starting' } | { state: 'looking' } | { state: 'following' } | { state: 'error'; message: string }

const statuses = new Map<Id, FollowStatus>()
const watchers = new Set<() => void>()
const setStatus = (id: Id, status: FollowStatus | null): void => {
  const before = statuses.get(id)
  if (status ? before && JSON.stringify(before) === JSON.stringify(status) : !before) return
  if (status) statuses.set(id, status)
  else statuses.delete(id)
  watchers.forEach((fn) => fn())
}

/** What Auto framing is doing for an input, in this window: null when it is not running. */
export const useFollowStatus = (id: Id): FollowStatus | null =>
  useSyncExternalStore(
    (fn) => {
      watchers.add(fn)
      return () => watchers.delete(fn)
    },
    () => statuses.get(id) ?? null
  )

const NO_INPUTS: VideoInput[] = []

export const AutoFraming: React.FC = () => {
  const inputs = useStore((s) => s.settings?.inputs?.video ?? NO_INPUTS)
  const [inUse, setInUse] = useState<Id[]>([])
  useEffect(() => {
    let gone = false
    const off = window.autosermon.on((e) => {
      if (e.type === 'inputs:inUse') setInUse(e.inputIds)
    })
    void window.autosermon['inputs:inUse']()
      .then((ids) => !gone && setInUse(ids))
      .catch(() => undefined)
    return () => {
      gone = true
      off()
    }
  }, [])
  const followed = inputs.filter((i) => i.device && i.framing?.follow && inUse.includes(i.id))
  return (
    <>
      {followed.map((i) => (
        <Follower key={`${i.id}|${i.device}#${i.deviceIndex ?? 0}|${i.resolution}|${i.frameRate}`} input={i} />
      ))}
    </>
  )
}

const tell = (id: Id, target: FrameTarget | null): void => void window.autosermon['inputs:framing']({ [id]: target }).catch(() => undefined)

/** Follows the person in one input until unmounted, then hands the shot back to its pan and tilt. */
const Follower: React.FC<{ input: VideoInput }> = ({ input }) => {
  const latest = React.useRef(input)
  latest.current = input
  useEffect(() => {
    const id = input.id
    let gone = false
    let stream: MediaStream | null = null
    let timer: number | undefined
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    // In the page, where a picture is sure to be decoded, but never seen.
    Object.assign(video.style, { position: 'fixed', left: '-10000px', top: '0', width: '160px', height: '90px', opacity: '0', pointerEvents: 'none' })
    video.setAttribute('aria-hidden', 'true')
    video.dataset.autoFraming = id
    document.body.appendChild(video)
    setStatus(id, { state: 'starting' })

    let state: FollowState = startFollow(framingOf(input))
    let looks = 0
    let toldAt = 0
    let told = ''
    const letGo = holdPersonDetector()
    const run = async (): Promise<void> => {
      try {
        const detector = await personDetector()
        const opened = await openCamera(input.device, { ...resolutionSize(input.resolution), fps: input.frameRate }, input.deviceIndex ?? 0).catch(
          (err: unknown) => {
            throw new Error(deviceFailure(err) === 'missing' ? tr('{name} is not connected', { name: input.name }) : tr('Could not open {name}', { name: input.name }))
          }
        )
        if (gone) {
          closeStream(opened)
          return
        }
        stream = opened
        video.srcObject = opened
        await video.play().catch(() => undefined)
        const look = async (): Promise<void> => {
          if (gone) return
          const framing = framingOf(latest.current)
          const mirror = latest.current.mirror === true
          try {
            if (video.readyState >= 2 && video.videoWidth > 0) {
              const whole = !state.subject || looks % WHOLE_EVERY === 0
              const people = await findPeople(detector, video, whole ? null : state.subject, mirror)
              if (gone) return
              looks++
              let next = followStep(state, people, performance.now(), framing)
              // Not where they were: a look at the whole picture before they count as missed.
              if (!next.matched && !whole) {
                const all = await findPeople(detector, video, null, mirror)
                if (gone) return
                next = followStep(state, all, performance.now(), framing)
              }
              state = next
              setStatus(id, state.subject ? { state: 'following' } : { state: 'looking' })
            }
          } catch (err) {
            if (gone) return
            setStatus(id, { state: 'error', message: err instanceof Error ? err.message : String(err) })
          }
          const now = performance.now()
          const key = `${state.target.x.toFixed(4)},${state.target.y.toFixed(4)},${state.target.zoom}`
          if (key !== told || now - toldAt > RETELL_MS) {
            told = key
            toldAt = now
            tell(id, state.target)
          }
          timer = window.setTimeout(() => void look(), LOOK_MS)
        }
        void look()
      } catch (err) {
        closeStream(stream)
        stream = null
        if (gone) return
        setStatus(id, { state: 'error', message: err instanceof Error ? err.message : String(err) })
        // Tried again in a while: a camera another app had, or a detector that failed to load.
        timer = window.setTimeout(() => void run(), 5000)
      }
    }
    void run()
    return () => {
      gone = true
      window.clearTimeout(timer)
      video.srcObject = null
      video.remove()
      closeStream(stream)
      letGo()
      setStatus(id, null)
      tell(id, null)
    }
    // The key remounts it for a new device, size or frame rate; framing changes are read as they come.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}
