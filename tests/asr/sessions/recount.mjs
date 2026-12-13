/**
 * The count tables (model2.mjs countRaw/countTables: greet, shift, voice,
 * boundary, turnEdge, turnStart) for a config whose settings for them differ
 * from the ones the cached tables were trained with, without training the
 * classifier again: each service's raw counts, summed over the services the
 * table is trained on (each of TRAIN_IDS left out in turn, and all of them).
 */
import { load } from './common.mjs'
import { COUNT_TABLES, countRaw, countTables } from './model2.mjs'

/** The settings the count tables depend on. */
export const COUNT_KEYS = ['greetMode', 'turnSpoken', 'startSeconds', 'edgeBefore', 'edgeAfter', 'prior']

export const countKey = (p) => JSON.stringify(COUNT_KEYS.map((k) => p[k]))

/**
 * For each config (parsed) whose count settings differ from base's: { loo: { id: tables }, all: tables }
 * of the count tables alone, by config index. Configs like base: absent, unless
 * the cached tables (cached: the one trained on all) lack one of them.
 */
export const recount = (configs, base, trainIds, cached = null) => {
  // Tables trained before a count table was added (turnStart): every config gets them all.
  const stale = cached && Object.keys(COUNT_TABLES).some((name) => !cached[name])
  const wanted = configs.map((p, i) => [i, p]).filter(([, p]) => stale || countKey(p) !== countKey(base))
  if (!wanted.length) return {}
  const services = trainIds.map(load).map((s) => ({ ...s, features: s.features.map((f) => ({ ...f, followed: null })) }))
  const out = {}
  const byKey = new Map()
  for (const [i, p] of wanted) {
    const key = countKey(p)
    if (!byKey.has(key)) {
      const raws = services.map((s) => countRaw(s, p))
      const loo = Object.fromEntries(services.map((s, k) => [s.id, countTables(raws.filter((_, j) => j !== k), p)]))
      byKey.set(key, { loo, all: countTables(raws, p) })
    }
    out[i] = byKey.get(key)
  }
  return out
}

export { COUNT_TABLES }
