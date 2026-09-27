/**
 * Handing the whole service over, from one control in the header.
 *
 * This used to be a bar above the transcript that asked the operator to pick a
 * playlist first, then start transcription, then turn on Auto live, then press
 * Run service — four decisions to express one intention, and three of them
 * already answered elsewhere. The order of service loaded in the Timer names
 * its own songs through the item each segment triggers, so the playlist never
 * needed asking for; and a service running itself with the microphone off or
 * scripture held back is not a thing anybody wants.
 *
 * So: one button. It starts listening, turns Auto live on, and takes the
 * service — and holds both of those on for as long as it is running, because
 * switching either off mid-service leaves the app looking like it is working
 * while doing nothing.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { DirectorState, SegmentKind } from '@shared/types'
import { useStore } from '@/store'
import { Dot, useMenu, useToast, type MenuItemSpec } from '@/components/ui'

/** What the app does during each part of the service, for the menu. */
const DOING: Record<SegmentKind, string> = {
  praise: 'following the songs',
  thanksgiving: 'following the songs',
  prayer: 'catching prayer points',
  word: 'watching for scripture',
  reading: 'watching for scripture',
  communion: 'watching for scripture',
  testimony: 'watching for scripture',
  welcome: 'keeping time',
  offering: 'keeping time',
  specials: 'keeping time',
  closing: 'keeping time',
  other: 'keeping time'
}

export const AutoService: React.FC = () => {
  const [state, setState] = useState<DirectorState | null>(null)
  const [busy, setBusy] = useState(false)
  /*
   * The schedule as the director resolved it, not as the renderer remembers
   * it. The renderer's copy can be behind — that is how this came to offer to
   * run a service the Timer was no longer showing.
   */
  const loadedSchedule = useStore((s) => s.schedule)
  const setAutoLive = useStore((s) => s.setAutoLive)
  const { push } = useToast()
  const { menu, openBelow } = useMenu()

  useEffect(() => {
    let alive = true
    void window.autosermon['director:state']().then((next) => {
      if (alive) setState(next)
    })
    return useStore.subscribe((st) => {
      if (st.director) setState(st.director)
    })
  }, [])

  /*
   * Re-read whenever the operator loads a different order of service, so the
   * button names the one they are looking at. Only while idle: re-resolving
   * mid-service would move the service under them.
   */
  useEffect(() => {
    if (state?.enabled) return
    void window.autosermon['director:use'](null, null).then(setState).catch(() => undefined)
  }, [loadedSchedule?.id, loadedSchedule?.updatedAt, state?.enabled])

  /**
   * Opens the menu on a freshly resolved answer.
   *
   * The moment the menu is opened is the moment the answer is needed, and it
   * is the only moment guaranteed to be after whatever the operator last did
   * in Timer — waiting for the renderer's own copy of the schedule to change
   * meant the menu could still be offering the service before last.
   */
  const open = useCallback(
    async (target: HTMLElement): Promise<void> => {
      let fresh = state
      if (!state?.enabled) {
        fresh = await window.autosermon['director:use'](null, null).catch(() => state)
        if (fresh) setState(fresh)
      }
      openBelow(target, itemsFor(fresh), 260)
    },
    // `itemsFor` is rebuilt from the state passed in, so it does not belong here.
    [openBelow, state] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const running = state?.enabled === true
  const name = state?.scheduleName ?? null
  const sessions = loadedSchedule?.sessions ?? []

  /**
   * Everything the operator would otherwise have had to do in order.
   *
   * Transcription first: the director decides from what it hears, so starting
   * it afterwards would leave the first minute of the service unheard.
   */
  const start = useCallback(async (): Promise<void> => {
    const resolved = await window.autosermon['director:use'](null, null)
    setState(resolved)
    if (!resolved.scheduleId) {
      push('warn', 'Load an order of service in Timer first.')
      return
    }
    if (resolved.segmentCount === 0) {
      push('warn', `“${resolved.scheduleName}” has no items.`)
      return
    }

    setBusy(true)
    try {
      await window.autosermon['transcribe:start']().catch(() => undefined)
      setAutoLive(true)
      const next = await window.autosermon['director:start']()
      setState(next)
      if (next.songCount === 0) {
        push('warn', 'No songs found for this service — it will keep time and watch for scripture.')
      }
    } catch (err) {
      push('error', err instanceof Error ? err.message : 'The service could not be handed over.')
    } finally {
      setBusy(false)
    }
  }, [push, setAutoLive])

  const stop = useCallback(async (): Promise<void> => {
    setBusy(true)
    try {
      setState(await window.autosermon['director:stop']())
    } finally {
      setBusy(false)
    }
  }, [])

  /**
   * Moves a running service onto the order of service the Timer has loaded.
   *
   * Resolving with no schedule named is what the header already does when
   * idle, and it means "whatever the Timer is showing". Segment tracking
   * starts again from the top, which is right: this is a different service.
   */
  const switchToLoaded = useCallback(async (): Promise<void> => {
    try {
      setState(await window.autosermon['director:use'](null, null))
    } catch (err) {
      push('error', err instanceof Error ? err.message : 'That order of service could not be loaded.')
    }
  }, [push])

  const resume = useCallback(async (): Promise<void> => {
    try {
      setState(await window.autosermon['director:resume']())
    } catch {
      /* the next state push corrects this */
    }
  }, [])

  const goTo = useCallback(async (index: number): Promise<void> => {
    try {
      setState(await window.autosermon['director:goToSegment'](index))
    } catch {
      /* the segment went away under us; the next state push corrects this */
    }
  }, [])

  const itemsFor = (from: DirectorState | null): MenuItemSpec[] => {
    const at = from ?? state
    const named = at?.scheduleName ?? null
    if (!at?.enabled) {
      return [
        {
          label: named ? `Start — ${named}` : 'Start',
          onSelect: () => void start()
        },
        { sep: true },
        {
          label: named ? `${at?.segmentCount ?? 0} items, from Timer` : 'No order of service loaded',
          disabled: true,
          onSelect: () => undefined
        }
      ]
    }
    /*
     * The running order the director is actually in, not the one on the Timer.
     *
     * These are two different things whenever an operator loads or edits a
     * schedule after starting the service, which the director deliberately
     * does not follow — re-resolving mid-service would move the service under
     * them. Naming the item from one and listing the items from the other put
     * "Praise and Worship" at the top of a list containing no such item, and
     * pointed every jump at the wrong index of the wrong service.
     */
    const order = at.sessionNames.length ? at.sessionNames : sessions.map((s) => s.name)
    const elsewhere = loadedSchedule && at.scheduleId && loadedSchedule.id !== at.scheduleId
    return [
      { label: 'Stop running the service', onSelect: () => void stop() },
      /*
       * A service moved by hand stays there, so the menu says so and offers the
       * way back — otherwise an operator who moved it once at 10:40 would find
       * it still on that item at noon and not know why.
       */
      ...(at.heldByOperator
        ? [
            { sep: true },
            { label: `Held on ${at.segmentName ?? 'this item'} by you`, disabled: true, onSelect: () => undefined },
            { label: 'Follow the order of service again', onSelect: () => void resume() }
          ]
        : []),
      ...(at.presentation
        ? [
            { sep: true },
            {
              label:
                at.presentation.slide === null
                  ? `Following ${at.presentation.name} — waiting for the first slide`
                  : `Following ${at.presentation.name} — slide ${at.presentation.slide + 1} of ${at.presentation.slides}`,
              disabled: true,
              onSelect: () => undefined
            }
          ]
        : []),
      ...(elsewhere
        ? [
            { sep: true },
            /*
             * Something to press, not only something to read.
             *
             * An operator who has noticed this is looking at two running orders
             * and wants the one they loaded. Stopping and starting again does
             * it, and costs them the middle of a service to work out.
             */
            {
              label: `Switch to ${loadedSchedule.name}`,
              onSelect: () => void switchToLoaded()
            },
            {
              label: `Running ${named ?? 'another order of service'} instead`,
              disabled: true,
              onSelect: () => undefined
            }
          ]
        : []),
      { sep: true },
      /*
       * Jumping is the repair an operator actually needs when a handover is
       * missed, so it lives one click from the thing that shows it is wrong.
       */
      ...order.map((name, index) => ({
        label: name,
        checked: index === at?.segmentIndex,
        onSelect: () => void goTo(index)
      }))
    ]
  }

  const label = running ? (state?.segmentName ?? 'Listening…') : 'Auto'

  return (
    <>
      <button
        type="button"
        className="no-drag"
        data-tour="auto"
        disabled={busy}
        title={
          running
            ? `Running ${name ?? 'the service'} — ${DOING[state?.segmentKind ?? 'other']}. Click to jump or stop.`
            : name
              ? `Run ${name} by itself: follow the songs, catch prayer points, put up the scripture`
              : 'Load an order of service in Timer first'
        }
        onClick={(e) => void open(e.currentTarget)}
        style={{
          height: 32,
          maxWidth: 210,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 12px',
          border: `1px solid ${running ? 'rgba(74,222,128,.4)' : 'var(--border-strong)'}`,
          borderRadius: 6,
          background: running ? 'rgba(74,222,128,.1)' : 'transparent',
          color: running ? 'var(--fg)' : 'var(--fg-muted)',
          fontSize: 13,
          fontWeight: 500,
          cursor: 'pointer'
        }}
      >
        <Dot color={running ? '#4ade80' : 'var(--fg-ghost)'} pulse={running} size={7} />
        <span className="truncate">{label}</span>
      </button>
      {menu}
    </>
  )
}
