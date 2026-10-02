/**
 * Whether the operator's own words hold a decision an action needs.
 *
 * A schedule's start, its triggers, where an import goes: these are the
 * operator's to decide, and an action asks for them (NeedsAnswer) when the
 * call leaves them out. A model can also fill them in itself — a 10:30 start
 * nobody mentioned, "trigger: null" on every session — so a value in the
 * call counts only when what the operator said speaks to it. These read the
 * operator's last few messages for that, generously: a miss costs one
 * question, and once the operator has answered an action's question their
 * answer stands whatever its words (the assistant stops passing `said`).
 */

/** "10:30", "10.30am", "10 am", "from 6", "at half ten". */
const CLOCK = /\b\d{1,2}[:.]\d{2}\s*(?:am|pm)?\b|\b\d{1,2}\s*(?:am|pm|o'?clock)\b|\b(?:at|from|starting)\s+(?:half (?:past )?)?\d{1,2}\b|\bat (?:half|quarter) (?:past |to )?\w+/i

/** "when it is started", "from the start", "no set time", "untimed". */
const UNTIMED = /\bwhen (?:it |we |i |you |they )?(?:is |are |get |gets )?start|\bfrom (?:the )?start|\bonce (?:it |we )?start|\buntimed\b|\bno (?:set |fixed |clock |start )*times?\b|\bwhenever\b/i

/** Whether the operator said how a schedule starts: a clock time, or from when it is started. */
export const saidStart = (said: string): boolean => CLOCK.test(said) || UNTIMED.test(said)

/** Words about a slide going up when a session starts. */
const TRIGGER_WORDS = /\b(?:triggers?|slides?|goes? up|go up|put up|puts up|goes? live|comes? up|timer)\b/i

/** "no triggers", "no slide triggers", "without slides". */
const NO_TRIGGERS = /\b(?:no|without|none|nothing)\b.{0,40}\b(?:triggers?|slides?)\b|\b(?:triggers?|slides?)\b.{0,20}\b(?:none|no)\b/i

/** The parts of what was said, split at sentences and clauses: "worship 20 minutes, and start the timer…" is two. */
const clauses = (said: string): string[] =>
  said
    .toLowerCase()
    .split(/[.!?;,\n]+|\band\b|\bthen\b/)
    .map((c) => c.trim())
    .filter(Boolean)

const nameWords = (name: string): string[] =>
  name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2)

/**
 * Whether the operator said what goes up when this session starts: in a part
 * of what they said that names it and speaks of a slide or trigger, or in a
 * "no triggers" said of the whole schedule.
 */
export const saidTrigger = (said: string, session: string): boolean => {
  const parts = clauses(said)
  if (parts.some((p) => NO_TRIGGERS.test(p) && !/\bfor\b/.test(p))) return true
  const words = nameWords(session)
  // "No triggers for worship or announcements" names its sessions after "for".
  return parts.some((p) => TRIGGER_WORDS.test(p) && words.some((w) => p.includes(w)))
}

/** Whether the operator said where an import goes: a folder or item by name, a new item, or into something. */
export const saidWhere = (said: string, names: string[]): boolean => {
  const lower = said.toLowerCase()
  if (/\bnew item\b|\bno folder\b|\bits own (?:item|folder)\b|\binto\b|\b(?:add|append|put)\b.{0,30}\b(?:to|in|into|onto|at the end of)\b/.test(lower)) return true
  return names.some((n) => n.trim().length > 2 && lower.includes(n.trim().toLowerCase()))
}

/** Whether the operator named what to bring in: these names, or all of it. */
export const saidWhich = (said: string, names: string[]): boolean => {
  const lower = said.toLowerCase()
  return /\b(?:all|every|everything|the lot|whole)\b/.test(lower) || names.some((n) => n.trim().length > 1 && lower.includes(n.trim().toLowerCase()))
}
