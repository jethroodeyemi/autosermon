/**
 * Looks: what every audience screen shows, saved under a name and switched to
 * in one go — ProPresenter's Looks.
 *
 * A look holds, for each audience screen, which of the program's layers it
 * paints and the themes it sets slides, scripture and AI notes in. A church
 * keeps one for the sermon (slides full screen everywhere), one for worship
 * (the livestream with lyrics as a lower third), one for announcements (props
 * and messages only), and a slide action switches between them as the slides
 * go live.
 *
 * The screens themselves keep the fields a look sets (`Output.layers`,
 * `themeId`, `scriptureLayoutId`, `notesLayoutId`): that is what every
 * renderer already reads. A look is written onto them when it goes live, and a
 * change made to a screen while a look is live is written back into that look,
 * so the two never disagree. Stage screens paint a stage layout, so no look
 * touches them.
 *
 * Pure: the program service keeps them, and the tests read them here.
 */
import type { Id, Look, LookScreen, Output } from './types'
import { coerceOutputLayers } from './props'
import { isStageOutput } from './stage'
import { makeId } from './defaults'

/** The longest look name kept. */
export const LOOK_NAME_MAX = 60
/** More looks than any church switches between in a morning. */
export const MAX_LOOKS = 40

/** What a screen shows now, as a look keeps it. */
export const lookScreenOf = (output: Output): LookScreen => ({
  layers: coerceOutputLayers(output.layers),
  themeId: output.themeId ?? null,
  scriptureLayoutId: output.scriptureLayoutId ?? null,
  notesLayoutId: output.notesLayoutId ?? null
})

/** A look made from the audience screens as they are. */
export const lookFromOutputs = (name: string, outputs: readonly Output[], id: Id = makeId()): Look => ({
  id,
  name: cleanName(name) || 'Look',
  screens: Object.fromEntries(outputs.filter((o) => !isStageOutput(o)).map((o) => [o.id, lookScreenOf(o)]))
})

const sameScreen = (a: LookScreen, b: LookScreen): boolean =>
  a.themeId === b.themeId &&
  a.scriptureLayoutId === b.scriptureLayoutId &&
  a.notesLayoutId === b.notesLayoutId &&
  a.layers.media === b.layers.media &&
  a.layers.slides === b.layers.slides &&
  (a.layers.videoInput !== false) === (b.layers.videoInput !== false) &&
  a.layers.props === b.layers.props &&
  a.layers.messages === b.layers.messages

/**
 * The screens with a look written onto them.
 *
 * Each audience screen the look names takes its layers and themes; a stage
 * screen, or a screen the look was made before, keeps what it has. The very
 * same array comes back when nothing changes.
 */
export const applyLook = (look: Look, outputs: readonly Output[]): Output[] => {
  let changed = false
  const next = outputs.map((o) => {
    const screen = look.screens[o.id]
    if (!screen || isStageOutput(o) || sameScreen(lookScreenOf(o), screen)) return o
    changed = true
    return {
      ...o,
      layers: { ...screen.layers },
      themeId: screen.themeId,
      scriptureLayoutId: screen.scriptureLayoutId,
      notesLayoutId: screen.notesLayoutId
    }
  })
  return changed ? next : (outputs as Output[])
}

/** The look with one screen as it is now: how a change made to a screen reaches the live look. */
export const withScreen = (look: Look, output: Output): Look => {
  if (isStageOutput(output)) return look
  const screen = lookScreenOf(output)
  const had = look.screens[output.id]
  if (had && sameScreen(had, screen)) return look
  return { ...look, screens: { ...look.screens, [output.id]: screen } }
}

/** Every look without a screen that has been removed. */
export const withoutScreen = (looks: readonly Look[], outputId: Id): Look[] =>
  looks.map((l) => {
    if (!(outputId in l.screens)) return l
    const screens = { ...l.screens }
    delete screens[outputId]
    return { ...l, screens }
  })

/** Whether the screens are exactly as the look has them: false once one has been changed by hand. */
export const lookIsShowing = (look: Look, outputs: readonly Output[]): boolean =>
  outputs.every((o) => {
    const screen = look.screens[o.id]
    return !screen || isStageOutput(o) || sameScreen(lookScreenOf(o), screen)
  })

const cleanName = (raw: unknown): string =>
  typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, LOOK_NAME_MAX) : ''

const idOrNull = (v: unknown): Id | null => (typeof v === 'string' && v.trim() && v.length <= 200 ? v : null)

/**
 * A look read from anywhere — a file, the operator's window, the LAN API —
 * or null when it is not one. Screens that cannot be read are left out.
 */
export const coerceLook = (raw: unknown): Look | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const id = idOrNull(r.id)
  const name = cleanName(r.name)
  if (!id || !name) return null
  const screens: Record<Id, LookScreen> = {}
  if (typeof r.screens === 'object' && r.screens !== null && !Array.isArray(r.screens)) {
    for (const [outputId, s] of Object.entries(r.screens as Record<string, unknown>)) {
      if (!idOrNull(outputId) || typeof s !== 'object' || s === null || Array.isArray(s)) continue
      const v = s as Record<string, unknown>
      screens[outputId] = {
        layers: coerceOutputLayers(v.layers),
        themeId: idOrNull(v.themeId),
        scriptureLayoutId: idOrNull(v.scriptureLayoutId),
        notesLayoutId: idOrNull(v.notesLayoutId)
      }
    }
  }
  return { id, name, screens }
}

/** A list of looks, each read as above, ids made unique and the count capped. */
export const coerceLooks = (raw: unknown): Look[] => {
  if (!Array.isArray(raw)) return []
  const out: Look[] = []
  const seen = new Set<Id>()
  for (const entry of raw) {
    if (out.length >= MAX_LOOKS) break
    const look = coerceLook(entry)
    if (!look || seen.has(look.id)) continue
    seen.add(look.id)
    out.push(look)
  }
  return out
}

/** A name not yet taken: "Worship", then "Worship 2". */
export const freeLookName = (looks: readonly Look[], wanted: string): string => {
  const base = cleanName(wanted) || 'Look'
  const taken = new Set(looks.map((l) => l.name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}
