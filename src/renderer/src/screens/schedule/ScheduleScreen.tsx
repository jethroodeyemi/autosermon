/**
 * Schedule: the order of service, as sessions with their times.
 *
 * Making and changing schedules is all this screen does. A schedule runs on
 * one timer, chosen in its header; the timers are made in the Presentation
 * screen's Timer tab. What running a schedule means (whose turn it is, what
 * comes next) is the main process's (main/services/timer.ts), whichever
 * screen is open.
 */
import { tr, trn } from '@shared/i18n'
import React, { useCallback, useMemo, useState } from 'react'
import type { Id, OverrunPolicy, Schedule, Session, TimerState } from '@shared/types'
import { SCHEDULE_VERSION } from '@shared/types'
import { copyName } from '@shared/copy-name'
import { makeId } from '@shared/defaults'
import { SESSION_TIMER_ID, scheduleTimer } from '@shared/timers'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { useStore } from '@/store'
import { useShallow } from 'zustand/react/shallow'
import {
  Button,
  ConfirmDialog,
  Empty,
  Modal,
  PromptDialog,
  Select,
  cx,
  useMenu,
  useToast
} from '@/components/ui'
import { minutes, relativeDate } from '@/lib/format'
import { ScheduleTable } from './ScheduleTable'
import { ScheduleReview } from './ScheduleReview'
import { SessionDialog } from './SessionDialog'
import { SCHEDULE_FILE_EXTENSIONS } from '@/lib/scheduleFiles'
import css from './schedule.module.css'

/* ------------------------------------------------------------ options */

/**
 * The footer switches. They belong to the main process, which saves them in
 * timer.json and acts on them whichever screen is open; this screen only
 * shows them and sends changes. See `applySwitches` in main/services/timer.ts.
 */
type ScheduleOption = 'autoPlay' | 'useDurations' | 'triggerOnce' | 'overrunPolicy'

/* ---------------------------------------------------------- utilities */

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** A picture's file name without its folder or extension, as words: "run-sheet.png" is "run sheet". */
const imageName = (path: string): string => {
  const file = path.split(/[\\/]/).pop() ?? ''
  const words = file.replace(/\.[^.]*$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  return words || tr('Imported schedule')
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
    title={tr('Schedules')}
    footer={
      <>
        <Button onClick={onSaveCurrent}>{tr('Save current as template')}</Button>
        <Button variant="primary" onClick={onClose}>
          {tr('Done')}
        </Button>
      </>
    }
  >
    {schedules.length === 0 ? (
      <Empty dashed>
        <span>{tr('No saved schedules')}</span>
      </Empty>
    ) : (
      schedules.map((s) => (
        <div key={s.id} className={css.tplRow}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className={css.tplName}>
              {s.name}
              {s.id === activeId && (
                <span style={{ color: 'var(--success)', fontSize: 11, marginLeft: 8 }}>{tr('· loaded')}</span>
              )}
            </div>
            <div className={css.tplMeta}>
              {trn(s.sessions.length, '{n} session · {duration} · updated {date}', '{n} sessions · {duration} · updated {date}', {
                duration: minutes(s.sessions.reduce((n, x) => n + x.duration, 0)),
                date: relativeDate(s.updatedAt)
              })}
            </div>
          </div>
          <Button size="sm" onClick={() => onLoad(s)}>
            {tr('Load')}
          </Button>
          <Button
            size="sm"
            icon
            variant="subtle"
            title={tr('Delete {name}', { name: s.name })}
            aria-label={tr('Delete {name}', { name: s.name })}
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

export const ScheduleScreen: React.FC = () => {
  // What it shows of the running schedule, and not the clock, which ticks every second.
  const running = useStore(
    useShallow((s) => ({
      sessionId: s.timer.currentSessionId,
      autoPlay: s.timer.autoPlay,
      useDurations: s.timer.useDurations,
      triggerOnce: s.timer.triggerOnce,
      overrunPolicy: s.timer.overrunPolicy
    }))
  )
  const schedule = useStore((s) => s.schedule)
  const schedules = useStore((s) => s.schedules)
  const playlists = useStore((s) => s.playlists)
  const items = useStore((s) => s.items)
  const timers = useStore((s) => s.timers)
  const churchAutoLive = useStore((s) => s.settings?.bible.general.autoLiveKinds)
  const saveSchedule = useStore((s) => s.saveSchedule)
  const refreshTimer = useStore((s) => s.refreshTimer)
  const refreshLibrary = useStore((s) => s.refreshLibrary)

  const { push } = useToast()
  const { menu, openUnder } = useMenu()
  const api = window.autosermon

  const sessions = useMemo(() => schedule?.sessions ?? [], [schedule])

  /* --------------------------------------------------------- options */

  const setOption = useCallback(
    <K extends ScheduleOption>(key: K, value: TimerState[K]): void => {
      void api['timer:set']({ [key]: value })
        .then(() => refreshTimer())
        .catch((err: unknown) => push('error', tr('Could not change the schedule’s setting. {reason}', { reason: errText(err) })))
    },
    [api, refreshTimer, push]
  )

  /* ------------------------------------------------------ local state */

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

  /* ---------------------------------------------------------- schedule */

  const persist = useCallback(
    async (changes: Partial<Pick<Schedule, 'name' | 'sessions' | 'timerId'>>): Promise<void> => {
      const base: Schedule =
        schedule ?? {
          id: makeId(),
          name: tr('Service schedule'),
          sessions: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          version: SCHEDULE_VERSION
        }
      try {
        await saveSchedule({ ...base, ...changes, updatedAt: Date.now() })
      } catch (err) {
        push('error', tr('The schedule could not be saved. {reason}', { reason: errText(err) }))
      }
    },
    [schedule, saveSchedule, push]
  )

  const triggerArmed = useCallback(
    (s: Session): boolean => s.triggerItemId != null && (!running.triggerOnce || !s.triggered),
    [running.triggerOnce]
  )

  /*
   * Start on a row.
   *
   * The main process does the rest, the same as for a start from anywhere
   * else: dynamic adjustment, the session's length (its duration, or the time
   * to the next start with Use durations off), and its slide trigger (once,
   * with Trigger once on). This screen used to do those itself, so they
   * happened only here; and auto play was an effect on this screen, so it only
   * ran while the screen was open.
   */
  const startSession = useCallback(
    async (s: Session): Promise<void> => {
      try {
        await api['timer:startSession'](s.id)
      } catch (err) {
        push('error', tr('Could not start “{name}”. {reason}', { name: s.name, reason: errText(err) }))
        return
      }
      await refreshTimer()
    },
    [api, refreshTimer, push]
  )

  /* ---------------------------------------------------------- actions */

  const resetTriggers = async (): Promise<void> => {
    try {
      // The main process clears the flags and saves them back to the library.
      await api['timer:resetTriggers']()
      push('success', tr('Slide triggers reset.'))
    } catch (err) {
      push('error', tr('Could not re-arm triggers. {reason}', { reason: errText(err) }))
    }
  }

  const loadSchedule = async (sch: Schedule): Promise<void> => {
    try {
      await saveSchedule(sch)
      push('success', tr('Loaded “{name}”.', { name: sch.name }))
    } catch (err) {
      push('error', tr('Could not load that schedule. {reason}', { reason: errText(err) }))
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
    const named = name.trim() || tr('New schedule')
    try {
      await saveSchedule({ id: makeId(), name: named, sessions: [], createdAt: Date.now(), updatedAt: Date.now(), version: SCHEDULE_VERSION })
      push('success', tr('Started “{name}”.', { name: named }))
    } catch (err) {
      push('error', tr('Could not start a new schedule. {reason}', { reason: errText(err) }))
    }
  }

  /** The loaded schedule, under another name. */
  const renameSchedule = async (name: string): Promise<void> => {
    const named = name.trim()
    if (!schedule || !named || named === schedule.name) return
    await persist({ name: named })
  }

  /** Imports a .assched / .assvc document the operator picks from disk. */
  const scheduleFromFile = async (): Promise<void> => {
    try {
      const picked = await api['doc:openDialog'](
        [
          { name: tr('AutoSermon schedule'), extensions: SCHEDULE_FILE_EXTENSIONS },
          { name: tr('All files'), extensions: ['*'] }
        ],
        false
      )
      if (picked.canceled || !picked.paths.length) return

      const result = await api['doc:import'](picked.paths)
      if (!result.ok) {
        push('error', result.error ?? tr('That file could not be read as a schedule.'))
        return
      }
      // What an import can add, and only the items it made: main's own event brings anything else it touched.
      await refreshLibrary(['items', 'folders', 'playlists', 'schedules', 'themes', 'themeCategories', 'templates', 'trash'], result.created.items)
      const madeId = result.created.schedules[0]
      const made = useStore.getState().schedules.find((sch) => sch.id === madeId)
      if (made) {
        await loadSchedule(made)
        return
      }
      push('warn', tr('That file contains no schedule.'))
    } catch (err) {
      push('error', tr('Could not import that file. {reason}', { reason: errText(err) }))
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
        [{ name: tr('Image'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
        false
      )
      if (picked.canceled || !picked.paths[0]) return

      setImporting(true)
      const built = await api['ai:scheduleFromImage'](picked.paths[0])
      if (built.length === 0) {
        // The AI service has already toasted the real reason — a file that is
        // not an image, an unreachable provider — so this stays neutral rather
        // than contradicting it with "could not be read from that image".
        push('warn', tr('No sessions were added.'))
        return
      }
      // Shown for a yes before anything is saved: a photograph is easy to misread.
      setImageRead({ sessions: built, name: freeName(imageName(picked.paths[0])) })
    } catch (err) {
      push('error', tr('Could not read that image. {reason}', { reason: errText(err) }))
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
      updatedAt: now,
      version: SCHEDULE_VERSION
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
        push('warn', tr('No other AutoSermon computers found on this network.'))
        return
      }
      setNetworkPeers(found)
    } catch (err) {
      push('error', tr('Could not scan the network. {reason}', { reason: errText(err) }))
    } finally {
      setImporting(false)
    }
  }

  /**
   * Fetches and loads the schedule a chosen peer is serving.
   *
   * Through the main process: this page may only connect to this computer, so
   * a fetch from here was refused for every other one. It loads as a schedule
   * of its own rather than over the one open here; under a new id if this
   * library already has one by that id (every install starts with the same
   * sample schedule).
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
        push('warn', tr('{computer} has no schedule loaded.', { computer: peer.name }))
        return
      }
      const taken = schedules.some((sch) => sch.id === theirs.id)
      await saveSchedule({ ...theirs, id: taken ? makeId() : theirs.id, updatedAt: Date.now() })
      push('success', tr('Loaded “{name}” from {computer}.', { name: theirs.name, computer: peer.name }))
    } catch (err) {
      push('error', tr('Could not read the schedule from {computer}. {reason}', { computer: peer.name, reason: errText(err) }))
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
      push('error', tr('Could not export the schedule. {reason}', { reason: errText(err) }))
    }
  }

  const saveTemplate = async (name: string): Promise<void> => {
    const copy: Schedule = {
      ...schedule,
      id: makeId(),
      name,
      sessions: sessions.map((s) => ({ ...s, id: makeId(), triggered: false })),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      version: SCHEDULE_VERSION
    }
    try {
      /*
       * Saved to the library only. Loading the copy would run a schedule whose
       * sessions are all new, so the session running would be dropped, and
       * putting the original back would not bring it back.
       */
      await api['library:saveSchedule'](copy)
      await refreshLibrary(['schedules'])
      push('success', tr('Saved “{name}” as a template.', { name }))
    } catch (err) {
      push('error', tr('Could not save the template. {reason}', { reason: errText(err) }))
    }
  }

  /**
   * Removes a schedule from the library.
   *
   * A template is a schedule that has not been loaded. Deleting
   * the one that *is* loaded leaves none loaded, because leaving the screen
   * showing an order of service that no longer exists is how an operator ends
   * up running a service the app cannot save anything back to.
   */
  const deleteSchedule = async (sch: Schedule): Promise<void> => {
    try {
      await api['library:deleteSchedule'](sch.id)
      if (schedule?.id === sch.id) {
        await api['timer:setSchedule']({
          id: makeId(),
          name: tr('Service schedule'),
          sessions: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          version: SCHEDULE_VERSION
        })
        // And this screen, which kept showing it until something else was loaded.
        useStore.setState({ schedule: null })
      }
      await refreshLibrary(['schedules', 'trash'])
      push('success', tr('Deleted “{name}”.', { name: sch.name }))
    } catch (err) {
      push('error', tr('Could not delete that schedule. {reason}', { reason: errText(err) }))
    }
  }

  /* Session CRUD */

  const submitSession = (s: Session): void => {
    const exists = sessions.some((x) => x.id === s.id)
    void persist({ sessions: exists ? sessions.map((x) => (x.id === s.id ? s : x)) : [...sessions, s] })
  }

  const duplicateSession = (s: Session): void => {
    const idx = sessions.findIndex((x) => x.id === s.id)
    const copy: Session = { ...s, id: makeId(), name: copyName(s.name, sessions.map((x) => x.name)), triggered: false }
    const list = sessions.slice()
    list.splice(idx + 1, 0, copy)
    void persist({ sessions: list })
  }

  const moveSession = (from: number, to: number): void => {
    const list = sessions.slice()
    const [row] = list.splice(from, 1)
    list.splice(to, 0, row)
    void persist({ sessions: list })
  }

  const scheduleMenu = (e: React.MouseEvent): void =>
    openUnder(
      e,
      [
        ...schedules.map((sch) => ({
          label: sch.name,
          checked: sch.id === schedule?.id,
          onSelect: () => void loadSchedule(sch)
        })),
        ...(schedules.length ? [{ sep: true }] : []),
        { label: tr('New schedule…'), onSelect: () => setNewScheduleOpen(true) },
        { label: tr('From file…'), onSelect: () => void scheduleFromFile() },
        { label: tr('From image (AI)…'), disabled: importing, onSelect: () => void scheduleFromImage() },
        { label: tr('From network…'), disabled: importing, onSelect: () => void scheduleFromNetwork() },
        { sep: true },
        { label: tr('Rename…'), disabled: !schedule, onSelect: () => setRenameOpen(true) },
        { label: tr('Save as template…'), disabled: !schedule, onSelect: () => setTemplateNameOpen(true) },
        { label: tr('Export…'), disabled: !schedule || sessions.length === 0, onSelect: () => void exportSchedule() },
        /*
         * Deleting is not on the row that loads.
         *
         * These rows are chosen in a hurry on a Sunday morning and a delete
         * beside a load is a delete that eventually happens by accident. It
         * goes to the dialog that lists every saved order of service with a
         * Load and a Delete beside each.
         */
        { sep: true },
        { label: tr('Manage schedules…'), disabled: schedules.length === 0, onSelect: () => setTemplatesOpen(true) }
      ],
      250
    )

  /** The timer the sessions run on; undefined when they have none. */
  const timer = scheduleTimer(schedule, timers)

  const timerMenu = (e: React.MouseEvent): void =>
    openUnder(
      e,
      [
        ...timers.map((t) => ({
          label: t.name,
          checked: t.id === timer?.id,
          onSelect: () => void persist({ timerId: t.id === SESSION_TIMER_ID ? undefined : t.id })
        })),
        ...(timers.length ? [{ sep: true }] : []),
        { label: tr('None'), checked: schedule?.timerId === null, onSelect: () => void persist({ timerId: null }) }
      ],
      200
    )

  const dialogs = (
    <>
      {/* Peer picker: a scan can find several machines, so the operator chooses. */}
      <Modal
        open={networkPeers !== null}
        onClose={() => setNetworkPeers(null)}
        width={460}
        title={tr('Load from another computer')}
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
        churchAutoLive={churchAutoLive ?? ['verse']}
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
        title={tr('New schedule')}
        label={tr('Schedule name')}
        defaultValue={tr('New schedule')}
        placeholder={tr('Sunday morning')}
        confirmLabel={tr('Create')}
        onClose={() => setNewScheduleOpen(false)}
        onSubmit={(name) => void startNewSchedule(name)}
      />
      <PromptDialog
        open={renameOpen}
        title={tr('Rename schedule')}
        label={tr('Schedule name')}
        defaultValue={schedule?.name ?? ''}
        placeholder={tr('Sunday morning')}
        confirmLabel={tr('Rename')}
        onClose={() => setRenameOpen(false)}
        onSubmit={(name) => void renameSchedule(name)}
      />
      <PromptDialog
        open={templateNameOpen}
        title={tr('Save schedule template')}
        label={tr('Template name')}
        defaultValue={schedule ? tr('{name} template', { name: schedule.name }) : tr('Service schedule')}
        placeholder={tr('Sunday morning')}
        confirmLabel={tr('Save template')}
        onClose={() => setTemplateNameOpen(false)}
        onSubmit={(name) => void saveTemplate(name)}
      />
      <ConfirmDialog
        open={pendingDelete !== null}
        title={tr('Delete “{name}”?', { name: pendingDelete?.name ?? '' })}
        danger
        confirmLabel={tr('Delete')}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void persist({ sessions: sessions.filter((x) => x.id !== pendingDelete.id) })
        }}
      />
      <ConfirmDialog
        open={pendingDeleteSchedule !== null}
        title={tr('Delete “{name}”?', { name: pendingDeleteSchedule?.schedule.name ?? '' })}
        danger
        confirmLabel={tr('Delete')}
        message={
          pendingDeleteSchedule?.schedule.id === schedule?.id
            ? tr('Currently loaded')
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

  /* ---------------------------------------------------------- render */

  return (
    <main className={css.screen} data-screen-label="Schedule">
      <div className={css.header}>
        <span className={css.title}>
          {tr('Schedule')}
          {/* Which schedule is loaded, and a click renames it. */}
          {schedule && (
            <button type="button" className={css.scheduleName} title={tr('Rename schedule')} onClick={() => setRenameOpen(true)}>
              {schedule.name}
            </button>
          )}
        </span>
        {schedule && (
          <button type="button" className={css.hBtn} aria-haspopup="menu" onClick={timerMenu}>
            {tr('Timer: {name}', { name: timer?.name ?? (schedule.timerId === null ? tr('None') : tr('Not available')) })} ▾
          </button>
        )}
        <button type="button" className={css.hBtn} aria-haspopup="menu" onClick={scheduleMenu}>
          {tr('Schedules ▾')}
        </button>
      </div>

      <div className={css.body}>
        <div className={css.tableWrap}>
          {sessions.length === 0 ? (
            <div className={css.emptyWrap}>
              <Empty dashed>
                <span style={{ color: 'var(--fg-muted)' }}>{tr('No sessions yet')}</span>
              </Empty>
            </div>
          ) : (
            <ScheduleTable
              sessions={sessions}
              currentSessionId={running.sessionId}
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
                void persist({
                  sessions: sessions.map((x) => (x.id === s.id ? { ...x, minister: minister || undefined } : x))
                })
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
              {tr('+ Add session')}
            </button>
            <button
              type="button"
              className={css.tableBtnMuted}
              onClick={() => void resetTriggers()}
            >
              {tr('Reset triggers')}
            </button>
          </div>
        </div>

        <div style={{ flex: 1 }} />
      </div>

      <div className={css.footer}>
        <OptionToggle
          label={tr('Auto play')}
          title={tr('Start the next session when this one ends')}
          checked={running.autoPlay}
          onChange={(v) => setOption('autoPlay', v)}
        />
        <OptionToggle
          label={tr('Use durations')}
          title={tr('Time sessions by duration, not start time')}
          checked={running.useDurations}
          onChange={(v) => setOption('useDurations', v)}
        />
        <OptionToggle
          label={tr('Trigger once')}
          title={tr('Slide triggers run only once')}
          checked={running.triggerOnce}
          onChange={(v) => setOption('triggerOnce', v)}
        />
        <div style={{ flex: 1 }} />
        <span>{tr('Dynamic adjustment')}</span>
        <Select
          title={tr('When a session starts late or overruns')}
          aria-label={tr('Dynamic adjustment')}
          style={{ height: 28 }}
          value={running.overrunPolicy}
          onChange={(e) => setOption('overrunPolicy', e.target.value as OverrunPolicy)}
          options={[
            { value: 'none', label: tr('No adjustment') },
            { value: 'compress', label: tr('Compress remaining') },
            { value: 'shift', label: tr('Shift all') }
          ]}
        />
      </div>

      {dialogs}
    </main>
  )
}
