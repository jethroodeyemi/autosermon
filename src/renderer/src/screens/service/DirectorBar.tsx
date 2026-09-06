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
 * repair an operator actually needs when a handover is missed. Nothing else is
 * offered. Anything more and this becomes a second desk to watch.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { DirectorState, SegmentKind } from '@shared/types'
import { useStore } from '@/store'
import { cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import s from './service.module.css'

/**
 * What the app does during each part of the service.
 *
 * In the button's tooltip rather than in the bar. It is a thing an operator
 * learns once — praise means it follows the songs — and printed next to the
 * segment name in a narrow rail it only stole the room the name needed, so
 * both arrived cut in half: "Praise & Wors… following so…".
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
  const schedule = useStore((st) => st.schedule)
  const { push } = useToast()
  const { menu, openUnder } = useMenu()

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

  const toggle = useCallback(async (): Promise<void> => {
    setBusy(true)
    try {
      const next = state?.enabled
        ? await window.autosermon['director:stop']()
        : await window.autosermon['director:start']()
      setState(next)
    } catch (err) {
      push('error', err instanceof Error ? err.message : 'The service could not be handed over.')
    } finally {
      setBusy(false)
    }
  }, [push, state?.enabled])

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
  const name = state.segmentName ?? (running ? 'waiting for the service to start' : 'not running')

  return (
    <div className={s.director}>
      <button
        type="button"
        className={cx(s.trBtn, running && s.trBtnOn)}
        title={
          running
            ? 'Stop running the service automatically'
            : 'Let the app run the service: follow the songs, catch prayer points, keep to the order of service'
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
            ? 'Import an order of service first'
            : running && state.segmentIndex >= 0
              ? `${name} — ${DOING[state.segmentKind]}. Click to jump to another part of the service.`
              : 'Jump to another part of the service'
        }
        onClick={(e) => openUnder(e, jumpItems(), 240)}
      >
        <span className={s.directorName}>{name}</span>
      </button>

      {/*
        The song count, only while it is following one.
        It is the one number that explains a screen that is not changing: a
        playlist with no songs in it cannot be followed, and that is otherwise
        invisible.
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
