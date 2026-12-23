/**
 * This window's side of Auto framing (shared/framing.ts): which video inputs
 * it is showing, told to the app so the operator window follows the people
 * in those and no others, and where the app says each followed input aims.
 *
 * One of each for the whole window, however many surfaces show an input: a
 * screen, the previews and the editor can all show the same camera.
 */
import type { FrameTarget, Id } from '@shared/types'

/** How often a window says again what it shows, so the app knows it still does. */
const HEARTBEAT_MS = 5000
/** Mounts and unmounts in one render come and go together. */
const SETTLE_MS = 100

const surface = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
const shown = new Map<Id, number>()
let told = ''
let settleTimer: ReturnType<typeof setTimeout> | undefined
let heartbeat: ReturnType<typeof setInterval> | undefined

const api = (): Window['autosermon'] | null => (typeof window !== 'undefined' && window.autosermon ? window.autosermon : null)

const tell = (force = false): void => {
  const ids = [...shown.keys()].sort()
  const key = ids.join('\n')
  if (!force && key === told) return
  told = key
  void api()?.['inputs:showing'](surface, ids).catch(() => undefined)
  clearInterval(heartbeat)
  heartbeat = ids.length ? setInterval(() => tell(true), HEARTBEAT_MS) : undefined
}

/** This window shows `id` until the returned function is called. */
export const showInput = (id: Id): (() => void) => {
  shown.set(id, (shown.get(id) ?? 0) + 1)
  clearTimeout(settleTimer)
  settleTimer = setTimeout(() => tell(), SETTLE_MS)
  let done = false
  return () => {
    if (done) return
    done = true
    const n = (shown.get(id) ?? 1) - 1
    if (n > 0) shown.set(id, n)
    else shown.delete(id)
    clearTimeout(settleTimer)
    settleTimer = setTimeout(() => tell(), SETTLE_MS)
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // Closed: shown nowhere, at once rather than when the app stops hearing from it.
  window.addEventListener('pagehide', () => {
    shown.clear()
    tell()
  })
}

/* ------------------------------------------------------------- targets */

const targets = new Map<Id, FrameTarget>()
const listeners = new Map<Id, Set<() => void>>()
let bridged = false

const bridge = (): void => {
  const a = api()
  if (bridged || !a?.on) return
  bridged = true
  a.on((e) => {
    if (e.type !== 'inputs:framing') return
    for (const [id, t] of Object.entries(e.frames)) {
      const before = targets.get(id)
      if (t) targets.set(id, t)
      else targets.delete(id)
      if (before?.x === t?.x && before?.y === t?.y && before?.zoom === t?.zoom) continue
      listeners.get(id)?.forEach((fn) => fn())
    }
  })
}

/** Where Auto framing aims `id` now; null when it is not following it. */
export const followedTarget = (id: Id): FrameTarget | null => {
  bridge()
  return targets.get(id) ?? null
}

/** Calls `fn` whenever Auto framing aims `id` somewhere new. */
export const onFollowed = (id: Id, fn: () => void): (() => void) => {
  bridge()
  let set = listeners.get(id)
  if (!set) listeners.set(id, (set = new Set()))
  set.add(fn)
  return () => {
    set.delete(fn)
    if (!set.size) listeners.delete(id)
  }
}
