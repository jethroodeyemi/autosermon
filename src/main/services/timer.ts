/**
 * Service timer.
 *
 * One `setInterval` drives the whole clock, but the remaining time is always
 * derived from wall-clock deltas (`Date.now()`), so a throttled or briefly
 * blocked main process cannot make the countdown drift or stall.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ServiceContext, ServiceModule } from '../context'
import type { Id, Schedule, Session, TimerMode, TimerState } from '../../shared/types'
import { makeId } from '../../shared/defaults'

/** Tick faster than 1Hz so the visible second flips on time; emit at 1Hz. */
const TICK_MS = 250
const DEFAULT_DURATION = 300
/** Compression never shrinks a session below this. */
const MIN_SESSION = 30
const SAVE_DEBOUNCE_MS = 400

let ctx: ServiceContext | null = null
let ticker: ReturnType<typeof setInterval> | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null

let schedule: Schedule | null = null

/** Seconds remaining while paused/stopped — authoritative when `running` is false. */
let frozen = DEFAULT_DURATION
/** Wall-clock ms at which the current run started. */
let startedAt = 0
/** Seconds remaining at `startedAt` (countdown mode). */
let baseRemaining = DEFAULT_DURATION
/** Wall-clock ms the 'countto' target resolves to; cached so it cannot roll mid-run. */
let targetAt = 0
let lastShown = Number.NaN

const config = {
  mode: 'countdown' as TimerMode,
  duration: DEFAULT_DURATION,
  targetTime: '11:00',
  hidden: false,
  currentSessionId: null as Id | null,
  autoPlay: false,
  allowOverrun: true,
  useDurations: true,
  triggerOnce: true,
  overrunPolicy: 'none' as TimerState['overrunPolicy']
}

let running = false

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/* ------------------------------------------------------------ time maths */

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n))

/** "9:5" / "09:05" -> "09:05"; anything unparseable falls back to the next hour. */
const normalizeTime = (value: string): string => {
  const m = /^\s*(\d{1,2})\s*[:.]\s*(\d{1,2})\s*$/.exec(value)
  if (!m) return config.targetTime
  return `${pad2(clamp(Number(m[1]), 0, 23))}:${pad2(clamp(Number(m[2]), 0, 59))}`
}

/** Resolve "HH:MM" against today, rolling into tomorrow when already past. */
const resolveTarget = (value: string): number => {
  const now = new Date()
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(normalizeTime(value))
  const h = m ? clamp(Number(m[1]), 0, 23) : now.getHours()
  const min = m ? clamp(Number(m[2]), 0, 59) : now.getMinutes()
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, min, 0, 0)
  if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1)
  return t.getTime()
}

const minutesOfDay = (value: string): number | null => {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(normalizeTime(value))
  if (!m) return null
  return clamp(Number(m[1]), 0, 23) * 60 + clamp(Number(m[2]), 0, 59)
}

const fromMinutesOfDay = (minutes: number): string => {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`
}

const clockOf = (epoch: number): string => {
  const d = new Date(epoch)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** "HH:MM" as an epoch on today's date, without rolling into tomorrow. */
const todayAt = (value: string): number | null => {
  const mins = minutesOfDay(value)
  if (mins === null) return null
  const d = new Date()
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0)
  return d.getTime()
}

/** Live remaining seconds, computed from the wall clock so it cannot drift. */
const liveRemaining = (): number => {
  if (!running) return frozen
  if (config.mode === 'countto') return (targetAt - Date.now()) / 1000
  return baseRemaining - (Date.now() - startedAt) / 1000
}

/** Whole seconds as the audience should read them. */
const displaySeconds = (r: number): number => (r >= 0 ? Math.ceil(r) : Math.trunc(r))

/* ------------------------------------------------------------ state I/O */

const snapshotState = (): TimerState => ({
  mode: config.mode,
  running,
  remaining: displaySeconds(liveRemaining()),
  duration: config.duration,
  targetTime: config.targetTime,
  hidden: config.hidden,
  currentSessionId: config.currentSessionId,
  currentSessionName: schedule?.sessions.find((s) => s.id === config.currentSessionId)?.name ?? null,
  autoPlay: config.autoPlay,
  allowOverrun: config.allowOverrun,
  useDurations: config.useDurations,
  triggerOnce: config.triggerOnce,
  overrunPolicy: config.overrunPolicy
})

const publish = (): void => {
  if (!ctx) return
  const next = snapshotState()
  lastShown = next.remaining
  ctx.emit({ type: 'timer:state', state: next })
  ctx.services.server?.broadcast('timer', next)
}

/* ---------------------------------------------------------- persistence */

const stateFile = (): string => join(ctx?.paths.root ?? '.', 'timer.json')

const save = async (): Promise<void> => {
  if (!ctx) return
  const file = stateFile()
  const tmp = `${file}.tmp`
  const payload = { ...config, schedule }
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8')
    await rename(tmp, file)
  } catch (err) {
    ctx.toast('warn', `Could not save the timer settings: ${errorText(err)}`)
  }
}

const persist = (): void => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    void save()
  }, SAVE_DEBOUNCE_MS)
}

const isSchedule = (value: unknown): value is Schedule => {
  if (!value || typeof value !== 'object') return false
  const s = value as Record<string, unknown>
  return typeof s.id === 'string' && Array.isArray(s.sessions)
}

const load = async (): Promise<void> => {
  if (!ctx) return
  try {
    const raw = await readFile(stateFile(), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return
    const p = parsed as Record<string, unknown>
    if (p.mode === 'countdown' || p.mode === 'countto') config.mode = p.mode
    if (typeof p.duration === 'number' && Number.isFinite(p.duration)) {
      config.duration = Math.max(0, Math.round(p.duration))
    }
    if (typeof p.targetTime === 'string') config.targetTime = normalizeTime(p.targetTime)
    if (typeof p.autoPlay === 'boolean') config.autoPlay = p.autoPlay
    if (typeof p.allowOverrun === 'boolean') config.allowOverrun = p.allowOverrun
    if (typeof p.useDurations === 'boolean') config.useDurations = p.useDurations
    if (typeof p.triggerOnce === 'boolean') config.triggerOnce = p.triggerOnce
    if (p.overrunPolicy === 'none' || p.overrunPolicy === 'compress' || p.overrunPolicy === 'shift') {
      config.overrunPolicy = p.overrunPolicy
    }
    if (isSchedule(p.schedule)) schedule = p.schedule
    if (typeof p.currentSessionId === 'string') {
      const exists = schedule?.sessions.some((s) => s.id === p.currentSessionId)
      config.currentSessionId = exists ? p.currentSessionId : null
    }
    frozen = config.mode === 'countto' ? (resolveTarget(config.targetTime) - Date.now()) / 1000 : config.duration
  } catch {
    // No saved timer yet — the defaults above are the first-run state.
  }
}

/**
 * `TimerState` carries behaviour flags (autoPlay, allowOverrun, useDurations,
 * triggerOnce, overrunPolicy) that no IPC key sets on its own, so `timer:set`
 * accepts them as extra fields alongside its declared patch. Unknown fields are
 * ignored, which keeps the declared signature honest.
 */
const applyBehaviourPatch = (patch: unknown): void => {
  if (!patch || typeof patch !== 'object') return
  const p = patch as Record<string, unknown>
  if (typeof p.autoPlay === 'boolean') config.autoPlay = p.autoPlay
  if (typeof p.allowOverrun === 'boolean') config.allowOverrun = p.allowOverrun
  if (typeof p.useDurations === 'boolean') config.useDurations = p.useDurations
  if (typeof p.triggerOnce === 'boolean') config.triggerOnce = p.triggerOnce
  if (typeof p.hidden === 'boolean') config.hidden = p.hidden
  if (p.overrunPolicy === 'none' || p.overrunPolicy === 'compress' || p.overrunPolicy === 'shift') {
    config.overrunPolicy = p.overrunPolicy
  }
}

/* -------------------------------------------------------------- sessions */

const sessions = (): Session[] => schedule?.sessions ?? []

const indexOfCurrent = (): number => {
  if (!config.currentSessionId) return -1
  return sessions().findIndex((s) => s.id === config.currentSessionId)
}

/**
 * How long a session should run. With `useDurations` off we prefer the gap
 * between this session's start and the next one's.
 */
const sessionDuration = (index: number): number => {
  const list = sessions()
  const s = list[index]
  if (!s) return config.duration || DEFAULT_DURATION
  const fallback = s.duration > 0 ? s.duration : DEFAULT_DURATION
  if (config.useDurations || !s.start) return fallback
  const next = list[index + 1]
  if (!next?.start) return fallback
  const from = minutesOfDay(s.start)
  const to = minutesOfDay(next.start)
  if (from === null || to === null) return fallback
  const gap = (to - from + 1440) % 1440
  return gap > 0 ? gap * 60 : fallback
}

/** The next session to run: the first untriggered one after the current index. */
const nextSession = (): Session | null => {
  const list = sessions()
  const from = indexOfCurrent() + 1
  for (let i = from; i < list.length; i++) if (!list[i].triggered) return list[i]
  return list[from] ?? null
}

/** Push the item bound to a session onto the program output. */
const fireTrigger = (session: Session): void => {
  if (!ctx || !session.triggerItemId) return
  /*
   * Not while the app is running the service by ear.
   *
   * A trigger puts a segment's first slide up the moment the segment starts,
   * which is right when a person is driving: they moved the service, so they
   * meant it. The director moves the service on evidence, and it decides what
   * goes on the screens from what it hears — so a trigger firing behind it puts
   * up a slide it does not know about and therefore never takes down. Over a
   * recorded service the thanksgiving's first song appeared ten minutes early
   * and sat through the end of the sermon, because the director's own
   * idle-clear only knows about slides the director chose.
   */
  if (ctx.services.director?.enabled()) return
  const item = ctx.services.library?.getItem(session.triggerItemId)
  if (!item) {
    ctx.toast('warn', `“${session.name}” is linked to an item that no longer exists.`)
    return
  }
  const order =
    item.arrangement && item.arrangement.length > 0
      ? item.arrangement
          .map((id) => item.slides.find((s) => s.id === id))
          .filter((s): s is NonNullable<typeof s> => Boolean(s))
      : item.slides
  if (order.length === 0) return
  const index = clamp(session.triggerSlideIndex ?? 0, 0, order.length - 1)
  const slide = order[index]
  if (!slide) return
  ctx.services.program?.show({ type: 'slide', itemId: item.id, slideIndex: index, slide })
}

/**
 * Absorb an overrun into the sessions that have not run yet.
 * `compress` shrinks their durations proportionally and re-flows the start
 * times from now; `shift` simply pushes every later start back.
 */
const applyOverrunPolicy = (overrun: number): void => {
  if (!schedule || config.overrunPolicy === 'none' || overrun < 1) return
  const list = schedule.sessions
  const from = indexOfCurrent() + 1
  const later = list.slice(from).filter((s) => !s.triggered)
  if (later.length === 0) return

  if (config.overrunPolicy === 'compress') {
    const total = later.reduce((sum, s) => sum + Math.max(0, s.duration), 0)
    if (total <= 0) return
    const floor = later.length * MIN_SESSION
    const target = Math.max(floor, total - overrun)
    const factor = target / total
    for (const s of later) s.duration = Math.max(MIN_SESSION, Math.round(s.duration * factor))
    // Re-flow start times from now so the printed schedule matches reality.
    let clock = Date.now()
    for (let i = from; i < list.length; i++) {
      const s = list[i]
      if (s.triggered) continue
      if (s.start) s.start = clockOf(clock)
      clock += Math.max(0, s.duration) * 1000
    }
  } else {
    const shift = Math.round(overrun / 60)
    if (shift <= 0) return
    for (const s of later) {
      if (!s.start) continue
      const mins = minutesOfDay(s.start)
      if (mins === null) continue
      s.start = fromMinutesOfDay(mins + shift)
    }
  }
  schedule.updatedAt = Date.now()
  persist()

  /*
   * Put the adjustment back where the operator reads it.
   *
   * `persist()` writes timer.json, which nothing else reads. The running
   * order the operator sees is the library's copy, and the renderer pushes
   * that copy into the timer on every edit — so an adjustment that lived only
   * inside the timer was both invisible and certain to be overwritten by the
   * next keystroke. That is the whole point of dynamic adjustment: the printed
   * order has to match what is actually happening.
   */
  const adjusted = schedule
  void ctx?.services.library?.saveSchedule({ ...adjusted, sessions: adjusted.sessions.map((s) => ({ ...s })) })
    .catch((err) => {
      ctx?.toast('warn', `Could not save the adjusted running order: ${errorText(err)}`)
    })
}

const stopAtZero = (): void => {
  running = false
  frozen = 0
  publish()
  persist()
}

const startSession = (sessionId: Id, elapsedSeconds = 0): void => {
  const list = sessions()
  const index = list.findIndex((s) => s.id === sessionId)
  const session = list[index]
  if (!session) {
    ctx?.toast('warn', 'That schedule session no longer exists.')
    return
  }
  const wasTriggered = session.triggered
  session.triggered = true
  config.currentSessionId = session.id
  config.mode = 'countdown'
  config.duration = sessionDuration(index)
  frozen = config.duration
  // Started late: the time already gone is gone, but never the whole item —
  // a countdown that opens on zero is a countdown nobody can read.
  const gone = Math.min(Math.max(elapsedSeconds, 0), Math.max(config.duration - 30, 0))
  baseRemaining = config.duration - gone
  startedAt = Date.now()
  running = true
  if (schedule) schedule.updatedAt = Date.now()

  if (session.triggerItemId && (!config.triggerOnce || !wasTriggered)) fireTrigger(session)
  /*
   * And a session that triggers nothing takes down what the last one put up.
   *
   * A trigger shows its slide with no hold, which is right — an operator moved
   * the service, so they meant it — but nothing here ever took one down again.
   * On the running order the importer builds, only the sessions that own songs
   * get a trigger: Praise, then Prayer, then the sermon, then Thanksgiving. So
   * the opening song's first slide went up and stayed on the projector, the
   * stage screen and the livestream through the prayer and the whole sermon,
   * and the closing song's sat through the benediction and past the end of the
   * service. With `autoPlay` on, nobody had to touch anything for that to
   * happen.
   *
   * The director's own segment entry has always cleared; this is the same
   * thing for the churches running the timer without it.
   */
  if (!session.triggerItemId) ctx?.services.program?.clearSlide()

  publish()
  persist()
}

/** Move to the next session, first absorbing whatever overrun just happened. */
const advance = (overrun: number): void => {
  applyOverrunPolicy(Math.max(0, overrun))
  const next = nextSession()
  if (!next) {
    stopAtZero()
    ctx?.toast('info', 'End of the schedule — no session left to run.')
    return
  }
  startSession(next.id)
}

/* ------------------------------------------------------------------ tick */

const tick = (): void => {
  if (!running) return
  const remaining = liveRemaining()
  if (remaining <= 0) {
    // autoPlay takes precedence: an ending session rolls straight into the next.
    if (config.autoPlay && config.currentSessionId !== null && nextSession()) {
      advance(-remaining)
      return
    }
    if (!config.allowOverrun) {
      stopAtZero()
      return
    }
  }
  const shown = displaySeconds(liveRemaining())
  if (shown !== lastShown) publish()
}

/* --------------------------------------------------------------- module */

const buildSessionsFromPlaylist = async (playlistId: Id): Promise<Session[]> => {
  if (!ctx) return []
  const library = ctx.services.library
  if (!library) {
    ctx.toast('error', 'The library is not available yet.')
    return []
  }
  try {
    const snap = await library.snapshot()
    const playlist = snap.playlists.find((p) => p.id === playlistId)
    if (!playlist) {
      ctx.toast('warn', 'That service plan could not be found.')
      return []
    }
    // Chain the start times from the schedule's own start, or from the next
    // round five minutes from now.
    const first = schedule?.sessions.find((s) => s.start)?.start
    let clock = (first ? todayAt(first) : null) ?? Math.ceil(Date.now() / 300000) * 300000
    const out: Session[] = []
    for (const id of playlist.itemIds) {
      const item = snap.items.find((i) => i.id === id) ?? library.getItem(id)
      if (!item) continue
      const slideCount =
        item.arrangement && item.arrangement.length > 0 ? item.arrangement.length : item.slides.length
      const duration = slideCount > 0 ? Math.max(60, slideCount * 20) : DEFAULT_DURATION
      out.push({
        id: makeId(),
        name: item.name,
        start: clockOf(clock),
        duration,
        minister: '',
        triggerItemId: item.id,
        triggerSlideIndex: 0,
        triggered: false
      })
      clock += duration * 1000
    }
    return out
  } catch (err) {
    ctx.toast('error', `Could not build a schedule from that plan: ${errorText(err)}`)
    return []
  }
}

const mod: ServiceModule = {
  name: 'timer',

  async register(context: ServiceContext): Promise<void> {
    ctx = context

    context.handle('timer:set', async (patch) => {
      if (patch.mode === 'countdown' || patch.mode === 'countto') config.mode = patch.mode
      if (typeof patch.duration === 'number' && Number.isFinite(patch.duration)) {
        config.duration = Math.max(0, Math.round(patch.duration))
      }
      if (typeof patch.targetTime === 'string') config.targetTime = normalizeTime(patch.targetTime)
      // The behaviour flags in TimerState have no IPC key of their own, so
      // `timer:set` also accepts them as extra fields on the same patch.
      applyBehaviourPatch(patch)

      if (config.mode === 'countto') {
        targetAt = resolveTarget(config.targetTime)
        if (!running) frozen = (targetAt - Date.now()) / 1000
      } else if (running) {
        // Re-arm an already-running countdown against the new duration.
        baseRemaining = config.duration
        startedAt = Date.now()
      } else {
        frozen = config.duration
      }
      publish()
      persist()
      return snapshotState()
    })

    context.handle('timer:start', async () => {
      if (running) return
      if (config.mode === 'countto') {
        targetAt = resolveTarget(config.targetTime)
      } else {
        if (frozen <= 0) frozen = config.duration
        baseRemaining = frozen
        startedAt = Date.now()
      }
      running = true
      publish()
    })

    context.handle('timer:pause', async () => {
      if (!running) return
      frozen = liveRemaining()
      running = false
      publish()
    })

    context.handle('timer:reset', async () => {
      running = false
      if (config.mode === 'countto') {
        targetAt = resolveTarget(config.targetTime)
        frozen = (targetAt - Date.now()) / 1000
      } else {
        frozen = config.duration
      }
      publish()
    })

    context.handle('timer:hide', async (hidden) => {
      config.hidden = hidden
      publish()
      persist()
    })

    context.handle('timer:startSession', async (sessionId) => {
      /*
       * While a service is running, Start on a row is the operator moving the
       * service, the same as choosing the item in the header — and the
       * director starts this timer when it enters the item. Only restarting the
       * countdown left the two disagreeing about where the service was.
       */
      if (context.services.director?.goToSession(sessionId)) return
      startSession(sessionId)
    })

    context.handle('timer:next', async () => {
      const overrun = Math.max(0, -liveRemaining())
      advance(overrun)
    })

    context.handle('timer:setSchedule', async (next) => {
      schedule = structuredClone(next)
      if (config.currentSessionId && !schedule.sessions.some((s) => s.id === config.currentSessionId)) {
        config.currentSessionId = null
      }
      publish()
      persist()
    })

    context.handle('timer:resetTriggers', async () => {
      if (schedule) {
        for (const s of schedule.sessions) s.triggered = false
        schedule.updatedAt = Date.now()
      }
      config.currentSessionId = null
      publish()
      persist()
    })

    context.handle('timer:state', async () => snapshotState())

    context.handle('timer:sessionFromPlaylist', async (playlistId) => buildSessionsFromPlaylist(playlistId))

    context.services.timer = {
      state: snapshotState,
      startSession,
      /*
       * The name of the schedule item that is running, for anything that has
       * to label what was happening — the recorder puts it in the filename.
       */
      currentSessionName: () =>
        schedule?.sessions.find((s) => s.id === config.currentSessionId)?.name ?? null,
      /*
       * The order of service the operator has loaded.
       *
       * This screen is where a church chooses which service it is running, so
       * it is the answer to "which one" for anything that has to know —
       * rather than making them say it twice.
       */
      scheduleId: () => schedule?.id ?? null
    }

    await load()
    if (config.mode === 'countto') targetAt = resolveTarget(config.targetTime)
    lastShown = displaySeconds(liveRemaining())
    ticker = setInterval(tick, TICK_MS)
  },

  async ready(): Promise<void> {
    // The library owns schedules; the timer only ever saw one if a previous
    // session had persisted it or the renderer pushed one. On a fresh profile
    // that left `timer:startSession` unable to find the seeded schedule.
    if (!schedule) {
      try {
        const snapshot = await ctx?.services.library?.snapshot()
        const first = snapshot?.schedules[0]
        if (first) schedule = structuredClone(first)
      } catch {
        // A library that cannot be read leaves the timer scheduleless, which is
        // exactly the state it was already in.
      }
    }
    publish()
  },

  async dispose(): Promise<void> {
    if (ticker) clearInterval(ticker)
    ticker = null
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    running = false
    await save()
    ctx = null
  }
}

export default mod
