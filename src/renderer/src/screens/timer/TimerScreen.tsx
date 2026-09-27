/**
 * Timer screen — the countdown, the stage clock and the service schedule.
 *
 * The timer itself lives in the main process (so the audience display, the
 * remote and this window all agree); everything here drives it through
 * `timer:*` and renders `store.timer`. The clock interpolates between the
 * state pushes so it never looks like it stutters on stage.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Id, OverrunPolicy, Playlist, Schedule, Session, TimerMode } from '@shared/types'
import { makeId } from '@shared/defaults'
import { useEntitlement } from '@/hooks/useEntitlement'
import { useStore } from '@/store'
import { PanelGroup, useLocalPanelSizes } from '@/components/layout/Panels'
import {
  Button,
  ConfirmDialog,
  Empty,
  Modal,
  PromptDialog,
  Segmented,
  Select,
  cx,
  useMenu,
  useToast
} from '@/components/ui'
import { minutes, pad, relativeDate, timerDisplay } from '@/lib/format'
import { ScheduleTable } from './ScheduleTable'
import { SessionDialog } from './SessionDialog'
import css from './timer.module.css'

/* ------------------------------------------------------------ options */

/**
 * The four schedule switches and the overrun policy are renderer-owned: the
 * `timer:set` contract only accepts mode/duration/targetTime and `Schedule` has
 * nowhere to keep them, so they are persisted here and seeded from whatever the
 * main process reports on boot. They survive a reload, and every one of them
 * changes real behaviour below.
 */
interface TimerOptions {
  autoPlay: boolean
  allowOverrun: boolean
  useDurations: boolean
  triggerOnce: boolean
  overrunPolicy: OverrunPolicy
}

const OPTIONS_KEY = 'autosermon.timer.options'

const readOptions = (): Partial<TimerOptions> => {
  try {
    const raw = window.localStorage.getItem(OPTIONS_KEY)
    return raw ? (JSON.parse(raw) as Partial<TimerOptions>) : {}
  } catch {
    return {}
  }
}

const writeOptions = (o: TimerOptions): void => {
  try {
    window.localStorage.setItem(OPTIONS_KEY, JSON.stringify(o))
  } catch {
    /* storage can be unavailable; the session still works, it just forgets. */
  }
}

/* ---------------------------------------------------------- utilities */

const clampField = (raw: string): number => Math.min(59, Math.max(0, Number(raw) || 0))

const splitDuration = (seconds: number): { h: string; m: string; s: string } => {
  const total = Math.max(0, Math.trunc(seconds))
  return {
    h: pad(Math.floor(total / 3600)),
    m: pad(Math.floor(total / 60) % 60),
    s: pad(total % 60)
  }
}

const toMinutes = (clock: string | undefined): number | null => {
  if (!clock) return null
  const [h, m] = clock.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return null
  return h * 60 + m
}

const toClock = (mins: number): string => {
  const v = ((Math.round(mins) % 1440) + 1440) % 1440
  return `${pad(Math.floor(v / 60))}:${pad(v % 60)}`
}

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

interface Adjustment {
  sessions: Session[]
  changed: boolean
  message: string
}

/**
 * "Dynamic adjustment": absorb the difference between a session's planned start
 * and the clock time it actually started at.
 *  - shift    — every session from here on moves by the same delta
 *  - compress — the delay is taken out of the sessions that follow, so the
 *               service still finishes when it was meant to
 */
function applyAdjustment(list: Session[], idx: number, policy: OverrunPolicy): Adjustment {
  const unchanged: Adjustment = { sessions: list, changed: false, message: '' }
  if (policy === 'none' || idx < 0 || idx >= list.length) return unchanged
  const planned = toMinutes(list[idx].start)
  if (planned === null) return unchanged

  const now = new Date()
  const delta = now.getHours() * 60 + now.getMinutes() - planned
  if (Math.abs(delta) < 1) return unchanged

  if (policy === 'shift') {
    const sessions = list.map((s, i) =>
      i >= idx && s.start ? { ...s, start: toClock((toMinutes(s.start) as number) + delta) } : s
    )
    const count = list.length - idx
    return {
      sessions,
      changed: true,
      message: `Shifted ${count} session${count === 1 ? '' : 's'} by ${delta > 0 ? '+' : ''}${delta} min.`
    }
  }

  if (delta <= 0) return unchanged
  const rest = list.slice(idx + 1)
  const total = rest.reduce((n, s) => n + s.duration, 0)
  if (total <= 0) return unchanged
  const target = Math.max(60 * rest.length, total - delta * 60)
  const factor = target / total
  let cursor = planned + delta + Math.round(list[idx].duration / 60)

  const sessions = list.map((s, i) => {
    if (i < idx) return s
    if (i === idx) return { ...s, start: s.start ? toClock(planned + delta) : s.start }
    const duration = Math.max(60, Math.round((s.duration * factor) / 60) * 60)
    const next: Session = { ...s, duration, start: s.start ? toClock(cursor) : s.start }
    cursor += Math.round(duration / 60)
    return next
  })
  return {
    sessions,
    changed: true,
    message: `Compressed ${rest.length} remaining session${rest.length === 1 ? '' : 's'} to absorb ${delta} min.`
  }
}

/** Interpolates the main-process countdown so the stage clock ticks smoothly. */
function useLiveRemaining(remaining: number, running: boolean, allowOverrun: boolean): number {
  const [, bump] = useState(0)
  const base = useRef({ remaining, at: Date.now() })

  useEffect(() => {
    base.current = { remaining, at: Date.now() }
  }, [remaining, running])

  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => bump((n) => (n + 1) % 1000), 250)
    return () => window.clearInterval(id)
  }, [running])

  if (!running) return remaining
  const live = base.current.remaining - Math.floor((Date.now() - base.current.at) / 1000)
  return allowOverrun ? live : Math.max(0, live)
}

/* --------------------------------------------------------- sub-views */

const OptionToggle: React.FC<{
  label: string
  title: string
  checked: boolean
  onChange: (next: boolean) => void
}> = ({ label, title, checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    className={css.opt}
    title={title}
    onClick={() => onChange(!checked)}
  >
    <span className={cx(css.track, checked && css.trackOn)}>
      <span className={cx(css.knob, checked && css.knobOn)} />
    </span>
    {label}
  </button>
)

const TemplatesModal: React.FC<{
  open: boolean
  schedules: Schedule[]
  activeId: Id | null
  onClose: () => void
  onLoad: (s: Schedule) => void
  onDelete: (s: Schedule) => void
  onSaveCurrent: () => void
}> = ({ open, schedules, activeId, onClose, onLoad, onDelete, onSaveCurrent }) => (
  <Modal
    open={open}
    onClose={onClose}
    width={560}
    title="Schedules"
    sub="Every order of service you have saved. Load one, or delete one you no longer need."
    footer={
      <>
        <Button onClick={onSaveCurrent} title="Save the current schedule as a new template">
          Save current as template
        </Button>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </>
    }
  >
    {schedules.length === 0 ? (
      <Empty dashed>
        <span>No schedules saved yet.</span>
        <span>Build a running order below, then use “Save template” to keep it for next week.</span>
      </Empty>
    ) : (
      schedules.map((s) => (
        <div key={s.id} className={css.tplRow}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className={css.tplName}>
              {s.name}
              {s.id === activeId && (
                <span style={{ color: 'var(--success)', fontSize: 11, marginLeft: 8 }}>· loaded</span>
              )}
            </div>
            <div className={css.tplMeta}>
              {s.sessions.length} session{s.sessions.length === 1 ? '' : 's'} ·{' '}
              {minutes(s.sessions.reduce((n, x) => n + x.duration, 0))} · updated {relativeDate(s.updatedAt)}
            </div>
          </div>
          <Button size="sm" title="Load this schedule into the timer" onClick={() => onLoad(s)}>
            Load
          </Button>
          <Button
            size="sm"
            icon
            variant="subtle"
            title={`Delete ${s.name}`}
            aria-label={`Delete ${s.name}`}
            onClick={() => onDelete(s)}
          >
            ×
          </Button>
        </div>
      ))
    )}
  </Modal>
)

/* ------------------------------------------------------------ screen */

export const TimerScreen: React.FC = () => {
  const timer = useStore((s) => s.timer)
  const schedule = useStore((s) => s.schedule)
  const schedules = useStore((s) => s.schedules)
  const playlists = useStore((s) => s.playlists)
  const items = useStore((s) => s.items)
  const panels = useStore((s) => s.settings?.panels)
  const inheritedAutoLive = useStore((s) => s.settings?.bible.general.autoLiveKinds)
  const server = useStore((s) => s.server)
  const saveSchedule = useStore((s) => s.saveSchedule)
  const refreshTimer = useStore((s) => s.refreshTimer)
  const refreshLibrary = useStore((s) => s.refreshLibrary)
  const refreshServer = useStore((s) => s.refreshServer)
  const goLiveSlide = useStore((s) => s.goLiveSlide)
  const savePanelSizes = useStore((s) => s.savePanelSizes)

  const { push } = useToast()
  const { menu, openUnder } = useMenu()
  const api = window.autosermon

  const sessions = useMemo(() => schedule?.sessions ?? [], [schedule])

  /* --------------------------------------------------------- options */

  const [options, setOptions] = useState<TimerOptions>(() => ({
    autoPlay: timer.autoPlay,
    allowOverrun: timer.allowOverrun,
    useDurations: timer.useDurations,
    triggerOnce: timer.triggerOnce,
    overrunPolicy: timer.overrunPolicy,
    ...readOptions()
  }))

  const setOption = useCallback(<K extends keyof TimerOptions>(key: K, value: TimerOptions[K]): void => {
    setOptions((prev) => {
      const next = { ...prev, [key]: value }
      writeOptions(next)
      return next
    })
  }, [])

  /* ------------------------------------------------------ local state */

  const [compact, setCompact] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Session | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Session | null>(null)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [templateNameOpen, setTemplateNameOpen] = useState(false)
  /*
   * A schedule the operator has asked to delete, and which list they asked
   * from. The record is the same either way — a template *is* a schedule —
   * but "template" and "schedule" are different words to the person reading
   * the dialog, and the wrong one reads like it will delete something else.
   */
  const [pendingDeleteSchedule, setPendingDeleteSchedule] = useState<
    { schedule: Schedule; as: 'template' | 'schedule' } | null
  >(null)
  /** Set while an import is in flight, so the menu can show it is working. */
  const [importing, setImporting] = useState(false)
  /** Peers found by a network scan, awaiting the operator's choice. */
  const [networkPeers, setNetworkPeers] = useState<Array<{ name: string; url: string }> | null>(null)
  const imageGate = useEntitlement('scheduleImporter', 'credits')

  const [fields, setFields] = useState(() => splitDuration(timer.duration))
  const typing = useRef(false)

  useEffect(() => {
    if (!typing.current) setFields(splitDuration(timer.duration))
  }, [timer.duration])

  const remaining = useLiveRemaining(timer.remaining, timer.running, options.allowOverrun)

  const panelIds = useMemo(() => ['controls', 'clock'], [])
  const { initialSizes, onSizes } = useLocalPanelSizes('timer', panels, savePanelSizes, panelIds)

  /* ---------------------------------------------------------- schedule */

  const persist = useCallback(
    async (list: Session[], name?: string): Promise<void> => {
      const base: Schedule =
        schedule ?? {
          id: makeId(),
          name: 'Service schedule',
          sessions: [],
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
      try {
        await saveSchedule({ ...base, name: name ?? base.name, sessions: list, updatedAt: Date.now() })
      } catch (err) {
        push('error', `The schedule could not be saved. ${errText(err)}`)
      }
    },
    [schedule, saveSchedule, push]
  )

  const currentIndex = sessions.findIndex((s) => s.id === timer.currentSessionId)
  const currentSession = currentIndex >= 0 ? sessions[currentIndex] : null
  const nextSession = currentIndex >= 0 ? sessions[currentIndex + 1] ?? null : sessions[0] ?? null

  const triggerArmed = useCallback(
    (s: Session): boolean => s.triggerItemId != null && (!options.triggerOnce || !s.triggered),
    [options.triggerOnce]
  )

  const startSession = useCallback(
    async (s: Session): Promise<void> => {
      const idx = sessions.findIndex((x) => x.id === s.id)
      if (idx < 0) return
      const adjusted = applyAdjustment(sessions, idx, options.overrunPolicy)
      let list = adjusted.sessions
      const fire = s.triggerItemId != null && s.triggerSlideIndex != null && triggerArmed(s)
      if (fire) list = list.map((x) => (x.id === s.id ? { ...x, triggered: true } : x))
      if (adjusted.changed || fire) await persist(list)

      try {
        if (options.useDurations) await api['timer:set']({ duration: s.duration })
        await api['timer:startSession'](s.id)
      } catch (err) {
        push('error', `Could not start “${s.name}”. ${errText(err)}`)
        return
      }
      await refreshTimer()
      if (fire && s.triggerItemId) {
        try {
          await goLiveSlide(s.triggerItemId, s.triggerSlideIndex ?? 0)
        } catch (err) {
          push('warn', `The slide trigger for “${s.name}” did not fire. ${errText(err)}`)
        }
      }
      if (adjusted.changed) push('info', adjusted.message)
    },
    [sessions, options.overrunPolicy, options.useDurations, triggerArmed, persist, api, refreshTimer, goLiveSlide, push]
  )

  /* Auto play: roll straight into the next session when this one runs out. */
  const advanced = useRef<Id | null>(null)
  useEffect(() => {
    if (advanced.current !== timer.currentSessionId) advanced.current = null
  }, [timer.currentSessionId])

  useEffect(() => {
    if (!options.autoPlay || !timer.running || remaining > 0) return
    if (currentIndex < 0 || currentIndex >= sessions.length - 1) return
    if (advanced.current === timer.currentSessionId) return
    advanced.current = timer.currentSessionId
    void startSession(sessions[currentIndex + 1])
  }, [options.autoPlay, timer.running, timer.currentSessionId, remaining, currentIndex, sessions, startSession])

  /* ---------------------------------------------------------- actions */

  const pushDuration = (next: { h: string; m: string; s: string }): void => {
    const duration = clampField(next.h) * 3600 + clampField(next.m) * 60 + clampField(next.s)
    void api['timer:set']({ duration })
      .then(() => refreshTimer())
      .catch((err: unknown) => push('error', `The timer would not accept that duration. ${errText(err)}`))
  }

  const onField = (key: 'h' | 'm' | 's', raw: string): void => {
    typing.current = true
    const next = { ...fields, [key]: raw.replace(/\D/g, '').slice(0, 2) }
    setFields(next)
    pushDuration(next)
  }

  const nudgeField = (key: 'h' | 'm' | 's', by: number): void => {
    const next = { ...fields, [key]: pad(Math.min(59, Math.max(0, clampField(fields[key]) + by))) }
    setFields(next)
    pushDuration(next)
  }

  const blurFields = (): void => {
    typing.current = false
    setFields((f) => ({ h: pad(clampField(f.h)), m: pad(clampField(f.m)), s: pad(clampField(f.s)) }))
  }

  const setMode = (mode: TimerMode): void => {
    void api['timer:set']({ mode })
      .then(() => refreshTimer())
      .catch((err: unknown) => push('error', `Could not switch timer mode. ${errText(err)}`))
  }

  const toggleRun = async (): Promise<void> => {
    try {
      await api[timer.running ? 'timer:pause' : 'timer:start']()
      await refreshTimer()
    } catch (err) {
      push('error', `The timer did not respond. ${errText(err)}`)
    }
  }

  const resetTimer = async (): Promise<void> => {
    try {
      await api['timer:reset']()
      await refreshTimer()
    } catch (err) {
      push('error', `The timer did not respond. ${errText(err)}`)
    }
  }

  const toggleHidden = async (): Promise<void> => {
    try {
      await api['timer:hide'](!timer.hidden)
      await refreshTimer()
    } catch (err) {
      push('error', `The audience display did not respond. ${errText(err)}`)
    }
  }

  const resetTriggers = async (): Promise<void> => {
    try {
      await api['timer:resetTriggers']()
    } catch (err) {
      push('warn', `The main process could not re-arm triggers. ${errText(err)}`)
    }
    if (schedule && sessions.some((s) => s.triggered)) {
      await persist(sessions.map((s) => ({ ...s, triggered: false })))
    }
    push('success', 'Slide triggers re-armed for every session.')
  }

  const loadSchedule = async (sch: Schedule): Promise<void> => {
    try {
      await saveSchedule(sch)
      push('success', `Loaded “${sch.name}”.`)
    } catch (err) {
      push('error', `Could not load that schedule. ${errText(err)}`)
    }
  }

  /**
   * Turns a playlist into a schedule of one session per song.
   *
   * A new schedule, not this one with its contents replaced. It used to write
   * over whatever was loaded, keeping its id and taking the playlist's name —
   * so an operator who picked "1st Service" here, reasonably enough, watched
   * their imported order of service become forty one-minute songs, under the
   * same name, with nothing to undo it.
   */
  const fromPlaylist = async (p: Playlist): Promise<void> => {
    try {
      const built = await api['timer:sessionFromPlaylist'](p.id)
      if (built.length === 0) {
        push('warn', `“${p.name}” has nothing that can become a timed session.`)
        return
      }
      await saveSchedule({
        id: makeId(),
        // Named apart from the playlist so the two never read as one thing in
        // a list of schedules, which is how this was mistaken for a service.
        name: `${p.name} (songs)`,
        sessions: built,
        createdAt: Date.now(),
        updatedAt: Date.now()
      })
      push('success', `Built ${built.length} sessions from “${p.name}”.`)
    } catch (err) {
      push('error', `Could not build a schedule from “${p.name}”. ${errText(err)}`)
    }
  }

  /** Clears the schedule back to an empty one, so a service can be built fresh. */
  const startNewSchedule = async (): Promise<void> => {
    try {
      await persist([], 'New schedule')
      push('success', 'Started a new schedule.')
    } catch (err) {
      push('error', `Could not start a new schedule. ${errText(err)}`)
    }
  }

  /** Imports a .asched / .assvc document the operator picks from disk. */
  const scheduleFromFile = async (): Promise<void> => {
    try {
      const picked = await api['doc:openDialog'](
        [
          { name: 'AutoSermon schedule', extensions: ['asched', 'assvc', 'json'] },
          { name: 'All files', extensions: ['*'] }
        ],
        false
      )
      if (picked.canceled || !picked.paths.length) return

      const result = await api['doc:import'](picked.paths)
      if (!result.ok) {
        push('error', result.error ?? 'That file could not be read as a schedule.')
        return
      }
      await refreshLibrary()
      const madeId = result.created.schedules[0]
      const made = useStore.getState().schedules.find((sch) => sch.id === madeId)
      if (made) {
        await loadSchedule(made)
        return
      }
      push('warn', 'That file imported, but it contained no schedule.')
    } catch (err) {
      push('error', `Could not import that file. ${errText(err)}`)
    }
  }

  /**
   * Reads a photographed or screenshotted run sheet with the vision model.
   * A paper order of service is what most churches actually have on the day.
   */
  const scheduleFromImage = async (): Promise<void> => {
    if (!imageGate.allowed) {
      push('info', imageGate.message)
      return
    }
    try {
      const picked = await api['doc:openDialog'](
        [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
        false
      )
      if (picked.canceled || !picked.paths[0]) return

      setImporting(true)
      const built = await api['ai:scheduleFromImage'](picked.paths[0])
      if (built.length === 0) {
        // The AI service has already toasted the real reason — a file that is
        // not an image, an unreachable provider — so this stays neutral rather
        // than contradicting it with "could not be read from that image".
        push('warn', 'No sessions were added.')
        return
      }
      await persist(built, 'Imported schedule')
      push('success', `Read ${built.length} sessions from the image.`)
    } catch (err) {
      push('error', `Could not read that image. ${errText(err)}`)
    } finally {
      setImporting(false)
    }
  }

  /** Pulls the running schedule from another AutoSermon machine on the LAN. */
  const scheduleFromNetwork = async (): Promise<void> => {
    setImporting(true)
    try {
      const found = await api['server:scan']()
      if (found.length === 0) {
        push('warn', 'No other AutoSermon computers answered on this network.')
        return
      }
      setNetworkPeers(found)
    } catch (err) {
      push('error', `Could not scan the network. ${errText(err)}`)
    } finally {
      setImporting(false)
    }
  }

  /** Fetches and adopts the schedule a chosen peer is serving. */
  const adoptFromPeer = async (peer: { name: string; url: string }): Promise<void> => {
    setNetworkPeers(null)
    setImporting(true)
    try {
      const res = await fetch(`${peer.url.replace(/\/+$/, '')}/api/v1/schedule`)
      if (!res.ok) throw new Error(`That computer answered ${res.status}.`)
      const body = (await res.json()) as { schedule?: Schedule }
      const sessions = body.schedule?.sessions ?? []
      if (!sessions.length) {
        push('warn', `${peer.name} has no schedule loaded.`)
        return
      }
      await persist(sessions, body.schedule?.name ?? peer.name)
      push('success', `Loaded ${sessions.length} sessions from ${peer.name}.`)
    } catch (err) {
      push('error', `Could not read the schedule from ${peer.name}. ${errText(err)}`)
    } finally {
      setImporting(false)
    }
  }

  const saveTemplate = async (name: string): Promise<void> => {
    const copy: Schedule = {
      id: makeId(),
      name,
      sessions: sessions.map((s) => ({ ...s, id: makeId(), triggered: false })),
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    try {
      await saveSchedule(copy)
      // Keep the running order the operator was working on active.
      if (schedule) await saveSchedule(schedule)
      push('success', `Saved “${name}” as a template.`)
    } catch (err) {
      push('error', `Could not save the template. ${errText(err)}`)
    }
  }

  /**
   * Removes a schedule from the library.
   *
   * The same operation whether the operator found it under Templates or under
   * Load schedule: a template is a schedule that has not been loaded. Deleting
   * the one that *is* loaded also empties the Timer, because leaving the
   * screen showing an order of service that no longer exists is how an
   * operator ends up running a service the app cannot save anything back to.
   */
  const deleteSchedule = async (sch: Schedule): Promise<void> => {
    try {
      await api['library:deleteSchedule'](sch.id)
      if (schedule?.id === sch.id) {
        await api['timer:setSchedule']({
          id: makeId(),
          name: 'Service schedule',
          sessions: [],
          createdAt: Date.now(),
          updatedAt: Date.now()
        })
      }
      await refreshLibrary()
      push('success', `Deleted “${sch.name}”.`)
    } catch (err) {
      push('error', `Could not delete that schedule. ${errText(err)}`)
    }
  }

  const copyRemoteLink = async (): Promise<void> => {
    try {
      let status = server
      if (!status.running) {
        status = await api['server:start']()
        await refreshServer()
      }
      const url = status.remoteUrl ?? (status.url ? `${status.url.replace(/\/$/, '')}/remote` : null)
      if (!url) {
        push('error', 'The remote server started but reported no address. Check Settings → Network.')
        return
      }
      await api['system:clipboardWrite'](url)
      push('success', `Remote link copied — ${url}`)
    } catch (err) {
      push('error', `Could not start the remote server. ${errText(err)}`)
    }
  }

  /* Session CRUD */

  const submitSession = (s: Session): void => {
    const exists = sessions.some((x) => x.id === s.id)
    void persist(exists ? sessions.map((x) => (x.id === s.id ? s : x)) : [...sessions, s])
  }

  const duplicateSession = (s: Session): void => {
    const idx = sessions.findIndex((x) => x.id === s.id)
    const copy: Session = { ...s, id: makeId(), name: `${s.name} (copy)`, triggered: false }
    const list = sessions.slice()
    list.splice(idx + 1, 0, copy)
    void persist(list)
  }

  const moveSession = (from: number, to: number): void => {
    const list = sessions.slice()
    const [row] = list.splice(from, 1)
    list.splice(to, 0, row)
    void persist(list)
  }

  /* Compact stage view leaves on Escape. */
  useEffect(() => {
    if (!compact) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setCompact(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [compact])

  /* ------------------------------------------------------- derived UI */

  const overrunning = remaining < 0
  const nearlyUp = remaining <= 30 && timer.running
  const paneBg = timer.running
    ? nearlyUp || overrunning
      ? 'rgba(229,72,77,.06)'
      : 'rgba(70,167,88,.05)'
    : 'var(--bg)'
  const clockColor = timer.hidden
    ? 'var(--fg-ghost)'
    : overrunning || nearlyUp
      ? 'var(--danger)'
      : 'var(--fg)'
  const currentName = currentSession ? currentSession.name : 'No session running'
  const hint = timer.hidden
    ? 'Hidden from audience display'
    : overrunning
      ? 'Overrunning · visible on display'
      : timer.running
        ? 'Running · visible on display'
        : 'Press Start or start a session below'
  const nextLine = nextSession
    ? `Next · ${nextSession.name}${nextSession.start ? ` at ${nextSession.start}` : ''} · ${minutes(nextSession.duration)}`
    : sessions.length
      ? 'Last session of the service'
      : 'No schedule loaded'

  const scheduleMenu = (e: React.MouseEvent): void =>
    openUnder(
      e,
      [
        {
          label: 'Load schedule',
          items: [
            { label: 'Start new schedule', onSelect: () => void startNewSchedule() },
            { label: 'From file…', onSelect: () => void scheduleFromFile() },
            {
              label: imageGate.allowed ? 'From image (AI)' : 'From image (AI) — Standard',
              disabled: importing,
              onSelect: () => void scheduleFromImage()
            },
            { label: 'From network…', disabled: importing, onSelect: () => void scheduleFromNetwork() },
            ...(schedules.length || playlists.length ? [{ sep: true }] : []),
            ...schedules.map((sch) => ({
              label: sch.name,
              checked: sch.id === schedule?.id,
              onSelect: () => void loadSchedule(sch)
            })),
            /*
             * Playlists one level down, because they are not schedules.
             * Listed flat beside them, and named the same by an import that
             * makes both, "From 1st Service" read as another way of loading
             * the first service rather than as a way of replacing it with its
             * own song list.
             */
            ...(playlists.length
              ? [
                  { sep: true },
                  {
                    label: 'Build one from a playlist',
                    items: playlists.map((p) => ({
                      label: p.name,
                      onSelect: () => void fromPlaylist(p)
                    }))
                  }
                ]
              : []),
            /*
             * Deleting is not on the row that loads.
             *
             * These rows are chosen in a hurry on a Sunday morning and a
             * delete beside a load is a delete that eventually happens by
             * accident. It goes to the dialog that already lists every saved
             * order of service with a Load and a Delete beside each — which
             * an operator with two identically named schedules never found,
             * because it was called Templates.
             */
            ...(schedules.length
              ? [{ sep: true }, { label: 'Manage schedules…', onSelect: () => setTemplatesOpen(true) }]
              : [])
          ]
        },
        { label: 'Save as template', onSelect: () => setTemplateNameOpen(true) },
        { label: 'Schedules…', onSelect: () => setTemplatesOpen(true) },
        { label: 'Remote access link', onSelect: () => void copyRemoteLink() },
        { sep: true },
        { label: compact ? 'Exit compact mode' : 'Compact mode', onSelect: () => setCompact((c) => !c) }
      ],
      250
    )

  const dialogs = (
    <>
      {/* Peer picker: a scan can find several machines, so the operator chooses. */}
      <Modal
        open={networkPeers !== null}
        onClose={() => setNetworkPeers(null)}
        width={460}
        title="Load from another computer"
        sub="AutoSermon instances answering on this network."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 4 }}>
          {(networkPeers ?? []).map((peer) => (
            <button
              key={peer.url}
              type="button"
              className={css.peerRow}
              title={`Load the schedule from ${peer.url}`}
              onClick={() => void adoptFromPeer(peer)}
            >
              <span style={{ flex: 1, textAlign: 'left' }}>{peer.name}</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--fg-subtle)' }}>
                {peer.url}
              </span>
            </button>
          ))}
        </div>
      </Modal>

      <SessionDialog
        open={dialogOpen}
        session={editing}
        items={items}
        playlists={playlists}
        inheritedAutoLive={inheritedAutoLive ?? ['verse']}
        onClose={() => {
          setDialogOpen(false)
          setEditing(null)
        }}
        onSubmit={submitSession}
      />
      <TemplatesModal
        open={templatesOpen}
        schedules={schedules}
        activeId={schedule?.id ?? null}
        onClose={() => setTemplatesOpen(false)}
        onLoad={(s) => void loadSchedule(s)}
        onDelete={(s) => setPendingDeleteSchedule({ schedule: s, as: 'template' })}
        onSaveCurrent={() => setTemplateNameOpen(true)}
      />
      <PromptDialog
        open={templateNameOpen}
        title="Save schedule template"
        label="Template name"
        defaultValue={schedule ? `${schedule.name} template` : 'Service schedule'}
        placeholder="Sunday morning"
        confirmLabel="Save template"
        onClose={() => setTemplateNameOpen(false)}
        onSubmit={(name) => void saveTemplate(name)}
      />
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete session"
        danger
        confirmLabel="Delete"
        message={`“${pendingDelete?.name ?? ''}” will be removed from the schedule.`}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void persist(sessions.filter((x) => x.id !== pendingDelete.id))
        }}
      />
      <ConfirmDialog
        open={pendingDeleteSchedule !== null}
        title={pendingDeleteSchedule?.as === 'schedule' ? 'Delete schedule' : 'Delete template'}
        danger
        confirmLabel="Delete"
        message={
          pendingDeleteSchedule?.schedule.id === schedule?.id
            ? `“${pendingDeleteSchedule?.schedule.name ?? ''}” is the order of service that is loaded. Deleting it clears the Timer as well.`
            : `“${pendingDeleteSchedule?.schedule.name ?? ''}” will be deleted from the library. The songs it uses stay where they are.`
        }
        onClose={() => setPendingDeleteSchedule(null)}
        onConfirm={() => {
          if (pendingDeleteSchedule) void deleteSchedule(pendingDeleteSchedule.schedule)
        }}
      />
      {menu}
    </>
  )

  /* ---------------------------------------------------- compact stage */

  if (compact) {
    return (
      <main className={css.screen} data-screen-label="Timer">
        <div className={css.compact} style={{ background: paneBg }}>
          <button
            type="button"
            className={cx(css.hBtn, css.hBtnMuted, css.compactExit)}
            title="Leave compact stage view (Esc)"
            onClick={() => setCompact(false)}
          >
            Exit compact
          </button>
          <div className={css.compactSession}>{currentName}</div>
          <div className={css.compactClock} style={{ color: clockColor }} title="Time remaining">
            {timerDisplay(remaining)}
          </div>
          <div className={css.compactNext}>{nextLine}</div>
        </div>
        {dialogs}
      </main>
    )
  }

  /* ---------------------------------------------------------- render */

  return (
    <main className={css.screen} data-screen-label="Timer">
      <div className={css.header}>
        <span className={css.title}>Timer</span>
        <button type="button" className={css.hBtn} title="Load a saved schedule" onClick={scheduleMenu}>
          Load schedule ▾
        </button>
        <button
          type="button"
          className={css.hBtn}
          title="Save this schedule as a template"
          onClick={() => setTemplateNameOpen(true)}
        >
          Save template
        </button>
        <button
          type="button"
          className={css.hBtn}
          title="Every order of service you have saved: load one, or delete one"
          onClick={() => setTemplatesOpen(true)}
        >
          Schedules
        </button>
        <button
          type="button"
          className={css.hBtn}
          title="Copy a link to control the timer from a phone"
          onClick={() => void copyRemoteLink()}
        >
          Remote link
        </button>
        <button
          type="button"
          className={cx(css.hBtn, css.hBtnMuted)}
          title="Compact stage view"
          onClick={() => setCompact(true)}
        >
          Compact
        </button>
      </div>

      <div className={css.body}>
        <PanelGroup
          id="timer"
          className={css.split}
          style={{ flex: 'none' }}
          panels={[
            { id: 'controls', defaultSize: 420, minSize: 330, maxSize: 640 },
            { id: 'clock', flex: true }
          ]}
          initialSizes={initialSizes}
          onSizes={onSizes}
        >
          <div className={css.controls}>
            <Segmented<TimerMode>
              fill
              value={timer.mode}
              onChange={setMode}
              options={[
                { value: 'countdown', label: 'Countdown', title: 'Count down a duration' },
                { value: 'countto', label: 'Countdown to time', title: 'Count down to a clock time' }
              ]}
            />

            {timer.mode === 'countdown' ? (
              <div className={css.fields}>
                {(['h', 'm', 's'] as const).map((key, i) => (
                  <React.Fragment key={key}>
                    <label className={css.field}>
                      <span className={css.fieldLabel}>
                        {key === 'h' ? 'Hours' : key === 'm' ? 'Minutes' : 'Seconds'}
                      </span>
                      <input
                        className={css.timeInput}
                        inputMode="numeric"
                        value={fields[key]}
                        title={key === 'h' ? 'Hours' : key === 'm' ? 'Minutes' : 'Seconds'}
                        aria-label={key === 'h' ? 'Hours' : key === 'm' ? 'Minutes' : 'Seconds'}
                        onFocus={(e) => {
                          typing.current = true
                          e.currentTarget.select()
                        }}
                        onBlur={blurFields}
                        onChange={(e) => onField(key, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowUp') {
                            e.preventDefault()
                            nudgeField(key, e.shiftKey ? 10 : 1)
                          } else if (e.key === 'ArrowDown') {
                            e.preventDefault()
                            nudgeField(key, e.shiftKey ? -10 : -1)
                          }
                        }}
                      />
                    </label>
                    {i < 2 && <span className={css.sep}>:</span>}
                  </React.Fragment>
                ))}
              </div>
            ) : (
              <div className={css.fields}>
                <label className={css.field}>
                  <span className={css.fieldLabel}>Target time</span>
                  <input
                    type="time"
                    className={css.targetInput}
                    value={timer.targetTime}
                    title="Clock time the countdown should reach zero"
                    aria-label="Target time"
                    onChange={(e) => {
                      const targetTime = e.target.value || '00:00'
                      void api['timer:set']({ targetTime })
                        .then(() => refreshTimer())
                        .catch((err: unknown) =>
                          push('error', `Could not set the target time. ${errText(err)}`)
                        )
                    }}
                  />
                </label>
              </div>
            )}

            {timer.mode === 'countto' && (
              <div className={css.hintLine}>
                Counts down to {timer.targetTime} on this machine&rsquo;s clock.
              </div>
            )}

            <div className={css.actions}>
              <button
                type="button"
                className={css.startBtn}
                title="Start / pause (Shift+S)"
                onClick={() => void toggleRun()}
              >
                {timer.running ? 'Pause' : 'Start'}
              </button>
              <button
                type="button"
                className={css.ghostBtn}
                title="Reset to the entered duration"
                onClick={() => void resetTimer()}
              >
                Reset
              </button>
              <button
                type="button"
                className={cx(css.ghostBtn, css.ghostBtnMuted)}
                title="Toggle timer visibility on the audience display"
                onClick={() => void toggleHidden()}
              >
                {timer.hidden ? 'Show on display' : 'Hide from display'}
              </button>
            </div>
          </div>

          <div className={css.clockPane} style={{ background: paneBg }}>
            <div style={{ minWidth: 0 }}>
              <div className={css.metaLabel}>Current</div>
              <div className={css.metaName}>{currentName}</div>
              <div className={css.metaHint}>{hint}</div>
            </div>
            <div
              className={css.clock}
              style={{ color: clockColor }}
              title={overrunning ? 'Overrun' : 'Time remaining'}
              aria-live="off"
            >
              {timerDisplay(remaining)}
            </div>
          </div>
        </PanelGroup>

        <div className={css.tableWrap}>
          {sessions.length === 0 ? (
            <div className={css.emptyWrap}>
              <Empty dashed>
                <span style={{ color: 'var(--fg-muted)' }}>No sessions in this schedule yet.</span>
                <span>Add them one at a time, or build a running order from a playlist.</span>
                <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                  <Button
                    variant="primary"
                    title="Add a session to the schedule"
                    onClick={() => {
                      setEditing(null)
                      setDialogOpen(true)
                    }}
                  >
                    + Add session
                  </Button>
                  <Button
                    title="Build a schedule from a playlist"
                    disabled={playlists.length === 0}
                    onClick={(e) =>
                      openUnder(
                        e,
                        playlists.map((p) => ({ label: p.name, onSelect: () => void fromPlaylist(p) }))
                      )
                    }
                  >
                    From a playlist ▾
                  </Button>
                </div>
              </Empty>
            </div>
          ) : (
            <ScheduleTable
              sessions={sessions}
              currentSessionId={timer.currentSessionId}
              triggerArmed={triggerArmed}
              onStart={(s) => void startSession(s)}
              onEdit={(s) => {
                setEditing(s)
                setDialogOpen(true)
              }}
              onDuplicate={duplicateSession}
              onDelete={(s) => setPendingDelete(s)}
              onMove={moveSession}
              onMinister={(s, minister) =>
                void persist(
                  sessions.map((x) => (x.id === s.id ? { ...x, minister: minister || undefined } : x))
                )
              }
            />
          )}

          <div className={css.tableActions}>
            <button
              type="button"
              className={css.tableBtn}
              title="Add a session to the schedule"
              onClick={() => {
                setEditing(null)
                setDialogOpen(true)
              }}
            >
              + Add session
            </button>
            <button
              type="button"
              className={css.tableBtnMuted}
              title="Re-arm slide triggers for every session"
              onClick={() => void resetTriggers()}
            >
              Reset triggers
            </button>
          </div>
        </div>

        <div style={{ flex: 1 }} />
      </div>

      <div className={css.footer}>
        <OptionToggle
          label="Auto play"
          title="Roll straight into the next session when this one runs out"
          checked={options.autoPlay}
          onChange={(v) => setOption('autoPlay', v)}
        />
        <OptionToggle
          label="Allow overrun"
          title="Keep counting past zero instead of stopping at 00:00"
          checked={options.allowOverrun}
          onChange={(v) => setOption('allowOverrun', v)}
        />
        <OptionToggle
          label="Use durations"
          title="Starting a session loads its duration into the timer"
          checked={options.useDurations}
          onChange={(v) => setOption('useDurations', v)}
        />
        <OptionToggle
          label="Trigger once"
          title="Each session's slide trigger fires only the first time it starts"
          checked={options.triggerOnce}
          onChange={(v) => setOption('triggerOnce', v)}
        />
        <div style={{ flex: 1 }} />
        <span>Dynamic adjustment</span>
        <Select
          title="How to absorb overruns"
          aria-label="Dynamic adjustment"
          style={{ height: 28 }}
          value={options.overrunPolicy}
          onChange={(e) => setOption('overrunPolicy', e.target.value as OverrunPolicy)}
          options={[
            { value: 'none', label: 'No adjustment' },
            { value: 'compress', label: 'Compress remaining' },
            { value: 'shift', label: 'Shift all' }
          ]}
        />
      </div>

      {dialogs}
    </main>
  )
}
