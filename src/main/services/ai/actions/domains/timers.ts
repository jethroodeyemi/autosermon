/**
 * The timers (the Timer tab): countdowns, countdowns to a time and
 * stopwatches, each named, which sessions run on, which slides, props,
 * messages and stage layouts show, and which can do anything a slide's
 * actions can at a moment on their clock. The schedule is
 * domains/schedule.ts.
 */
import { tr } from '../../../../../shared/i18n'
import type { AppTimer, AppTimerMode, TimerCue, TimerCueAction } from '@shared/types'
import { makeId } from '@shared/defaults'
import { APP_TIMER_MODES, APP_TIMER_MODE_LABELS, TIMER_LENGTH_MAX, freeTimerName, newAppTimer, timerName } from '@shared/timers'
import { normalizeClock } from '../../slides'
import { SLIDE_ACTION_SHAPES, buildSlideAction } from '../build'
import { link, q, remember } from '../helpers'
import * as R from '../resolve'
import { anyObject, bool, id, list, num, object, oneOf, opt, str } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const timersLink = () => link(tr('Timer'), { kind: 'rail', tab: 'timer' })

const CUE_NOTES =
  'actions: what it does by itself, each {atSeconds (seconds left on a countdown, gone on an elapsed timer; 0 is its end or start)} with either {itemId, slide (0-based index, default 0)}, which puts that slide up, or a slide action’s kind and fields. ' +
  'The list replaces the one it has; [] empties it. A stage message one puts up comes down when the timer is reset or its next session starts. ' +
  `Kinds: ${SLIDE_ACTION_SHAPES} `

const FIELDS = {
  type: opt(oneOf([...APP_TIMER_MODES], 'countdown (a length), countto (to a time of day) or elapsed (counts up).')),
  minutes: opt(num('Countdown length in minutes.', { minimum: 0 })),
  seconds: opt(num('Countdown length in seconds (added to minutes when both are given).', { minimum: 0 })),
  targetTime: opt(str('For countto: "HH:MM"; the next time the clock reads it. "00:00" is midnight.')),
  allowOverrun: opt(bool('Count on below zero.')),
  actions: opt(list(anyObject('{atSeconds, itemId, slide} or {atSeconds, kind, …}.'), 'What it does at moments on its clock.'))
}

/** What a timer does at one moment: puts a slide up, or anything a slide's actions can. */
const cueAction = async (spec: Record<string, unknown>, env: ActionEnv, path: string): Promise<TimerCueAction> => {
  const { atSeconds: _at, ...said } = spec
  if (said.itemId && (said.kind === undefined || said.kind === 'slide')) {
    const item = await R.item(env, said.itemId)
    return { kind: 'slide', itemId: item.id, slideId: item.slides[R.slideIndex(item, said.slide ?? 0)].id }
  }
  if (said.kind === undefined && said.macroId === undefined) throw new ActionError(`${path} needs an itemId and a slide, or a kind of slide action.`)
  const { id: _id, ...action } = buildSlideAction({ kind: 'macro', ...said }, env, path)
  return action
}

const cuesFrom = async (specs: unknown[], env: ActionEnv): Promise<TimerCue[]> => {
  const out: TimerCue[] = []
  for (const [i, spec] of specs.entries()) {
    const path = `actions[${i}]`
    if (!isRecord(spec)) throw new ActionError(`${path} must be {atSeconds, itemId, slide} or {atSeconds, kind, …}.`)
    const at = Number(spec.atSeconds ?? 0)
    if (!Number.isFinite(at) || at < 0) throw new ActionError(`${path}.atSeconds must be 0 or more.`)
    out.push({ id: makeId(), at: Math.round(at), action: await cueAction(spec, env, path) })
  }
  return out
}

/** The timer with what the call says of it. */
const changed = async (timer: AppTimer, a: Record<string, unknown>, env: ActionEnv): Promise<AppTimer> => {
  const next: AppTimer = { ...timer }
  if (a.minutes !== undefined || a.seconds !== undefined) {
    next.mode = 'countdown'
    next.duration = Math.min(TIMER_LENGTH_MAX, Math.round(Number(a.minutes ?? 0) * 60 + Number(a.seconds ?? 0)))
    if (!(next.duration > 0)) throw new ActionError('A countdown needs a length.')
  }
  if (typeof a.targetTime === 'string') {
    const clock = normalizeClock(a.targetTime)
    if (!clock) throw new ActionError('targetTime must be a time like "20:00".')
    next.mode = 'countto'
    next.targetTime = clock
  }
  if (a.type) next.mode = a.type as AppTimerMode
  if (typeof a.allowOverrun === 'boolean') next.allowOverrun = a.allowOverrun
  if (Array.isArray(a.actions)) next.cues = await cuesFrom(a.actions, env)
  return next
}

const save = async (env: ActionEnv, next: AppTimer, before: AppTimer | null): Promise<AppTimer> => {
  remember(env, 'timer', next.id, before)
  return env.ctx.invoke('timers:save', next)
}

const setTo = (timer: AppTimer): string =>
  timer.mode === 'countto'
    ? tr('countdown to {time}', { time: timer.targetTime })
    : timer.mode === 'elapsed'
      ? APP_TIMER_MODE_LABELS.elapsed.toLowerCase()
      : tr('{time} countdown', { time: `${Math.floor(timer.duration / 60)}:${String(timer.duration % 60).padStart(2, '0')}` })

/** Which timer an action means when it names none; what the shortcuts and the phone remote drive too. */
const UNNAMED = 'Without timerId: the timer of the session running, else the Session timer, else the first.'

const namedOrMain = async (env: ActionEnv, ref: unknown): Promise<AppTimer | null> => {
  if (ref) return R.timer(env, ref)
  const { timerId } = await env.ctx.invoke('timer:state')
  return timerId ? ((await R.timers(env)).find((t) => t.id === timerId) ?? null) : null
}

export const appTimerActions: ActionSpec[] = [
  {
    name: 'set_timer',
    domain: 'timer',
    summary: 'Set a timer to a length (minutes, seconds) or a time to count down to, and start it.',
    risk: 'live',
    runs: 'main',
    ipc: ['timers:save', 'timers:reset', 'timers:start'],
    notes: `${UNNAMED} With no timers yet, one is made. A session running on that timer goes off it.`,
    args: object({
      timerId: opt(id('Timer')),
      minutes: opt(num('Countdown length in minutes.', { minimum: 0 })),
      seconds: opt(num('Countdown length in seconds (added to minutes when both are given).', { minimum: 0 })),
      mode: opt(oneOf([...APP_TIMER_MODES], 'countdown (a length), countto (to a time of day) or elapsed (counts up).')),
      targetTime: opt(str('For countto: "HH:MM".')),
      start: opt(bool('Start it now (default true).')),
      label: opt(str('Ignored; kept for older callers.'))
    }),
    async run(a, env) {
      if (a.minutes === undefined && a.seconds === undefined && a.targetTime === undefined && a.mode === undefined) {
        throw new ActionError('Give minutes, seconds, or a targetTime.')
      }
      const before = await namedOrMain(env, a.timerId)
      const next = await changed(before ?? newAppTimer(), { minutes: a.minutes, seconds: a.seconds, targetTime: a.targetTime, type: a.mode }, env)
      const saved = await save(env, next, before)
      await env.ctx.invoke('timers:reset', saved.id)
      if (a.start !== false) await env.ctx.invoke('timers:start', saved.id)
      return {
        summary: a.start !== false ? tr('Started {name} ({time})', { name: q(saved.name), time: setTo(saved) }) : tr('Set {name} ({time})', { name: q(saved.name), time: setTo(saved) }),
        data: { timerId: saved.id, name: saved.name, mode: saved.mode, duration: saved.duration, targetTime: saved.targetTime },
        link: timersLink()
      }
    }
  },
  ...(['start', 'pause', 'reset'] as const).map(
    (op): ActionSpec => ({
      name: `${op}_timer`,
      domain: 'timer',
      summary:
        op === 'start' ? 'Start a timer, or go on with a paused one.' : op === 'pause' ? 'Pause a timer.' : 'Reset a timer to its own length or time, stopped.',
      risk: 'live',
      runs: 'main',
      ipc: [`timer:${op}` as const, `timers:${op}` as const],
      notes: UNNAMED,
      args: object({ timerId: opt(id('Timer')) }),
      async run(a, env) {
        const timer = await namedOrMain(env, a.timerId)
        if (!timer) throw new ActionError('There are no timers. Make one with create_timer or set_timer.')
        if (a.timerId) await env.ctx.invoke(`timers:${op}` as const, timer.id)
        else await env.ctx.invoke(`timer:${op}` as const)
        return { summary: op === 'start' ? tr('Started {name}', { name: q(timer.name) }) : op === 'pause' ? tr('Paused {name}', { name: q(timer.name) }) : tr('Reset {name}', { name: q(timer.name) }) }
      }
    })
  ),
  {
    name: 'create_timer',
    domain: 'timer',
    summary: 'Make a timer: a named countdown, countdown to a time of day, or elapsed timer, for slides, props, messages and stage layouts to show and schedules to run on.',
    risk: 'change',
    riskFor: (a) => (a.start === true ? 'live' : 'change'),
    runs: 'main',
    ipc: ['timers:save', 'timers:start'],
    notes:
      CUE_NOTES +
      'To show it: a timer layer or stage object with timerId, or {Timer: its name} in a message. To run a schedule on it: update_schedule timerId. Several timers run at once, each on its own.',
    args: object({
      name: str('Its name, as pickers and messages call it.'),
      ...FIELDS,
      start: opt(bool('Start it now (default false).'))
    }),
    async run(a, env) {
      const all = await R.timers(env)
      const timer = await changed(newAppTimer(freeTimerName(all, timerName(a.name))), a, env)
      const saved = await save(env, timer, null)
      if (a.start === true) await env.ctx.invoke('timers:start', saved.id)
      return {
        summary: a.start === true ? tr('Made the timer {name} ({time}) and started it', { name: q(saved.name), time: setTo(saved) }) : tr('Made the timer {name} ({time})', { name: q(saved.name), time: setTo(saved) }),
        data: { timerId: saved.id, name: saved.name },
        link: timersLink()
      }
    }
  },
  {
    name: 'update_timer',
    domain: 'timer',
    summary: 'Rename a timer, or change its type, length, time, overrun or what it does by itself.',
    risk: 'change',
    runs: 'main',
    ipc: ['timers:save'],
    notes: `${CUE_NOTES}A new type, length or time on a timer that is running or part-way waits for reset_timer; set_timer puts it on the clock at once.`,
    args: object({ timerId: id('Timer'), name: opt(str('New name; messages that show it follow.')), ...FIELDS }),
    async run(a, env) {
      const before = await R.timer(env, a.timerId)
      const next = await changed(before, a, env)
      if (typeof a.name === 'string' && a.name.trim()) next.name = timerName(a.name, before.name)
      const saved = await save(env, next, before)
      const waits = env.ctx.services.timers?.states().find((t) => t.id === saved.id)?.pending === true
      return {
        summary: waits ? tr('Updated the timer {name} ({time}); the new time waits for Reset', { name: q(saved.name), time: setTo(saved) }) : tr('Updated the timer {name} ({time})', { name: q(saved.name), time: setTo(saved) }),
        data: { timerId: saved.id, ...(waits ? { waitsForReset: true } : {}) },
        link: timersLink()
      }
    }
  },
  {
    name: 'delete_timer',
    domain: 'timer',
    summary: 'Delete a timer. What shows it shows nothing in its place, and a session set to it has no timer.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['timers:delete'],
    args: object({ timerId: id('Timer') }),
    async describeCall(a, env) {
      return tr('Delete the timer {name}', { name: q((await R.timer(env, a.timerId)).name) })
    },
    async run(a, env) {
      const timer = await R.timer(env, a.timerId)
      remember(env, 'timer', timer.id, timer, true)
      await env.ctx.invoke('timers:delete', timer.id)
      return { summary: tr('Deleted the timer {name}', { name: q(timer.name) }) }
    }
  }
]
