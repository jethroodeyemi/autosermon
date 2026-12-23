/**
 * Which video inputs are on show anywhere, and where Auto framing aims them
 * (shared/framing.ts).
 *
 * Each window says which inputs it is showing, again every few seconds while
 * it does; a window that stops saying so (closed, crashed) is forgotten
 * after a while. The operator window follows the people in the inputs that
 * are on show with Auto framing on, and nowhere else, so a camera nobody is
 * looking at is let go of and its light goes off. What it aims at is passed
 * on to every window, so the screens, the stream and the previews show the
 * same shot.
 */
import type { ServiceContext, ServiceModule } from '../context'
import type { FrameTarget, Id } from '../../shared/types'

/** A window that has not said what it shows for this long has stopped showing it. */
const SHOWING_TTL_MS = 15_000

const showing = new Map<string, { ids: Id[]; at: number }>()
let inUse: Id[] = []
let sweep: ReturnType<typeof setInterval> | null = null

const union = (): Id[] => {
  const now = Date.now()
  const ids = new Set<Id>()
  for (const [surface, s] of showing) {
    if (now - s.at > SHOWING_TTL_MS) showing.delete(surface)
    else s.ids.forEach((id) => ids.add(id))
  }
  return [...ids].sort()
}

const same = (a: readonly Id[], b: readonly Id[]): boolean => a.length === b.length && a.every((id, i) => id === b[i])

const framingModule: ServiceModule = {
  name: 'framing',
  register(context: ServiceContext) {
    const settle = (): void => {
      const next = union()
      if (same(next, inUse)) return
      inUse = next
      context.emit({ type: 'inputs:inUse', inputIds: inUse })
    }
    context.handle('inputs:showing', async (surface, inputIds) => {
      if (typeof surface !== 'string' || !surface) return
      const ids = Array.isArray(inputIds) ? inputIds.filter((id): id is Id => typeof id === 'string' && !!id) : []
      if (ids.length) showing.set(surface, { ids, at: Date.now() })
      else showing.delete(surface)
      settle()
    })
    context.handle('inputs:inUse', async () => union())
    context.handle('inputs:framing', async (frames) => {
      if (typeof frames !== 'object' || frames === null) return
      const clean: Record<Id, FrameTarget | null> = {}
      for (const [id, t] of Object.entries(frames)) {
        clean[id] =
          t && Number.isFinite(t.x) && Number.isFinite(t.y) && Number.isFinite(t.zoom) ? { x: t.x, y: t.y, zoom: t.zoom } : null
      }
      context.emit({ type: 'inputs:framing', frames: clean })
    })
    sweep = setInterval(settle, SHOWING_TTL_MS / 3)
  },
  dispose() {
    if (sweep) clearInterval(sweep)
    sweep = null
    showing.clear()
    inUse = []
  }
}

export default framingModule
