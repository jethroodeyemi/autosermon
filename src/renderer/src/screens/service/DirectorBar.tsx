/**
 * Handing the service over to the app, and watching what it does with it.
 *
 * Two things an operator needs from an autonomous mode, and only two. A way to
 * start and stop it, and a truthful account of where it thinks the service is —
 * because the moment it is wrong, somebody has to see that it is wrong and put
 * it right before the congregation does.
 *
 * So the segment it believes it is in is the largest thing here, and it is a
 * control rather than a readout: clicking it moves the service, which is the
 * repair an operator actually needs when a handover is missed.
 *
 * It runs the service the operator has open, not the first one in the library.
 * That sounds obvious and was not: the director defaulted to `playlists[0]`,
 * which for most churches is whatever they made first, so pressing Run service
 * followed last year's songs against a schedule that never said which part of
 * the morning anything was — and did nothing, silently, for as long as anybody
 * was willing to wait.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { DirectorState, SegmentKind } from '@shared/types'
import { useStore } from '@/store'
import { cannotRun, scheduleForPlaylist } from '@/lib/service'
import { cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import s from './service.module.css'

/**
 * What the app does during each part of the service.
 *
 * In the button's tooltip rather than in the bar. It is a thing an operator
 * learns once — praise means it follows the songs — and printed next to the
 * segment name in a narrow rail it only stole the room the name needed.
 */
const DOING: Record<SegmentKind, string> = {
  praise: 'following the songs on the playlist',
  thanksgiving: 'following the songs on the playlist',
  prayer: 'catching the prayer points',
  word: 'watching for scripture',
  welcome: 'keeping time only',
  offering: 'keeping time only',
  specials: 'keeping time only',
  closing: 'keeping time only',
  other: 'keeping time only'
}

export const DirectorBar: React.FC = () => {
  const [state, setState] = useState<DirectorState | null>(null)
  const [busy, setBusy] = useState(false)
  const playlists = useStore((st) => st.playlists)
  const activePlaylistId = useStore((st) => st.activePlaylistId)
  const schedules = useStore((st) => st.schedules)
  const { push } = useToast()
  const { menu, openUnder } = useMenu()

  const playlist = playlists.find((p) => p.id === activePlaylistId) ?? null
  const schedule = scheduleForPlaylist(playlist, schedules)

  useEffect(() => {
    let alive = true
    void window.autosermon['director:state']().then((next) => {
      if (alive) setState(next)
    })
    const off = useStore.subscribe((st) => {
      if (st.director) setState(st.director)
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  /*
   * The running order the operator switches to is the one that gets run.
   *
   * Mid-service an operator may open another playlist to look something up,
   * so this only follows the switch while the director is idle — moving the
   * service under a running director because somebody glanced at next week is
   * the opposite of helpful.
   */
  useEffect(() => {
    if (state?.enabled) return
    if (!playlist) return
    void window.autosermon['director:use'](schedule?.id ?? null, playlist.id).then(setState).catch(() => undefined)
  }, [playlist?.id, schedule?.id, state?.enabled])

  const blocked = cannotRun(playlist, schedule, state?.songCount ?? 0)

  const toggle = useCallback(async (): Promise<void> => {
    if (state?.enabled) {
      setBusy(true)
      try {
        setState(await window.autosermon['director:stop']())
      } finally {
        setBusy(false)
      }
      return
    }

    // Say why, rather than starting something that cannot work.
    if (blocked) {
      push('warn', blocked)
      return
    }

    setBusy(true)
    try {
      await window.autosermon['director:use'](schedule?.id ?? null, playlist?.id ?? null)
      setState(await window.autosermon['director:start']())
    } catch (err) {
      push('error', err instanceof Error ? err.message : 'The service could not be handed over.')
    } finally {
      setBusy(false)
    }
  }, [blocked, playlist?.id, push, schedule?.id, state?.enabled])

  const goTo = useCallback(async (index: number): Promise<void> => {
    try {
      setState(await window.autosermon['director:goToSegment'](index))
    } catch {
      /* the segment went away under us; the next state push corrects this */
    }
  }, [])

  const segments = schedule?.sessions ?? []

  const jumpItems = useCallback(
    (): MenuItemSpec[] =>
      segments.map((session, index) => ({
        label: session.name,
        checked: index === state?.segmentIndex,
        onSelect: () => void goTo(index)
      })),
    [goTo, segments, state?.segmentIndex]
  )

  if (!state) return null

  const running = state.enabled
  const name = running ? (state.segmentName ?? 'waiting for the service to start') : (schedule?.name ?? 'no order of service')

  return (
    <div className={s.director}>
      <button
        type="button"
        className={cx(s.trBtn, running && s.trBtnOn)}
        title={
          running
            ? 'Stop running the service automatically'
            : (blocked ??
              `Run “${schedule?.name}”: follow the songs, catch prayer points, keep to the order of service`)
        }
        disabled={busy}
        onClick={() => void toggle()}
      >
        <span className={cx(s.trBtnDot, running && s.trBtnDotSquare)} />
        {running ? 'Running' : 'Run service'}
      </button>

      <button
        type="button"
        className={s.directorSegment}
        disabled={!segments.length}
        title={
          !segments.length
            ? (blocked ?? 'Import an order of service first')
            : running && state.segmentIndex >= 0
              ? `${name} — ${DOING[state.segmentKind]}. Click to jump to another part of the service.`
              : 'Jump to another part of the service'
        }
        onClick={(e) => openUnder(e, jumpItems(), 240)}
      >
        <span className={cx(s.directorName, !running && !schedule && s.directorWarn)}>{name}</span>
      </button>

      {/*
        The song count, and when it is nothing, why.
        A screen that is not changing looks identical whether the app is
        following a silent choir or has no songs to follow at all, and only one
        of those is the operator's to fix.
      */}
      {running && (state.segmentKind === 'praise' || state.segmentKind === 'thanksgiving') && (
        <span className={s.directorCount} title="Songs on this playlist the app can recognise">
          {state.songCount} song{state.songCount === 1 ? '' : 's'}
        </span>
      )}
      {menu}
    </div>
  )
}
