/**
 * Timer screen — the countdown, the stage clock and the service schedule.
 *
 * The timer itself lives in the main process (so the audience display, the
 * remote and this window all agree); everything here drives it through
 * `timer:*` and renders `store.timer`. The clock interpolates between the
 * state pushes so it never looks like it stutters on stage.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Id, OverrunPolicy, Playlist, Schedule, Session, TimerMode, TimerState } from '@shared/types'
import { makeId } from '@shared/defaults'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { useStore } from '@/store'
import { useShallow } from 'zustand/react/shallow'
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
import { ScheduleReview } from './ScheduleReview'
import { SessionDialog } from './SessionDialog'
import { SCHEDULE_FILE_EXTENSIONS } from '@/lib/scheduleFiles'
import css from './timer.module.css'

/* ------------------------------------------------------------ options */

/**
 * The footer switches. They belong to the main-process timer, which saves
 * them in timer.json and acts on them whichever screen is open; this screen
 * only shows them and sends changes. See `applyBehaviourPatch` in
 * main/services/timer.ts.
 */
type TimerOptionKey = 'autoPlay' | 'allowOverrun' | 'useDurations' | 'triggerOnce' | 'overrunPolicy'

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

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** A picture's file name without its folder or extension, as words: "run-sheet.png" is "run sheet". */
const imageName = (path: string): string => {
  const file = path.split(/[\\/]/).pop() ?? ''
  const words = file.replace(/\.[^.]*$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  return words || 'Imported schedule'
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

/**
 * The clock's digits, ticking on their own.
 *
 * The interpolation redraws four times a second; done at the screen it
 * redrew the whole schedule table with it. Only the digits change.
 */
const LiveRemaining: React.FC = () => {
  const remaining = useStore((s) => s.timer.remaining)
  const running = useStore((s) => s.timer.running)
  const allowOverrun = useStore((s) => s.timer.allowOverrun)
  return <>{timerDisplay(useLiveRemaining(remaining, running, allowOverrun))}</>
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
    footer={
      <>
        <Button onClick={onSaveCurrent}>Save current as template</Button>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </>
    }
  >
    {schedules.length === 0 ? (
      <Empty dashed>
        <span>No saved schedules</span>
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
          <Button size="sm" onClick={() => onLoad(s)}>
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
  /*
   * Everything about the timer but the seconds left: those tick every second,
   * and only the clock (LiveRemaining) and two colour thresholds read them.
   */
  const timer = useStore(
    useShallow((s) => {
      const { remaining: _remaining, ...rest } = s.timer
      return rest
    })
  )
  const overrunning = useStore((s) => s.timer.remaining < 0)
  const nearlyUp = useStore((s) => s.timer.remaining <= 30 && s.timer.running)
  const schedule = useStore((s) => s.schedule)
  const schedules = useStore((s) => s.schedules)
  const playlists = useStore((s) => s.playlists)
  const items = useStore((s) => s.items)
  const panels = useStore((s) => s.settings?.panels)
  const inheritedAutoLive = useStore((s) => s.settings?.bible.general.autoLiveKinds)
  const remotePin = useStore((s) => s.settings?.network.remote?.pin ?? '')
  const server = useStore((s) => s.server)
  const saveSchedule = useStore((s) => s.saveSchedule)
  const refreshTimer = useStore((s) => s.refreshTimer)
  const refreshLibrary = useStore((s) => s.refreshLibrary)
  const refreshServer = useStore((s) => s.refreshServer)
  const savePanelSizes = useStore((s) => s.savePanelSizes)

  const { push } = useToast()
  const { menu, openUnder } = useMenu()
  const api = window.autosermon

  const sessions = useMemo(() => schedule?.sessions ?? [], [schedule])

  /* --------------------------------------------------------- options */

  const setOption = useCallback(
    <K extends TimerOptionKey>(key: K, value: TimerState[K]): void => {
      void api['timer:set']({ [key]: value })
        .then(() => refreshTimer())
        .catch((err: unknown) => push('error', `Could not change the timer setting. ${errText(err)}`))
    },
    [api, refreshTimer, push]
  )

  /* ------------------------------------------------------ local state */

  const [compact, setCompact] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Session | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Session | null>(null)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [templateNameOpen, setTemplateNameOpen] = useState(false)
  const [newScheduleOpen, setNewScheduleOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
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
  /** What was read from a picture, awaiting a name and the operator's yes. */
  const [imageRead, setImageRead] = useState<{ sessions: Session[]; name: string } | null>(null)
  /** Peers found by a network scan, awaiting the operator's choice. */
  const [networkPeers, setNetworkPeers] = useState<Array<{ name: string; url: string }> | null>(null)
  // A church on its own AI key is not spending the plan's credits, as for
  // every other AI feature.
  const imageGate = useAiEntitlement()

  const [fields, setFields] = useState(() => splitDuration(timer.duration))
  const typing = useRef(false)

  useEffect(() => {
    if (!typing.current) setFields(splitDuration(timer.duration))
  }, [timer.duration])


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
    (s: Session): boolean => s.triggerItemId != null && (!timer.triggerOnce || !s.triggered),
    [timer.triggerOnce]
  )

  /*
   * Start on a row.
   *
   * The timer does the rest, the same as for a start from anywhere else:
   * dynamic adjustment, the session's length (its duration, or the time to the
   * next start with Use durations off), and its slide trigger (once, with
   * Trigger once on). This screen used to do those itself, so they happened
   * only here; and auto play was an effect on this screen, so it only ran
   * while the screen was open. The timer rolls into the next session itself.
   */
  const startSession = useCallback(
    async (s: Session): Promise<void> => {
      try {
        await api['timer:startSession'](s.id)
      } catch (err) {
        push('error', `Could not start “${s.name}”. ${errText(err)}`)
        return
      }
      await refreshTimer()
    },
    [api, refreshTimer, push]
  )

  /* ---------------------------------------------------------- actions */

  const pushDuration = (next: { h: string; m: string; s: string }): void => {
    const duration = clampField(next.h) * 3600 + clampField(next.m) * 60 + clampField(next.s)
    void api['timer:set']({ duration })
      .then(() => refreshTimer())
      .catch((err: unknown) => push('error', `Could not set the duration. ${errText(err)}`))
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
      // The timer clears the flags and saves them back to the library.
      await api['timer:resetTriggers']()
      push('success', 'Slide triggers re-armed.')
    } catch (err) {
      push('error', `Could not re-arm triggers. ${errText(err)}`)
    }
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
        push('warn', `“${p.name}” has nothing to schedule.`)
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

  /**
   * A new, empty schedule under the name the operator gives it.
   *
   * A schedule of its own, beside the one that was loaded. It used to be the
   * loaded one emptied and renamed "New schedule" — the same id, so the order
   * of service it held was gone, and the new one could not be named at all.
   */
  const startNewSchedule = async (name: string): Promise<void> => {
    const named = name.trim() || 'New schedule'
    try {
      await saveSchedule({ id: makeId(), name: named, sessions: [], createdAt: Date.now(), updatedAt: Date.now() })
      push('success', `Started “${named}”.`)
    } catch (err) {
      push('error', `Could not start a new schedule. ${errText(err)}`)
    }
  }

  /** The loaded schedule, under another name. */
  const renameSchedule = async (name: string): Promise<void> => {
    const named = name.trim()
    if (!schedule || !named || named === schedule.name) return
    await persist(sessions, named)
  }

  /** Imports a .assched / .assvc document the operator picks from disk. */
  const scheduleFromFile = async (): Promise<void> => {
    try {
      const picked = await api['doc:openDialog'](
        [
          { name: 'AutoSermon schedule', extensions: SCHEDULE_FILE_EXTENSIONS },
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
      push('warn', 'That file contains no schedule.')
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
      // Shown for a yes before anything is saved: a photograph is easy to misread.
      setImageRead({ sessions: built, name: freeName(imageName(picked.paths[0])) })
    } catch (err) {
      push('error', `Could not read that image. ${errText(err)}`)
    } finally {
      setImporting(false)
    }
  }

  /** The name a schedule read from a picture is offered under: the picture's own, unless a schedule has it. */
  const freeName = (base: string): string => {
    const taken = new Set(schedules.map((sch) => sch.name.toLowerCase()))
    if (!taken.has(base.toLowerCase())) return base
    let n = 2
    while (taken.has(`${base} ${n}`.toLowerCase())) n++
    return `${base} ${n}`
  }

  /** Saves what was read from the picture as a schedule of its own and loads it. */
  const adoptFromImage = async (name: string): Promise<void> => {
    if (!imageRead) return
    const now = Date.now()
    const sch: Schedule = {
      id: makeId(),
      name,
      sessions: imageRead.sessions.map((s) => ({ ...s, id: makeId(), triggered: false })),
      createdAt: now,
      updatedAt: now
    }
    setImageRead(null)
    await loadSchedule(sch)
  }

  /** Pulls the running schedule from another AutoSermon machine on the LAN. */
  const scheduleFromNetwork = async (): Promise<void> => {
    setImporting(true)
    try {
      const found = await api['server:scan']()
      if (found.length === 0) {
        push('warn', 'No other AutoSermon computers found on this network.')
        return
      }
      setNetworkPeers(found)
    } catch (err) {
      push('error', `Could not scan the network. ${errText(err)}`)
    } finally {
      setImporting(false)
    }
  }

  /**
   * Fetches and loads the schedule a chosen peer is serving.
   *
   * Through the main process: this page may only connect to this computer, so
   * a fetch from here was refused for every other one. It loads as a schedule
   * of its own rather than over the one open here, like Build one from a
   * playlist; under a new id if this library already has one by that id (every
   * install starts with the same sample schedule).
   */
  const adoptFromPeer = async (peer: { name: string; url: string }): Promise<void> => {
    setNetworkPeers(null)
    setImporting(true)
    try {
      const answer = await api['timer:scheduleFromPeer'](peer.url, peer.name)
      if (answer.error) {
        push('error', answer.error)
        return
      }
      const theirs = answer.schedule
      if (!theirs || theirs.sessions.length === 0) {
        push('warn', `${peer.name} has no schedule loaded.`)
        return
      }
      const taken = schedules.some((sch) => sch.id === theirs.id)
      await saveSchedule({ ...theirs, id: taken ? makeId() : theirs.id, updatedAt: Date.now() })
      push('success', `Loaded “${theirs.name}” from ${peer.name}.`)
    } catch (err) {
      push('error', `Could not read the schedule from ${peer.name}. ${errText(err)}`)
    } finally {
      setImporting(false)
    }
  }

  /** Saves the loaded schedule to a file another computer can open with From file…. */
  const exportSchedule = async (): Promise<void> => {
    if (!schedule) return
    try {
      // The library names the file, shows the save dialog and reports the result.
      await api['doc:export']('schedule', [schedule.id])
    } catch (err) {
      push('error', `Could not export the schedule. ${errText(err)}`)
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
      /*
       * Saved to the library only. Loading the copy would give the timer a
       * schedule whose sessions are all new, so the session running would be
       * dropped, and putting the original back would not bring it back.
       */
      await api['library:saveSchedule'](copy)
      await refreshLibrary(['schedules'])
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
        // And this screen, which kept showing it until something else was loaded.
        useStore.setState({ schedule: null })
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
        push('error', 'No network address found. Check Settings → Network.')
        return
      }
      await api['system:clipboardWrite'](url)
      if (remotePin) push('success', `Remote link copied — ${url}`)
      else push('warn', `Remote link copied. Set a remote PIN in Settings → Network to use it.`)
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
        : 'Not running'
  const nextLine = nextSession
    ? `Next · ${nextSession.name}${nextSession.start ? ` at ${nextSession.start}` : ''} · ${minutes(nextSession.duration)}`
    : sessions.length
      ? 'Last session'
      : 'No schedule loaded'

  const scheduleMenu = (e: React.MouseEvent): void =>
    openUnder(
      e,
      [
        {
          label: 'Load schedule',
          items: [
            { label: 'Start new schedule…', onSelect: () => setNewScheduleOpen(true) },
            { label: 'From file…', onSelect: () => void scheduleFromFile() },
            {
              label: 'From image (AI)',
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
        { label: 'Rename schedule…', disabled: !schedule, onSelect: () => setRenameOpen(true) },
        {
          label: 'Export schedule…',
          disabled: !schedule || sessions.length === 0,
          onSelect: () => void exportSchedule()
        },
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
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 4 }}>
          {(networkPeers ?? []).map((peer) => (
            <button
              key={peer.url}
              type="button"
              className={css.peerRow}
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

      <ScheduleReview
        open={imageRead !== null}
        sessions={imageRead?.sessions ?? []}
        defaultName={imageRead?.name ?? ''}
        onSubmit={(name) => void adoptFromImage(name)}
        onClose={() => setImageRead(null)}
      />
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
        open={newScheduleOpen}
        title="New schedule"
        label="Schedule name"
        defaultValue="New schedule"
        placeholder="Sunday morning"
        confirmLabel="Create"
        onClose={() => setNewScheduleOpen(false)}
        onSubmit={(name) => void startNewSchedule(name)}
      />
      <PromptDialog
        open={renameOpen}
        title="Rename schedule"
        label="Schedule name"
        defaultValue={schedule?.name ?? ''}
        placeholder="Sunday morning"
        confirmLabel="Rename"
        onClose={() => setRenameOpen(false)}
        onSubmit={(name) => void renameSchedule(name)}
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
        title={`Delete “${pendingDelete?.name ?? ''}”?`}
        danger
        confirmLabel="Delete"
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void persist(sessions.filter((x) => x.id !== pendingDelete.id))
        }}
      />
      <ConfirmDialog
        open={pendingDeleteSchedule !== null}
        title={`Delete “${pendingDeleteSchedule?.schedule.name ?? ''}”?`}
        danger
        confirmLabel="Delete"
        message={
          pendingDeleteSchedule?.schedule.id === schedule?.id
            ? 'It is loaded. Deleting it also clears the Timer.'
            : null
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
            title="Exit compact (Esc)"
            onClick={() => setCompact(false)}
          >
            Exit compact
          </button>
          <div className={css.compactSession}>{currentName}</div>
          <div className={css.compactClock} style={{ color: clockColor }} title="Time remaining">
            <LiveRemaining />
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
        <span className={css.title}>
          Timer
          {/* Which schedule is loaded, and a click renames it. */}
          {schedule && (
            <button type="button" className={css.scheduleName} title="Rename schedule" onClick={() => setRenameOpen(true)}>
              {schedule.name}
            </button>
          )}
        </span>
        <button type="button" className={css.hBtn} onClick={scheduleMenu}>
          Load schedule ▾
        </button>
        <button type="button" className={css.hBtn} onClick={() => setTemplateNameOpen(true)}>
          Save template
        </button>
        <button
          type="button"
          className={css.hBtn}
          title="Manage saved schedules"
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
                { value: 'countdown', label: 'Countdown' },
                { value: 'countto', label: 'Countdown to time' }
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
              <LiveRemaining />
            </div>
          </div>
        </PanelGroup>

        <div className={css.tableWrap}>
          {sessions.length === 0 ? (
            <div className={css.emptyWrap}>
              <Empty dashed>
                <span style={{ color: 'var(--fg-muted)' }}>No sessions yet</span>
                <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                  <Button
                    variant="primary"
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
          title="Start the next session when this one ends"
          checked={timer.autoPlay}
          onChange={(v) => setOption('autoPlay', v)}
        />
        <OptionToggle
          label="Allow overrun"
          title="Keep counting past zero"
          checked={timer.allowOverrun}
          onChange={(v) => setOption('allowOverrun', v)}
        />
        <OptionToggle
          label="Use durations"
          title="Time each session by its duration, not the next start time"
          checked={timer.useDurations}
          onChange={(v) => setOption('useDurations', v)}
        />
        <OptionToggle
          label="Trigger once"
          title="Slide triggers fire only the first time"
          checked={timer.triggerOnce}
          onChange={(v) => setOption('triggerOnce', v)}
        />
        <div style={{ flex: 1 }} />
        <span>Dynamic adjustment</span>
        <Select
          title="How later sessions absorb a late start or overrun"
          aria-label="Dynamic adjustment"
          style={{ height: 28 }}
          value={timer.overrunPolicy}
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
