/**
 * Handing the whole service over, from one control in the header.
 *
 * This used to be a bar above the transcript that asked the operator to pick a
 * playlist first, then start transcription, then turn on Auto live, then press
 * Run service — four decisions to express one intention, and three of them
 * already answered elsewhere. The schedule loaded on the Schedule screen names
 * its own songs through the item each segment triggers, so the playlist never
 * needed asking for; and a service running itself with the microphone off or
 * scripture held back is not a thing anybody wants.
 *
 * So: one button. It starts listening, turns Auto live on, and takes the
 * service. Listening is held on while it runs. Auto live was too, and an
 * operator could not take the screens back without stopping the service
 * (8 Oct): it is free now, in the Detected panel and in this menu, and the
 * button turns amber while it is off, so a service followed with nothing going
 * up never looks like one being put up.
 */
import { tr, trn } from '@shared/i18n'
import React, { useCallback, useEffect, useState } from 'react'
import type { DirectorState } from '@shared/types'
import { useStore } from '@/store'
import { Dot, useMenu, useToast, type MenuItemSpec } from '@/components/ui'

export const AutoService: React.FC = () => {
  const [state, setState] = useState<DirectorState | null>(null)
  const [busy, setBusy] = useState(false)
  /*
   * The schedule as the director resolved it, not as the renderer remembers
   * it. The renderer's copy can be behind — that is how this came to offer to
   * run a service the Schedule screen was no longer showing.
   */
  const loadedSchedule = useStore((s) => s.schedule)
  const autoLive = useStore((s) => s.autoLive)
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
   *
   * A playlist chosen for the service — by the assistant's choose_service, or
   * kept from a previous resolve below — stays chosen across this refresh
   * when the schedule itself has not actually changed (this effect also
   * fires on a mere edit to the loaded schedule, via `updatedAt`). It is
   * only given up when the loaded schedule is genuinely a different one,
   * matching start_service's own rule: "a playlist for another service does
   * not stay chosen."
   */
  useEffect(() => {
    if (state?.enabled) return
    const samePlaylist = loadedSchedule?.id === state?.scheduleId ? state?.playlistId ?? null : null
    void window.autosermon['director:use'](null, samePlaylist).then(setState).catch(() => undefined)
    // `state` is read for its current value at the moment this fires, not
    // watched for its own sake — watching it would re-run this on every
    // director push, including the one this call itself causes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedSchedule?.id, loadedSchedule?.updatedAt, state?.enabled])

  /**
   * Opens the menu on a freshly resolved answer.
   *
   * The moment the menu is opened is the moment the answer is needed, and it
   * is the only moment guaranteed to be after whatever the operator last did
   * in Schedule — waiting for the renderer's own copy of the schedule to change
   * meant the menu could still be offering the service before last.
   */
  const open = useCallback(
    async (target: HTMLElement): Promise<void> => {
      let fresh = state
      if (!state?.enabled) {
        // Not `(null, null)`: that threw away a playlist chosen for this
        // service (by the assistant's choose_service, or kept from the last
        // resolve) the moment the menu was opened to look at it.
        fresh = await window.autosermon['director:use'](null, state?.playlistId ?? null).catch(() => state)
        if (fresh) setState(fresh)
      }
      openBelow(target, itemsFor(fresh), 260)
    },
    // `itemsFor` is rebuilt from the state passed in, so it does not belong here.
    [openBelow, state, autoLive] // eslint-disable-line react-hooks/exhaustive-deps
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
    // Keeps whatever playlist is already chosen for this service, rather than
    // discarding it: see the reactive effect above for the same rule.
    const resolved = await window.autosermon['director:use'](null, state?.playlistId ?? null)
    setState(resolved)
    if (!resolved.scheduleId) {
      push('warn', tr('Load a schedule first.'))
      return
    }
    if (resolved.segmentCount === 0) {
      push('warn', tr('“{schedule}” has no sessions.', { schedule: resolved.scheduleName ?? '' }))
      return
    }

    setBusy(true)
    let transcriptionFailed = false
    try {
      // Not swallowed: a service that cannot actually listen must not claim
      // to be running one. transcribe:start already toasts why it failed, so
      // this does not say so again — it only makes sure Auto live and the
      // director never turn on behind that failure.
      await window.autosermon['transcribe:start']().catch((err) => {
        transcriptionFailed = true
        throw err
      })
      setAutoLive(true)
      const next = await window.autosermon['director:start']()
      setState(next)
      // A session follows what it is linked to and nothing else, unless Follow songs outside the session is on.
      const linked = useStore.getState().schedule?.sessions.some((s) => s.playlistId || s.presentationId)
      if (next.songCount === 0 && !linked) push('warn', tr('Link a presentation or playlist to a session first.'))
    } catch (err) {
      if (!transcriptionFailed) push('error', err instanceof Error ? err.message : tr('Could not start the service.'))
    } finally {
      setBusy(false)
    }
  }, [push, setAutoLive, state])

  /**
   * Undoes everything Start turned on, not only the director.
   *
   * Start turns transcription and Auto live on (see the top of this file) —
   * so a Stop that left them running had the mic still open and the Auto live
   * switch still lit with nothing actually following the service, which looks
   * exactly like the app still working.
   */
  const stop = useCallback(async (): Promise<void> => {
    setBusy(true)
    try {
      setState(await window.autosermon['director:stop']())
      setAutoLive(false)
      await window.autosermon['transcribe:stop']().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }, [setAutoLive])

  /**
   * Moves a running service onto the schedule that is loaded.
   *
   * Resolving with no schedule named is what the header already does when
   * idle, and it means "whatever is loaded". Segment tracking
   * starts again from the top, which is right: this is a different service.
   */
  const switchToLoaded = useCallback(async (): Promise<void> => {
    try {
      setState(await window.autosermon['director:use'](null, null))
    } catch (err) {
      push('error', err instanceof Error ? err.message : tr('That order of service could not be loaded.'))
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
          label: named ? tr('Start — {schedule}', { schedule: named }) : tr('Start'),
          onSelect: () => void start()
        },
        { sep: true },
        {
          label: named ? trn(at?.segmentCount ?? 0, '{n} sessions, from Schedule', '{n} sessions, from Schedule') : tr('No schedule loaded'),
          disabled: true,
          onSelect: () => undefined
        }
      ]
    }
    /*
     * The running order the director is actually in, not the one loaded.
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
      { label: tr('Stop running the service'), onSelect: () => void stop() },
      // The service is still followed with it off; only what goes up by itself stops.
      { label: tr('Auto live'), checked: autoLive, onSelect: () => setAutoLive(!autoLive) },
      /*
       * A service moved by hand stays there, so the menu says so and offers the
       * way back — otherwise an operator who moved it once at 10:40 would find
       * it still on that item at noon and not know why.
       */
      ...(at.heldByOperator
        ? [
            { sep: true },
            { label: at.segmentName ? tr('Held on {session}', { session: at.segmentName }) : tr('Held on this session'), disabled: true, onSelect: () => undefined },
            { label: tr('Resume order of service'), onSelect: () => void resume() }
          ]
        : []),
      ...(at.presentation
        ? [
            { sep: true },
            {
              label:
                at.presentation.slide === null
                  ? tr('Following {name} — waiting for the first slide', { name: at.presentation.name })
                  : tr('Following {name} — slide {slide} of {slides}', { name: at.presentation.name, slide: at.presentation.slide + 1, slides: at.presentation.slides }),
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
              label: tr('Switch to {name}', { name: loadedSchedule.name }),
              onSelect: () => void switchToLoaded()
            },
            {
              label: named ? tr('Running {schedule} instead', { schedule: named }) : tr('Running another order of service instead'),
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

  const label = running ? (state?.segmentName ?? tr('Listening…')) : tr('Auto')
  /*
   * Running with Auto live off: followed, with nothing going up by itself.
   * Amber and still, so it never reads as the app putting the service up.
   */
  const handsOff = running && !autoLive

  return (
    <>
      <button
        type="button"
        className="no-drag"
        data-tour="auto"
        data-auto-live={running ? String(autoLive) : undefined}
        disabled={busy}
        title={
          handsOff
            ? name
                ? tr('Running {schedule} · Auto live off', { schedule: name })
                : tr('Running the service · Auto live off')
            : running
              ? name
                ? tr('Running {schedule}', { schedule: name })
                : tr('Running the service')
              : name
                ? tr('Run {schedule} automatically', { schedule: name })
                : tr('Load a schedule first')
        }
        onClick={(e) => void open(e.currentTarget)}
        style={{
          height: 32,
          maxWidth: 210,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 12px',
          border: `1px solid ${handsOff ? 'rgba(251,191,36,.45)' : running ? 'rgba(74,222,128,.4)' : 'var(--border-strong)'}`,
          borderRadius: 6,
          background: handsOff ? 'rgba(251,191,36,.1)' : running ? 'rgba(74,222,128,.1)' : 'transparent',
          color: running ? 'var(--fg)' : 'var(--fg-muted)',
          fontSize: 13,
          fontWeight: 500,
          cursor: 'pointer'
        }}
      >
        <Dot color={handsOff ? '#fbbf24' : running ? '#4ade80' : 'var(--fg-ghost)'} pulse={running && !handsOff} size={7} />
        <span className="truncate">{label}</span>
      </button>
      {menu}
    </>
  )
}
