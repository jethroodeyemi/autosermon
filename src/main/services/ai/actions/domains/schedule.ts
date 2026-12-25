/**
 * The Schedule screen: schedules (orders of service), the timer each runs on
 * and their sessions with durations, start times and slide triggers, the
 * schedule's switches, and running a service through the header's Run
 * service. The timers themselves are domains/timers.ts.
 */
import { tr, trn } from '../../../../../shared/i18n'
import { copyName } from '@shared/copy-name'
import { makeId } from '@shared/defaults'
import { SESSION_TIMER_ID, scheduleTimer } from '@shared/timers'
import { AUTO_LIVE_KINDS, SCHEDULE_VERSION, SEGMENT_KINDS, segmentKind } from '@shared/types'
import type { AutoLiveKind, Schedule, SegmentKind, Session } from '@shared/types'
import { normalizeClock } from '../../slides'
import { andList, clone, effect, fieldChanges, link, q, remember } from '../helpers'
import * as R from '../resolve'
import { anyObject, bool, id, int, list, nullable, object, oneOf, opt, str } from '../schema'
import { slideWords } from '../build'
import { saidStart, saidTrigger } from '../said'
import { ActionError, NeedsAnswer, type ActionEnv, type ActionSpec, type OperatorQuestion } from '../types'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const SESSION_KEYS = ['id', 'name', 'minutes', 'seconds', 'durationMinutes', 'start', 'kind', 'minister', 'notes', 'trigger', 'playlistId', 'presentationId', 'autoLive']

const scheduleLink = (scheduleId?: string) => link(tr('Schedule'), { kind: 'schedule', ...(scheduleId ? { id: scheduleId } : {}) })

/** A session from a description, laid over the one it replaces when there is one. */
const buildSession = async (spec: unknown, env: ActionEnv, current: Session | null, path: string): Promise<Session> => {
  if (!isRecord(spec)) throw new ActionError(`${path} must be an object: {name, minutes, start?, kind?, trigger?…}.`)
  const unknown = Object.keys(spec).filter((k) => !SESSION_KEYS.includes(k))
  if (unknown.length) throw new ActionError(`${path} has ${unknown.join(', ')}; a session takes: ${SESSION_KEYS.join(', ')}.`)
  const s: Session = current
    ? clone(current)
    : { id: makeId(), name: '', duration: 300, triggerItemId: null, triggerSlideIndex: null, triggered: false }
  if (typeof spec.name === 'string' && spec.name.trim()) s.name = spec.name.trim()
  if (!s.name) throw new ActionError(`${path}.name is required.`)
  const minutes = spec.minutes ?? spec.durationMinutes
  if (minutes !== undefined) {
    const n = Number(minutes)
    if (!Number.isFinite(n) || n <= 0) throw new ActionError(`${path}.minutes must be a number above 0.`)
    s.duration = Math.round(n * 60)
  } else if (spec.seconds !== undefined) {
    const n = Number(spec.seconds)
    if (!Number.isFinite(n) || n <= 0) throw new ActionError(`${path}.seconds must be a number above 0.`)
    s.duration = Math.round(n)
  }
  if (spec.start !== undefined) {
    if (spec.start === null || spec.start === '') delete s.start
    else {
      const clock = normalizeClock(String(spec.start))
      if (!clock) throw new ActionError(`${path}.start must be a time like "10:30" (24-hour) or "10:30 AM".`)
      s.start = clock
    }
  }
  if (spec.kind !== undefined) {
    if (!(SEGMENT_KINDS as readonly unknown[]).includes(spec.kind)) throw new ActionError(`${path}.kind must be one of ${SEGMENT_KINDS.join(', ')}.`)
    s.kind = spec.kind as SegmentKind
  } else if (!current || (spec.name !== undefined && !current.kind)) s.kind = segmentKind(s.name)
  if (typeof spec.minister === 'string') s.minister = spec.minister
  if (typeof spec.notes === 'string') s.notes = spec.notes
  if (spec.trigger !== undefined) {
    if (spec.trigger === null) {
      s.triggerItemId = null
      s.triggerSlideIndex = null
    } else {
      if (!isRecord(spec.trigger)) throw new ActionError(`${path}.trigger must be {itemId, slide} or null.`)
      const item = await R.item(env, spec.trigger.itemId)
      const slide = R.slideIndex(item, spec.trigger.slide ?? 0)
      // A new target is armed again, as the session dialog does.
      if (s.triggerItemId !== item.id || s.triggerSlideIndex !== slide) s.triggered = false
      s.triggerItemId = item.id
      s.triggerSlideIndex = slide
    }
  }
  // One link a session, as in the session dialog: naming one lets go of the other.
  if (spec.playlistId && spec.presentationId) throw new ActionError(`${path} has a playlistId and a presentationId; a session is linked to one or the other.`)
  if (spec.playlistId !== undefined) {
    s.playlistId = spec.playlistId ? (await R.playlist(env, spec.playlistId)).id : null
    if (s.playlistId) s.presentationId = null
  }
  if (spec.presentationId !== undefined) {
    s.presentationId = spec.presentationId ? (await R.item(env, spec.presentationId)).id : null
    if (s.presentationId) s.playlistId = null
  }
  if (spec.autoLive !== undefined) {
    if (spec.autoLive === null) delete s.autoLive
    else {
      const kinds = (Array.isArray(spec.autoLive) ? spec.autoLive : [spec.autoLive]).map(String)
      const bad = kinds.filter((k) => !AUTO_LIVE_KINDS.some((x) => x.kind === k))
      if (bad.length) throw new ActionError(`${path}.autoLive takes ${AUTO_LIVE_KINDS.map((x) => x.kind).join(', ')}; not ${bad.join(', ')}.`)
      s.autoLive = kinds as AutoLiveKind[]
    }
  }
  return s
}

/** A schedule on the timer `ref` names, null being none; as it was when nothing is said of it. */
const onTimer = async (env: ActionEnv, schedule: Schedule, ref: unknown): Promise<Schedule> => {
  if (ref === undefined) return schedule
  const { timerId: _was, ...rest } = schedule
  const timerId = ref ? (await R.timer(env, ref)).id : null
  // The Session timer goes without saying (Schedule.timerId).
  return timerId === SESSION_TIMER_ID ? rest : { ...rest, timerId }
}

/** The schedule an action names, or the one loaded. */
const scheduleOf = async (env: ActionEnv, ref: unknown): Promise<Schedule> => {
  if (ref) return R.schedule(env, ref)
  const loaded = env.ctx.services.timer?.scheduleId()
  if (loaded) {
    const found = (await R.schedules(env)).find((s) => s.id === loaded)
    if (found) return clone(found)
  }
  throw new ActionError('No schedule is loaded; give scheduleId (read scope "schedules").')
}

/** Saves a schedule, and loads it when it is the loaded one or `load` says so. */
const saveSchedule = async (env: ActionEnv, next: Schedule, before: Schedule | null, load: boolean): Promise<{ saved: Schedule; loaded: boolean }> => {
  remember(env, 'schedule', next.id, before)
  const saved = await env.ctx.invoke('library:saveSchedule', { ...next, updatedAt: Date.now() })
  const loaded = load || env.ctx.services.timer?.scheduleId() === saved.id
  if (loaded) await env.ctx.invoke('timer:setSchedule', saved)
  return { saved, loaded }
}

const minutesOf = (s: Session): number => Math.round((s.duration / 60) * 10) / 10

/** How long the whole schedule runs, so "a 70 minute schedule" can be checked against what was made. */
const totalMinutes = (sessions: Session[]): number => Math.round((sessions.reduce((t, s) => t + s.duration, 0) / 60) * 10) / 10

const timerOf = (env: ActionEnv, s: Schedule): string | null => scheduleTimer(s, env.ctx.services.library?.timers() ?? [])?.name ?? null

const describeSessions = (sessions: Session[]): Array<Record<string, unknown>> =>
  sessions.map((s) => ({
    id: s.id,
    name: s.name,
    minutes: minutesOf(s),
    ...(s.start ? { start: s.start } : {}),
    kind: s.kind ?? 'other',
    ...(s.playlistId ? { playlistId: s.playlistId } : {}),
    ...(s.presentationId ? { presentationId: s.presentationId } : {}),
    ...(s.triggerItemId ? { trigger: { itemId: s.triggerItemId, slide: s.triggerSlideIndex ?? 0 } } : {})
  }))

/* -------------------------------------------- what the operator decides */

/** How a schedule starts: at a clock time, or timed from when it is started. */
type StartsAt = { clock: string } | { whenStarted: true }

const readStartsAt = (v: unknown): StartsAt | null => {
  if (v === undefined || v === null) return null
  const text = String(v).trim()
  if (!text) return null
  if (/^(?:when|from when|once|on start|from (?:the )?start|none|no\b|untimed|manual)/i.test(text)) return { whenStarted: true }
  const clock = normalizeClock(text)
  if (!clock) throw new ActionError('startsAt must be a clock time like "10:30", or "when started" for a schedule timed from when it is started.')
  return { clock }
}

const toMinutes = (clock: string): number => {
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}
const toClock = (minutes: number): string => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/**
 * A clock start gives the first session that time and each later one the time
 * the one before it ends. "When started" is a schedule timed from its start,
 * so a clock time copied onto a session from somewhere else does not stay.
 */
const applyStartsAt = (sessions: Session[], startsAt: StartsAt | null): Session[] => {
  if (startsAt && 'whenStarted' in startsAt) {
    return sessions.map((s) => {
      const { start: _start, ...rest } = s
      return rest
    })
  }
  if (!startsAt || !sessions.length) return sessions
  let at = toMinutes(sessions[0].start ?? startsAt.clock)
  return sessions.map((s) => {
    const start = s.start ?? toClock(at)
    at = toMinutes(start) + s.duration / 60
    return { ...s, start }
  })
}

/** Items a session's trigger could put up: ones whose names share a word with it, else the presentations. */
const triggerCandidates = async (env: ActionEnv, sessionName: string): Promise<unknown[]> => {
  const items = (await R.allItems(env)).filter((i) => i.slides.length > 0)
  const words = sessionName.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2)
  const named = items.filter((i) => words.some((w) => i.name.toLowerCase().includes(w)))
  const pool = (named.length ? named : items.filter((i) => i.kind === 'presentation' || i.kind === 'assets')).slice(0, 5)
  return pool.map((i) => ({
    itemId: i.id,
    item: i.name,
    slides: i.slides.slice(0, 4).map((s, n) => ({ slide: n, label: s.title || slideWords(s).split('\n')[0].slice(0, 40) || `Slide ${n + 1}` }))
  }))
}

/**
 * What the operator has not said and a schedule needs: how it starts, and
 * for each session a slide could be put up for (one with a presentation or
 * playlist linked is followed instead), whether one is. A session given
 * `trigger` — an item and slide, or null for none — has been decided; so has
 * one that already exists.
 */
const undecided = async (
  env: ActionEnv,
  specs: unknown[],
  existing: Array<Session | null>,
  built: Session[],
  needStart: boolean
): Promise<OperatorQuestion[]> => {
  const questions: OperatorQuestion[] = []
  if (needStart) {
    questions.push({
      about: 'start',
      question: 'Does the schedule start at a set time (which?), or is it timed from when it is started?',
      options: ['a clock time, e.g. "10:30"', 'when started']
    })
  }
  for (const [i, spec] of specs.entries()) {
    if (!isRecord(spec) || existing[i] || built[i]?.playlistId || built[i]?.presentationId) continue
    const name = built[i]?.name ?? String(spec.name ?? '')
    // A trigger in the call is decided when the operator spoke of it; one the model filled in alone is not.
    if (Object.prototype.hasOwnProperty.call(spec, 'trigger') && (env.said === undefined || saidTrigger(env.said, name))) continue
    questions.push({
      about: 'trigger',
      subject: name,
      question: `Should a slide go live when “${name}” starts? If so, which item and slide?`,
      options: [...(await triggerCandidates(env, name)), 'no trigger']
    })
  }
  return questions
}

const askFirst = (action: string, questions: OperatorQuestion[]): NeedsAnswer =>
  new NeedsAnswer(
    `The operator has to answer first. Ask them in ONE short question, offering the options listed; do not answer for them, ` +
      `and a start or trigger you filled in that they have not spoken of does not count. ` +
      `Then call ${action} again with ${questions.some((q) => q.about === 'start') ? 'startsAt ("10:30" or "when started") and ' : ''}` +
      `every listed session's trigger: {itemId, slide} for the slide they chose, or null for none.`,
    questions
  )

/**
 * Whether how the schedule starts still has to be asked: nothing in the call
 * says, or the call says but the operator never spoke of times.
 */
const startUndecided = (env: ActionEnv, given: boolean): boolean => !given || (env.said !== undefined && !saidStart(env.said))

/**
 * A schedule's sessions as update_schedule would leave them, once the
 * operator has decided what it needs: each entry keeps the session it names,
 * by id or else by name, so what was set there survives.
 */
const plannedSessions = async (env: ActionEnv, before: Schedule, specs: unknown[], startsAtArg: unknown): Promise<Session[]> => {
  const unclaimed = before.sessions.slice()
  const sessions: Session[] = []
  const existing: Array<Session | null> = []
  for (const [i, spec] of specs.entries()) {
    const r = isRecord(spec) ? spec : {}
    let current = unclaimed.find((s) => s.id === r.id) ?? null
    if (!current && typeof r.name === 'string') current = unclaimed.find((s) => s.name.trim().toLowerCase() === String(r.name).trim().toLowerCase()) ?? null
    if (current) unclaimed.splice(unclaimed.indexOf(current), 1)
    existing.push(current)
    const { id: _ignored, ...rest } = r
    sessions.push(await buildSession(rest, env, current, `sessions[${i}]`))
  }
  // A schedule that had start times and would lose them all is a question too; so is a start the operator never spoke of.
  const startsAt = readStartsAt(startsAtArg)
  const losesStarts = !startsAt && before.sessions.some((x) => x.start) && sessions.every((x) => !x.start)
  const newStart = startsAt !== null || specs.some((s, i) => isRecord(s) && !existing[i] && Boolean(s.start))
  const questions = await undecided(env, specs, existing, sessions, losesStarts || (newStart && startUndecided(env, true)))
  if (questions.length) throw askFirst('update_schedule', questions)
  return applyStartsAt(sessions, startsAt)
}

/** Loads a schedule — the service to run is the one loaded — and returns it. */
const loadedService = async (env: ActionEnv, ref: unknown): Promise<Schedule> => {
  const schedule = await R.schedule(env, ref)
  if (env.ctx.services.timer?.scheduleId() !== schedule.id) await env.ctx.invoke('timer:setSchedule', schedule)
  return schedule
}

/** A session for a card: “Sermon” (35 min, 10:53). */
const sessionLabel = (s: Session): string =>   s.start
    ? tr('{name} ({minutes} min, {time})', { name: q(s.name), minutes: minutesOf(s), time: s.start })
    : tr('{name} ({minutes} min)', { name: q(s.name), minutes: minutesOf(s) })

/** What a session is, for comparing: the fields the operator sets. */
const sessionFacts = (env: ActionEnv, s: Session): Record<string, unknown> => ({
  minutes: minutesOf(s),
  start: s.start ?? null,
  trigger: s.triggerItemId ? `${env.ctx.services.library?.getItem(s.triggerItemId)?.name ?? s.triggerItemId} slide ${(s.triggerSlideIndex ?? 0) + 1}` : null,
  kind: s.kind ?? null,
  minister: s.minister || null,
  notes: s.notes || null,
  playlist: s.playlistId ?? null,
  presentation: s.presentationId ? env.ctx.services.library?.getItem(s.presentationId)?.name ?? s.presentationId : null,
  autoLive: s.autoLive ?? null
})

/** Every session a rewrite takes out, moves, or changes, one line each. */
const sessionLosses = (env: ActionEnv, before: Session[], after: Session[]): string[] => {
  const lines: string[] = []
  const kept = new Map(after.map((s) => [s.id, s]))
  const gone = before.filter((s) => !kept.has(s.id))
  if (gone.length) lines.push(tr('take out {sessions}', { sessions: andList(gone.map(sessionLabel)) }))
  const order = (list: Session[]): string[] => list.filter((s) => before.some((b) => b.id === s.id)).map((s) => s.id)
  const was = order(before)
  const now = order(after)
  if (was.join('|') !== now.join('|')) {
    const name = (id: string): string => before.find((s) => s.id === id)?.name ?? id
    lines.push(tr('reorder {before} → {after}', { before: was.map(name).join(', '), after: now.map(name).join(', ') }))
  }
  for (const s of before) {
    const next = kept.get(s.id)
    if (!next) continue
    const changes = fieldChanges(sessionFacts(env, s), sessionFacts(env, next), undefined, { filledOnly: true })
    if (s.name !== next.name) changes.unshift(tr('renamed {name}', { name: q(next.name) }))
    if (changes.length) lines.push(`${q(s.name)}: ${changes.join(', ')}`)
  }
  return lines
}

const SESSION_NOTES =
  'A session: {name, minutes, start? ("10:30"), kind? (praise, thanksgiving, word, prayer, reading, communion, testimony, welcome, offering, specials, closing, other — read from the name when left out), ' +
  'minister?, notes?, playlistId? or presentationId? (what the session is linked to, one of them: the app follows its slides as they are sung or spoken; naming one takes the other off, null takes it off), trigger ({itemId, slide}: that slide goes live when the session starts; null: none — give it for every session the operator decided; one with a link needs none), autoLive? (what may go live by itself here: a list of song (the slides of what is linked), verse, point, application, quote, summary; [] for nothing; null for its slides and what the church’s setting allows)}. ' +
  'startsAt: "10:30" gives the first session that start and each later one the time the one before ends; "when started" leaves the schedule timed from when it is started, with no clock time on any session. ' +
  'The result gives totalMinutes: when the operator named a length ("a 70 minute schedule"), the minutes must add up to it. ' +
  'What the operator did not say is not guessed: without startsAt (or a start on a session) and a trigger (or null) on each session — or with ones the operator never spoke of — the action answers needsAnswer with the questions and the options to offer. ' +
  'To have a slide start a session instead, give that slide a timer action (set_slide_actions {kind:"timer", op:"start", sessionId}) once the schedule is loaded.'

const TIMER_ARG = opt(nullable(id('Timer the sessions run on, one for the whole schedule (null: none; default: the Session timer)')))

export const scheduleActions: ActionSpec[] = [
  /* ---- running it ---- */
  {
    name: 'timer_next',
    domain: 'timer',
    summary: 'Go on to the next session of the schedule (its trigger slide goes up). A running service goes on with it.',
    risk: 'live',
    runs: 'main',
    ipc: ['timer:next'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('timer:next')
      const state = await env.ctx.invoke('timer:state')
      return { summary: state.currentSessionName ? tr('Moved on to {currentSessionName}', { currentSessionName: q(state.currentSessionName) }) : tr('Moved the schedule on') }
    }
  },
  {
    name: 'set_timer_options',
    domain: 'timer',
    summary: 'The schedule’s switches: auto play into the next session, use durations, trigger once, dynamic adjustment.',
    risk: 'change',
    runs: 'main',
    ipc: ['timer:set'],
    notes: 'Whether a timer counts on below zero is its own: update_timer allowOverrun.',
    args: object({
      autoPlay: opt(bool('Roll into the next session when one ends.')),
      useDurations: opt(bool('Time sessions by their durations rather than start times.')),
      triggerOnce: opt(bool('A session’s trigger slide goes up only the first time.')),
      overrunPolicy: opt(oneOf(['none', 'compress', 'shift'], 'What an overrun does to the rest: nothing, shorten later sessions, or push them later.'))
    }),
    async run(a, env) {
      const patch: Record<string, unknown> = {}
      for (const key of ['autoPlay', 'useDurations', 'triggerOnce', 'overrunPolicy']) if (a[key] !== undefined) patch[key] = a[key]
      if (!Object.keys(patch).length) throw new ActionError('Give at least one switch.')
      await env.ctx.invoke('timer:set', patch)
      return { summary: tr('Updated the schedule’s settings') }
    }
  },
  {
    name: 'reset_triggers',
    domain: 'timer',
    summary: 'Re-arm every session’s slide trigger.',
    risk: 'change',
    runs: 'main',
    ipc: ['timer:resetTriggers'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('timer:resetTriggers')
      return { summary: tr('Re-armed the slide triggers') }
    }
  },
  {
    name: 'start_session',
    domain: 'timer',
    summary: 'Start one session of the loaded schedule (moves a running service there too).',
    risk: 'live',
    runs: 'main',
    ipc: ['timer:startSession'],
    args: object({ sessionId: str('Session id from read scope "timer" or "schedule".') }),
    async run(a, env) {
      const id = String(a.sessionId)
      if (env.ctx.services.timer && !env.ctx.services.timer.hasSession(id)) {
        throw new ActionError('The loaded schedule has no such session. Load its schedule first (load_schedule).')
      }
      await env.ctx.invoke('timer:startSession', id)
      const state = await env.ctx.invoke('timer:state')
      return { summary: tr('Started {name}', { name: q(state.currentSessionName ?? 'the session') }), link: scheduleLink() }
    }
  },

  /* ---- schedules ---- */
  {
    name: 'create_schedule',
    domain: 'timer',
    summary: 'Make a schedule (order of service) with its sessions, and load it.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveSchedule', 'timer:setSchedule'],
    store: ['saveSchedule'],
    notes: SESSION_NOTES,
    args: object({
      name: str('Schedule name.'),
      sessions: list(anyObject('A session.'), 'Sessions in order.'),
      startsAt: opt(str('"10:30": the first session starts then, the rest follow on; "when started": timed from when it is started.')),
      timerId: TIMER_ARG,
      load: opt(bool('Load it (default true).'))
    }),
    async run(a, env) {
      const specs = a.sessions as unknown[]
      const startsAt = readStartsAt(a.startsAt)
      const built: Session[] = []
      for (const [i, spec] of specs.entries()) built.push(await buildSession(spec, env, null, `sessions[${i}]`))
      const questions = await undecided(env, specs, specs.map(() => null), built, startUndecided(env, startsAt !== null || built.some((x) => x.start)))
      if (questions.length) throw askFirst('create_schedule', questions)
      const sessions = applyStartsAt(built, startsAt)
      const now = Date.now()
      const made: Schedule = { id: makeId(), name: String(a.name).trim() || 'New schedule', sessions, createdAt: now, updatedAt: now, version: SCHEDULE_VERSION }
      const { saved, loaded } = await saveSchedule(env, await onTimer(env, made, a.timerId), null, a.load !== false)
      return {
        summary: loaded
          ? trn(saved.sessions.length, 'Made the schedule {name} with {n} session ({minutes} min), and loaded it', 'Made the schedule {name} with {n} sessions ({minutes} min), and loaded it', { name: q(saved.name), minutes: totalMinutes(saved.sessions) })
          : trn(saved.sessions.length, 'Made the schedule {name} with {n} session ({minutes} min)', 'Made the schedule {name} with {n} sessions ({minutes} min)', { name: q(saved.name), minutes: totalMinutes(saved.sessions) }),
        data: { scheduleId: saved.id, timer: timerOf(env, saved), totalMinutes: totalMinutes(saved.sessions), sessions: describeSessions(saved.sessions) },
        link: scheduleLink(saved.id),
        effects: loaded ? [effect('load_schedule', { id: saved.id })] : []
      }
    }
  },
  {
    name: 'update_schedule',
    domain: 'timer',
    summary: 'Rename a schedule, choose the timer it runs on, or replace its sessions (send them all, in order; an entry with an id keeps that session’s other settings).',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveSchedule', 'timer:setSchedule'],
    notes: `${SESSION_NOTES} Without scheduleId, the loaded schedule.`,
    args: object({
      scheduleId: opt(id('Schedule')),
      name: opt(str('New name.')),
      sessions: opt(list(anyObject('A session.'), 'Every session, in order.')),
      startsAt: opt(str('"10:30" or "when started", as for create_schedule.')),
      timerId: TIMER_ARG
    }),
    // Asked before anything is confirmed: the questions first, then a card naming every session that goes or changes.
    async loses(a, env) {
      if (!Array.isArray(a.sessions)) return []
      const before = await scheduleOf(env, a.scheduleId)
      const sessions = await plannedSessions(env, before, a.sessions, a.startsAt)
      const lines = sessionLosses(env, before.sessions, sessions)
      return lines.length ? [tr('Rewrite the schedule {name}', { name: q(before.name) }), ...lines] : []
    },
    async run(a, env) {
      const before = await scheduleOf(env, a.scheduleId)
      const next = clone(before)
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      if (Array.isArray(a.sessions)) next.sessions = await plannedSessions(env, before, a.sessions, a.startsAt)
      const { saved, loaded } = await saveSchedule(env, await onTimer(env, next, a.timerId), before, false)
      return {
        summary: trn(saved.sessions.length, 'Updated the schedule {name} ({n} session, {minutes} min)', 'Updated the schedule {name} ({n} sessions, {minutes} min)', { name: q(saved.name), minutes: totalMinutes(saved.sessions) }),
        data: { scheduleId: saved.id, timer: timerOf(env, saved), totalMinutes: totalMinutes(saved.sessions), sessions: describeSessions(saved.sessions) },
        link: scheduleLink(saved.id),
        effects: loaded ? [effect('load_schedule', { id: saved.id })] : []
      }
    }
  },
  {
    name: 'add_session',
    domain: 'timer',
    summary: 'Add a session to a schedule.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveSchedule', 'timer:setSchedule'],
    notes: SESSION_NOTES,
    args: object({ scheduleId: opt(id('Schedule (default: the loaded one)')), session: anyObject('The session.'), at: opt(int('0-based position; the end when left out.', { minimum: 0 })) }),
    async run(a, env) {
      const before = await scheduleOf(env, a.scheduleId)
      const at = typeof a.at === 'number' ? Math.min(a.at, before.sessions.length) : before.sessions.length
      const session = await buildSession(a.session, env, null, 'session')
      const questions = await undecided(env, [a.session], [null], [session], false)
      if (questions.length) throw askFirst('add_session', questions)
      const sessions = before.sessions.slice()
      sessions.splice(at, 0, session)
      const { saved, loaded } = await saveSchedule(env, { ...before, sessions }, before, false)
      return { summary: tr('Added {name} to {name2}', { name: q(session.name), name2: q(saved.name) }), data: { sessionId: session.id, sessions: describeSessions(saved.sessions) }, link: scheduleLink(saved.id), effects: loaded ? [effect('load_schedule', { id: saved.id })] : [] }
    }
  },
  {
    name: 'update_session',
    domain: 'timer',
    summary: 'Change one session: name, minutes, start, kind, minister, notes, the presentation or playlist linked to it, trigger, auto live.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveSchedule', 'timer:setSchedule'],
    notes: SESSION_NOTES,
    args: object({ scheduleId: opt(id('Schedule (default: the loaded one)')), sessionId: str('Session id.'), changes: anyObject('Fields to change.') }),
    async run(a, env) {
      const before = await scheduleOf(env, a.scheduleId)
      const current = R.pick(before.sessions, a.sessionId, 'session')
      const changed = await buildSession(a.changes, env, current, 'changes')
      const { saved, loaded } = await saveSchedule(env, { ...before, sessions: before.sessions.map((s) => (s.id === current.id ? changed : s)) }, before, false)
      return { summary: tr('Updated {name} in {name2}', { name: q(changed.name), name2: q(saved.name) }), data: { session: describeSessions([changed])[0] }, link: scheduleLink(saved.id), effects: loaded ? [effect('load_schedule', { id: saved.id })] : [] }
    }
  },
  {
    name: 'remove_session',
    domain: 'timer',
    summary: 'Take a session out of a schedule.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveSchedule', 'timer:setSchedule'],
    args: object({ scheduleId: opt(id('Schedule (default: the loaded one)')), sessionId: str('Session id.') }),
    async loses(a, env) {
      const before = await scheduleOf(env, a.scheduleId)
      const current = R.pick(before.sessions, a.sessionId, 'session')
      return [tr('Take {session} out of the schedule {name}', { session: sessionLabel(current), name: q(before.name) })]
    },
    async run(a, env) {
      const before = await scheduleOf(env, a.scheduleId)
      const current = R.pick(before.sessions, a.sessionId, 'session')
      const { saved, loaded } = await saveSchedule(env, { ...before, sessions: before.sessions.filter((s) => s.id !== current.id) }, before, false)
      return { summary: tr('Took {name} out of {name2}', { name: q(current.name), name2: q(saved.name) }), link: scheduleLink(saved.id), effects: loaded ? [effect('load_schedule', { id: saved.id })] : [] }
    }
  },
  {
    name: 'move_session',
    domain: 'timer',
    summary: 'Move a session to another place in its schedule.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveSchedule', 'timer:setSchedule'],
    args: object({ scheduleId: opt(id('Schedule (default: the loaded one)')), sessionId: str('Session id.'), to: int('0-based position.', { minimum: 0 }) }),
    async run(a, env) {
      const before = await scheduleOf(env, a.scheduleId)
      const current = R.pick(before.sessions, a.sessionId, 'session')
      const sessions = before.sessions.filter((s) => s.id !== current.id)
      sessions.splice(Math.min(Number(a.to), sessions.length), 0, current)
      const { saved, loaded } = await saveSchedule(env, { ...before, sessions }, before, false)
      return { summary: tr('Moved {name} to position {to}', { name: q(current.name), to: Math.min(Number(a.to), sessions.length - 1) + 1 }), link: scheduleLink(saved.id), effects: loaded ? [effect('load_schedule', { id: saved.id })] : [] }
    }
  },
  {
    name: 'load_schedule',
    domain: 'timer',
    summary: 'Load a schedule (the order of service that runs).',
    risk: 'change',
    runs: 'main',
    ipc: ['timer:setSchedule'],
    store: ['saveSchedule'],
    args: object({ scheduleId: id('Schedule') }),
    async run(a, env) {
      const schedule = await R.schedule(env, a.scheduleId)
      await env.ctx.invoke('timer:setSchedule', schedule)
      return { summary: tr('Loaded the schedule {name}', { name: q(schedule.name) }), data: { scheduleId: schedule.id, timer: timerOf(env, schedule), sessions: describeSessions(schedule.sessions) }, link: scheduleLink(schedule.id), effects: [effect('load_schedule', { id: schedule.id })] }
    }
  },
  {
    name: 'duplicate_schedule',
    domain: 'timer',
    summary: 'Copy a schedule (a template for next week).',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveSchedule'],
    args: object({ scheduleId: id('Schedule'), name: opt(str('Name of the copy.')) }),
    async run(a, env) {
      const source = await R.schedule(env, a.scheduleId)
      const now = Date.now()
      const copy: Schedule = {
        ...clone(source),
        id: makeId(),
        name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : copyName(source.name, (await R.schedules(env)).map((s) => s.name)),
        sessions: source.sessions.map((s) => ({ ...clone(s), id: makeId(), triggered: false })),
        createdAt: now,
        updatedAt: now
      }
      const { saved } = await saveSchedule(env, copy, null, false)
      return { summary: tr('Copied {name} as {name2}', { name: q(source.name), name2: q(saved.name) }), data: { scheduleId: saved.id } }
    }
  },
  {
    name: 'delete_schedule',
    domain: 'timer',
    summary: 'Delete a schedule (to Recovery). Deleting the loaded one leaves an empty schedule loaded.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deleteSchedule', 'timer:setSchedule'],
    args: object({ scheduleId: id('Schedule') }),
    async describeCall(a, env) {
      const s = await R.schedule(env, a.scheduleId)
      return tr('Delete the schedule {name} ({count} sessions); it can be restored from Recovery', { name: q(s.name), count: s.sessions.length })
    },
    async run(a, env) {
      const s = await R.schedule(env, a.scheduleId)
      const wasLoaded = env.ctx.services.timer?.scheduleId() === s.id
      await env.ctx.invoke('library:deleteSchedule', s.id)
      remember(env, 'schedule', s.id, s, true)
      if (wasLoaded) {
        const now = Date.now()
        await env.ctx.invoke('timer:setSchedule', { id: makeId(), name: 'Service schedule', sessions: [], createdAt: now, updatedAt: now, version: SCHEDULE_VERSION })
      }
      return { summary: tr('Deleted the schedule {name} (in Recovery)', { name: q(s.name) }), effects: wasLoaded ? [effect('load_schedule', { id: null })] : [] }
    }
  },
  {
    name: 'schedule_from_peer',
    domain: 'timer',
    summary: 'Copy the schedule another AutoSermon computer on the network has loaded.',
    risk: 'change',
    runs: 'main',
    ipc: ['timer:scheduleFromPeer', 'library:saveSchedule', 'timer:setSchedule'],
    notes: 'Find the computers with read scope "network_peers".',
    args: object({ url: str('The other computer’s address.'), name: opt(str('Its name, for the copy.')), load: opt(bool('Load it (default true).')) }),
    async run(a, env) {
      const answer = await env.ctx.invoke('timer:scheduleFromPeer', String(a.url), typeof a.name === 'string' ? a.name : undefined)
      if (answer.error) throw new ActionError(answer.error)
      if (!answer.schedule) throw new ActionError('That computer has no schedule loaded.')
      const taken = (await R.schedules(env)).some((s) => s.id === answer.schedule?.id)
      const copy = { ...answer.schedule, id: taken ? makeId() : answer.schedule.id, updatedAt: Date.now() }
      const { saved, loaded } = await saveSchedule(env, copy, null, a.load !== false)
      return { summary: tr('Copied {name} from the other computer', { name: q(saved.name) }), data: { scheduleId: saved.id }, link: scheduleLink(saved.id), effects: loaded ? [effect('load_schedule', { id: saved.id })] : [] }
    }
  },
  {
    name: 'schedule_from_image',
    domain: 'timer',
    summary: 'Read a photographed or scanned run sheet (an attached picture) into a schedule.',
    risk: 'change',
    runs: 'main',
    ipc: ['ai:scheduleFromImage', 'library:saveSchedule', 'timer:setSchedule'],
    args: object({ attachmentId: str('The attached picture.'), name: opt(str('Schedule name.')), load: opt(bool('Load it (default true).')) }),
    async run(a, env) {
      const file = R.attachment(env, a.attachmentId)
      if (file.kind !== 'image') throw new ActionError(`${file.name} is not a picture.`)
      const sessions = await env.ctx.invoke('ai:scheduleFromImage', file.path)
      if (!sessions.length) throw new ActionError(`No schedule could be read from ${file.name}.`)
      const now = Date.now()
      const { saved, loaded } = await saveSchedule(env, { id: makeId(), name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : 'Service schedule', sessions, createdAt: now, updatedAt: now, version: SCHEDULE_VERSION }, null, a.load !== false)
      return { summary: tr('Read {n} sessions from {name} into {name2}', { n: sessions.length, name: file.name, name2: q(saved.name) }), data: { scheduleId: saved.id, sessions: describeSessions(saved.sessions) }, link: scheduleLink(saved.id), effects: loaded ? [effect('load_schedule', { id: saved.id })] : [] }
    }
  },

  /* ---- running a service ---- */
  {
    name: 'start_service',
    domain: 'timer',
    summary: 'Run a service: the app follows the order of service, starts transcription and auto live (the header’s Run service).',
    risk: 'live',
    runs: 'main',
    ipc: ['director:use', 'transcribe:start', 'director:start', 'timer:setSchedule'],
    store: ['setAutoLive'],
    notes: 'It runs the schedule loaded, as the header’s Run service does; a scheduleId given is loaded first.',
    args: object({ scheduleId: opt(id('Order of service (default: the one loaded)')), playlistId: opt(id('Playlist for its sessions with nothing linked (default: its own, or the one chosen); used only with setting bible.general.followOutsideSession on — otherwise link one to each session with update_session')) }),
    async run(a, env) {
      const chosen = await env.ctx.invoke('director:state')
      const named = a.scheduleId ? await loadedService(env, a.scheduleId) : null
      // A playlist chosen for the loaded service stays chosen; one for another service does not.
      const playlistId = a.playlistId ? (await R.playlist(env, a.playlistId)).id : named && named.id !== chosen.scheduleId ? null : chosen.playlistId
      const resolved = await env.ctx.invoke('director:use', null, playlistId)
      if (!resolved.scheduleId) throw new ActionError('Load an order of service first (load_schedule).')
      if (resolved.segmentCount === 0) throw new ActionError(`${q(resolved.scheduleName ?? 'That schedule')} has no sessions.`)
      await env.ctx.invoke('transcribe:start').catch(() => undefined)
      const state = await env.ctx.invoke('director:start')
      return {
        summary: tr('Started running {name}', { name: q(state.scheduleName ?? 'the service') }),
        data: { segment: state.segmentName, songs: state.songCount },
        effects: [effect('set_auto_live', { on: true }), ...(named ? [effect('load_schedule', { id: named.id })] : [])]
      }
    }
  },
  {
    name: 'stop_service',
    domain: 'timer',
    summary: 'Stop the app running the service (the screens stay as they are).',
    risk: 'live',
    runs: 'main',
    ipc: ['director:stop'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('director:stop')
      return { summary: tr('Stopped running the service') }
    }
  },
  {
    name: 'choose_service',
    domain: 'timer',
    summary: 'Choose the order of service and playlist the app will run (without starting): the schedule is loaded, where the header looks for it.',
    risk: 'change',
    runs: 'main',
    ipc: ['director:use', 'timer:setSchedule'],
    args: object({ scheduleId: opt(nullable(id('Schedule'))), playlistId: opt(nullable(id('Playlist for sessions with nothing linked; used only with setting bible.general.followOutsideSession on'))) }),
    /*
     * The order of service to run is the one loaded: the header
     * reads it from there and re-reads it whenever it changes, and so does
     * start_service. Told only to the director, a choice was taken back the
     * next time either looked — "choose the evening service, then start"
     * started the morning one. So it is loaded there, as the operator would.
     */
    async run(a, env) {
      const named = a.scheduleId ? await loadedService(env, a.scheduleId) : null
      const playlistId = a.playlistId ? (await R.playlist(env, a.playlistId)).id : null
      const state = await env.ctx.invoke('director:use', null, playlistId)
      return {
        summary: tr('The service to run is {name}', { name: q(state.scheduleName ?? 'none') }),
        data: { scheduleId: state.scheduleId, playlistId: state.playlistId, segments: state.segmentCount },
        effects: named ? [effect('load_schedule', { id: named.id })] : []
      }
    }
  },
  {
    name: 'go_to_segment',
    domain: 'timer',
    summary: 'Move a running service to one of its sessions (it stays there until moved or handed back).',
    risk: 'live',
    runs: 'main',
    ipc: ['director:goToSegment'],
    notes: 'A session of the order of service it runs (read scope "director" lists them), not a playlist’s entry: give item by name ("Sermon"), or its index there.',
    args: object({
      item: opt(str('The session by name, as read scope "director" lists them: "Sermon".')),
      index: opt(int('Or its 0-based index in that list.', { minimum: 0 }))
    }),
    async run(a, env) {
      let index = typeof a.index === 'number' ? a.index : -1
      if (typeof a.item === 'string' && a.item.trim()) {
        const current = await env.ctx.invoke('director:state')
        const running = current.scheduleId ? (await R.schedules(env)).find((s) => s.id === current.scheduleId) : null
        if (!running) throw new ActionError('No service is running; start_service first.')
        const session = R.pick(running.sessions, a.item, 'session of the service', 'read scope "director" lists them.')
        index = running.sessions.findIndex((s) => s.id === session.id)
      }
      if (index < 0) throw new ActionError('Say which session: item by name ("Sermon"), or index.')
      const state = await env.ctx.invoke('director:goToSegment', index)
      return { summary: tr('Moved the service to {name}', { name: q(state.segmentName ?? `session ${index + 1}`) }), data: { at: state.segmentName, index: state.segmentIndex } }
    }
  },
  {
    name: 'resume_service',
    domain: 'timer',
    summary: 'Hand a service moved by hand back to the clock and the room.',
    risk: 'live',
    runs: 'main',
    ipc: ['director:resume'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('director:resume')
      return { summary: tr('Handed the service back to the clock and the room') }
    }
  }
]
