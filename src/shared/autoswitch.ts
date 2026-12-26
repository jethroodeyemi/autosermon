/**
 * Automatic switching: which picture the stream wants on air now.
 *
 * What the cameras show arrives as signals — how many people each source has
 * in it and how much is moving — from this computer's own detector, or from
 * an AI model looking at them every few seconds. What the app does arrives as
 * events: a verse going up, a song starting. The rules, in order, turn those
 * into one choice; with no rule wanting anything, the lead camera is on.
 *
 * A choice is held back while the shot on air is younger than the shortest
 * shot, and for a while after the operator has cut by hand, so the stream
 * never flickers between two cameras and never argues with the operator.
 * Assist mode puts the choice on Preview for the operator to take; Auto
 * takes it.
 *
 * Pure: the stream service keeps the memory, and the tests drive it here
 * with a clock of their own.
 */
import { tr } from './i18n'
import type { AutoSwitchSettings, StreamAppEvent, StreamSourceKey, SwitchRule } from './types'

/**
 * The rules with every source named by its part (`@lead`, `@media`,
 * `@cameras`) put in terms of the sources there are. A rule left with
 * nothing to watch or cut to is dropped: a cover with no media feed chosen
 * does nothing, rather than cutting to nowhere. `inputs` are the ones of the
 * sources plugged into the switcher: its colors and media players have nobody
 * in them to cut to.
 */
export const resolveRules = (
  settings: AutoSwitchSettings,
  sources: readonly StreamSourceKey[],
  inputs: readonly StreamSourceKey[] = sources
): AutoSwitchSettings => {
  const one = (key: StreamSourceKey): StreamSourceKey | null =>
    key === '@lead' ? settings.lead : key === '@media' ? settings.media : sources.includes(key) ? key : null
  const cameras = inputs.filter((s) => s !== settings.lead && s !== settings.media)
  const rules: SwitchRule[] = []
  for (const rule of settings.rules) {
    if (rule.kind === 'cover') {
      const watch = one(rule.watch)
      const to = one(rule.to)
      if (watch && to && watch !== to) rules.push({ ...rule, watch, to })
    } else if (rule.kind === 'activity') {
      const list = [...new Set(rule.sources.flatMap((k) => (k === '@cameras' ? cameras : [one(k)])))].filter(
        (k): k is StreamSourceKey => k !== null
      )
      if (list.length) rules.push({ ...rule, sources: list })
    } else {
      const to = one(rule.to)
      if (to) rules.push({ ...rule, to })
    }
  }
  const lead = settings.lead && sources.includes(settings.lead) ? settings.lead : null
  return { ...settings, lead, rules }
}

/** What a source shows at one moment. */
export interface SourceSignal {
  /** People seen; null when people cannot be told apart (movement only). */
  people: number | null
  /** How much of the picture is moving: 0 still, 1 everything. */
  motion: number
}

/** How much movement each activity level needs, as a share of the picture. */
export const ACTIVITY_LEVELS: Record<'low' | 'medium' | 'high', number> = { low: 0.015, medium: 0.04, high: 0.09 }

/** Movement this brief has stopped: a shot of it does not end at every still moment. */
export const QUIET_GRACE_MS = 1500

export interface SwitchMemory {
  /** When people were first counted on each source: one never counted cannot be empty. */
  countedSince: Record<StreamSourceKey, number>
  /** When each source last had someone in it. */
  seenAt: Record<StreamSourceKey, number>
  /** When the people now on each source arrived; absent while it is empty. */
  presentSince: Record<StreamSourceKey, number>
  /** Per activity rule and source (`rule|source`): when the movement now going on began. */
  activeSince: Record<string, number>
  /** Per activity rule and source: when the movement last went still; absent while it moves. */
  quietSince: Record<string, number>
  /** Per activity rule and source: the run of movement already shown, so it is not shown twice. */
  shown: Record<string, number>
  /** What is on air, which rule put it there, and since when. */
  onAir: { source: StreamSourceKey | null; ruleId: string | null; since: number }
  /** When the operator last cut by hand. */
  manualAt: number | null
  /** What the app last did. */
  event: { kind: StreamAppEvent; at: number } | null
}

export const emptyMemory = (): SwitchMemory => ({
  countedSince: {},
  seenAt: {},
  presentSince: {},
  activeSince: {},
  quietSince: {},
  shown: {},
  onAir: { source: null, ruleId: null, since: 0 },
  manualAt: null,
  event: null
})

/** A source the rules want on air, and why, in a few words for the operator. */
export interface SwitchChoice {
  source: StreamSourceKey
  ruleId: string | null
  reason: string
}

const activityRules = (settings: AutoSwitchSettings): Array<Extract<SwitchRule, { kind: 'activity' }>> =>
  settings.rules.filter((r): r is Extract<SwitchRule, { kind: 'activity' }> => r.kind === 'activity' && r.enabled)

/** The memory with one round of signals taken in. */
export const observe = (
  settings: AutoSwitchSettings,
  memory: SwitchMemory,
  signals: Readonly<Record<StreamSourceKey, SourceSignal>>,
  now: number
): SwitchMemory => {
  const m: SwitchMemory = {
    ...memory,
    countedSince: { ...memory.countedSince },
    seenAt: { ...memory.seenAt },
    presentSince: { ...memory.presentSince },
    activeSince: { ...memory.activeSince },
    quietSince: { ...memory.quietSince },
    shown: { ...memory.shown }
  }
  for (const [source, signal] of Object.entries(signals)) {
    if (signal.people !== null) {
      m.countedSince[source] ??= now
      if (signal.people > 0) {
        m.seenAt[source] = now
        m.presentSince[source] ??= now
      } else delete m.presentSince[source]
    }
  }
  for (const rule of activityRules(settings)) {
    for (const source of rule.sources) {
      const signal = signals[source]
      if (!signal) continue
      const key = `${rule.id}|${source}`
      const moving = signal.motion >= ACTIVITY_LEVELS[rule.level] && signal.people !== 0
      if (moving) {
        delete m.quietSince[key]
        m.activeSince[key] ??= now
      } else if (m.activeSince[key] !== undefined) {
        m.quietSince[key] ??= now
        // Still long enough: that run of movement is over.
        if (now - m.quietSince[key] >= QUIET_GRACE_MS) {
          delete m.activeSince[key]
          delete m.quietSince[key]
        }
      }
    }
  }
  return m
}

/** The memory after the app did something a rule can cut on. */
export const noteEvent = (memory: SwitchMemory, kind: StreamAppEvent, now: number): SwitchMemory => ({ ...memory, event: { kind, at: now } })

/**
 * The memory after the program changed: by a rule (its id), by the operator
 * (manual), or by something else, such as the switcher's own panel.
 */
export const noteCut = (
  memory: SwitchMemory,
  source: StreamSourceKey | null,
  now: number,
  by: { ruleId: string | null; manual: boolean }
): SwitchMemory => {
  if (memory.onAir.source === source && !by.manual) return memory
  const shown = { ...memory.shown }
  // A run of movement put on air has been shown, and is not shown again.
  if (by.ruleId && source) {
    const key = `${by.ruleId}|${source}`
    if (memory.activeSince[key] !== undefined) shown[key] = memory.activeSince[key]
  }
  return {
    ...memory,
    shown,
    onAir: { source, ruleId: by.ruleId, since: now },
    manualAt: by.manual ? now : memory.manualAt
  }
}

const secs = (n: number): number => Math.max(0, n) * 1000

/** What one rule wants, or null. */
const wants = (rule: SwitchRule, settings: AutoSwitchSettings, m: SwitchMemory, now: number, names: (s: StreamSourceKey) => string): SwitchChoice | null => {
  switch (rule.kind) {
    case 'cover': {
      const counted = m.countedSince[rule.watch]
      if (counted === undefined || rule.watch === rule.to) return null
      const covering = m.onAir.source === rule.to && m.onAir.ruleId === rule.id
      if (covering) {
        const back = m.presentSince[rule.watch]
        // Someone has been back long enough: the cover is no longer wanted.
        if (back !== undefined && now - back >= secs(rule.backSeconds)) return null
        return { source: rule.to, ruleId: rule.id, reason: tr('Nobody on {source}', { source: names(rule.watch) }) }
      }
      const emptySince = Math.max(m.seenAt[rule.watch] ?? counted, counted)
      if (m.presentSince[rule.watch] !== undefined) return null
      if (now - emptySince < secs(rule.afterSeconds)) return null
      return { source: rule.to, ruleId: rule.id, reason: tr('Nobody on {source}', { source: names(rule.watch) }) }
    }
    case 'activity': {
      const onIt = m.onAir.ruleId === rule.id && m.onAir.source !== null && rule.sources.includes(m.onAir.source)
      if (onIt) {
        const key = `${rule.id}|${m.onAir.source}`
        const still = m.activeSince[key] !== undefined
        if (still && now - m.onAir.since < secs(rule.maxSeconds)) {
          return { source: m.onAir.source as StreamSourceKey, ruleId: rule.id, reason: tr('Movement on {source}', { source: names(m.onAir.source as StreamSourceKey) }) }
        }
      }
      let best: { source: StreamSourceKey; since: number } | null = null
      for (const source of rule.sources) {
        if (source === settings.lead || (onIt && source === m.onAir.source)) continue
        const key = `${rule.id}|${source}`
        const since = m.activeSince[key]
        if (since === undefined || m.shown[key] === since || m.quietSince[key] !== undefined) continue
        if (now - since < secs(rule.afterSeconds)) continue
        // The one moving longest wins: it is what is happening, not a flicker.
        if (!best || since < best.since) best = { source, since }
      }
      return best ? { source: best.source, ruleId: rule.id, reason: tr('Movement on {source}', { source: names(best.source) }) } : null
    }
    case 'event': {
      if (!m.event || m.event.kind !== rule.event) return null
      if (now - m.event.at >= secs(rule.holdSeconds)) return null
      return { source: rule.to, ruleId: rule.id, reason: EVENT_REASON[rule.event] }
    }
  }
}

const EVENT_REASON: Record<StreamAppEvent, string> = {
  get scripture() { return tr('A verse went up') },
  get song() { return tr('A song started') },
  get slides() { return tr('A slide went up') },
  get media() { return tr('Media started') },
  get clear() { return tr('The screens cleared') }
}

/** What the rules want on air now, before any holding back. */
export const wanted = (
  settings: AutoSwitchSettings,
  memory: SwitchMemory,
  now: number,
  names: (s: StreamSourceKey) => string = (s) => s
): SwitchChoice | null => {
  for (const rule of settings.rules) {
    if (!rule.enabled) continue
    const choice = wants(rule, settings, memory, now, names)
    if (choice) return choice
  }
  return settings.lead ? { source: settings.lead, ruleId: null, reason: tr('Lead camera') } : null
}

/** Why a wanted change is not made yet; null when it can be made now. */
export const heldBack = (settings: AutoSwitchSettings, memory: SwitchMemory, now: number): 'manual' | 'shot' | null => {
  if (memory.manualAt !== null && now - memory.manualAt < secs(settings.manualHoldSeconds)) return 'manual'
  if (memory.onAir.source !== null && now - memory.onAir.since < secs(settings.minShotSeconds)) return 'shot'
  return null
}

/**
 * The change to make now: what the rules want, when it is not what is on
 * air and nothing holds it back. Off makes none.
 */
export const decide = (
  settings: AutoSwitchSettings,
  memory: SwitchMemory,
  now: number,
  names?: (s: StreamSourceKey) => string
): SwitchChoice | null => {
  if (settings.mode === 'off') return null
  const choice = wanted(settings, memory, now, names)
  if (!choice || choice.source === memory.onAir.source) return null
  return heldBack(settings, memory, now) ? null : choice
}
