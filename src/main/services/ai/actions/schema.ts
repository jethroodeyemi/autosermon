/**
 * Argument schemas for the action catalog, and the check every call goes
 * through before it runs.
 *
 * The schemas are plain JSON Schema so `describe` can hand them to the model
 * as they are. The check is deliberately strict about names — an argument
 * the action does not take is refused with the list it does take, because a
 * model that writes `title` for `name` would otherwise get a silent no-op —
 * and forgiving about form: "12" is a number and "true" a boolean.
 */
import type { JsonSchema } from './types'

/* ---------------------------------------------------------------- builders */

type Field = JsonSchema & { optional?: boolean }

export const str = (description: string, extra: JsonSchema = {}): Field => ({ type: 'string', description, ...extra })
export const num = (description: string, extra: JsonSchema = {}): Field => ({ type: 'number', description, ...extra })
export const int = (description: string, extra: JsonSchema = {}): Field => ({ type: 'integer', description, ...extra })
export const bool = (description: string): Field => ({ type: 'boolean', description })
export const oneOf = (values: readonly string[], description: string): Field => ({
  type: 'string',
  enum: [...values],
  description
})
export const list = (items: JsonSchema, description: string, extra: JsonSchema = {}): Field => ({
  type: 'array',
  items,
  description,
  ...extra
})
/** An object with known fields. */
export const shape = (fields: Record<string, Field>, description: string): Field => ({
  ...object(fields),
  description
})
/** An object whose fields the action itself checks (a layer, a style, a patch). */
export const anyObject = (description: string): Field => ({ type: 'object', description })
/** An object, or words standing for one: a slide as its words, a background as a colour. */
export const objectOrText = (description: string): Field => ({ type: ['object', 'string'], description })
/** Anything JSON: a setting's value. */
export const anyValue = (description: string): Field => ({ description })

/** Marks a field optional. */
export const opt = (field: Field): Field => ({ ...field, optional: true })

/** A field that also takes null, which means "none" (no theme, unfiled). */
export const nullable = (field: Field): Field => ({ ...field, type: [field.type as string, 'null'] })

/** The size something is laid out for: its slides, a theme, a prop, a stage layout. */
export const pageSize = (what: string): Field => opt(objectOrText(`${what} in pixels, {width, height}; 1920×1080 unless set. What is on it is laid out for a new size.`))

/** Shorthands for the ids every domain passes around. */
export const id = (what: string): Field => str(`${what} id, from read. A unique exact name also works.`)

/** The schema of an action's arguments: required unless marked optional. */
export const object = (fields: Record<string, Field>): JsonSchema => {
  const properties: Record<string, JsonSchema> = {}
  const required: string[] = []
  for (const [key, field] of Object.entries(fields)) {
    const { optional, ...rest } = field
    properties[key] = rest
    if (!optional) required.push(key)
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false }
}

export const NO_ARGS: JsonSchema = { type: 'object', properties: {}, additionalProperties: false }

/* -------------------------------------------------------------- the check */

export type Checked = { ok: true; value: Record<string, unknown> } | { ok: false; error: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const typeName = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v === 'object' ? 'an object' : `a ${typeof v}`)

class Refusal extends Error {}

const checkValue = (schema: JsonSchema, value: unknown, path: string): unknown => {
  const type = schema.type
  // No type: anything JSON goes (a setting's value is checked by the setting).
  if (type === undefined) return value
  const types = Array.isArray(type) ? (type as string[]) : [type as string]

  if (value === null && types.includes('null')) return null
  if (value === undefined) throw new Refusal(`${path} is missing`)

  for (const t of types) {
    switch (t) {
      case 'string':
        if (typeof value === 'string') {
          const allowed = schema.enum as string[] | undefined
          if (allowed && !allowed.includes(value)) {
            // Case and spacing are forgiven; anything else is named.
            const loose = allowed.find((a) => a.toLowerCase() === value.trim().toLowerCase())
            if (loose) return loose
            throw new Refusal(`${path} must be one of ${allowed.map((a) => `"${a}"`).join(', ')}; got "${value}"`)
          }
          const max = schema.maxLength as number | undefined
          if (max !== undefined && value.length > max) throw new Refusal(`${path} is longer than ${max} characters`)
          return value
        }
        if ((typeof value === 'number' || typeof value === 'boolean') && !schema.enum) return String(value)
        break
      case 'number':
      case 'integer': {
        let n: number | null = null
        if (typeof value === 'number' && Number.isFinite(value)) n = value
        else if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) n = Number(value)
        if (n === null) break
        if (t === 'integer') n = Math.round(n)
        const min = schema.minimum as number | undefined
        const max = schema.maximum as number | undefined
        if (min !== undefined && n < min) throw new Refusal(`${path} must be at least ${min}; got ${n}`)
        if (max !== undefined && n > max) throw new Refusal(`${path} must be at most ${max}; got ${n}`)
        return n
      }
      case 'boolean':
        if (typeof value === 'boolean') return value
        if (value === 'true' || value === 'false') return value === 'true'
        break
      case 'array': {
        let arr = value
        // A model that sends one thing where a list is wanted meant a list of one.
        if (!Array.isArray(arr)) {
          if (isRecord(arr) || typeof arr === 'string' || typeof arr === 'number') arr = [arr]
          else break
        }
        const items = schema.items as JsonSchema | undefined
        const list = arr as unknown[]
        const max = schema.maxItems as number | undefined
        if (max !== undefined && list.length > max) throw new Refusal(`${path} has more than ${max} entries`)
        const min = schema.minItems as number | undefined
        if (min !== undefined && list.length < min) throw new Refusal(`${path} needs at least ${min} entr${min === 1 ? 'y' : 'ies'}`)
        return items ? list.map((entry, i) => checkValue(items, entry, `${path}[${i}]`)) : list
      }
      case 'object': {
        let record: unknown = value
        // A JSON object sent as a string (some providers only take strings for free-form objects).
        if (typeof record === 'string') {
          try {
            record = JSON.parse(record) as unknown
          } catch {
            break
          }
        }
        if (!isRecord(record)) break
        const props = schema.properties as Record<string, JsonSchema> | undefined
        if (!props) return record
        const out: Record<string, unknown> = {}
        const required = new Set((schema.required as string[] | undefined) ?? [])
        if (schema.additionalProperties === false) {
          const unknown = Object.keys(record).filter((k) => !(k in props) && record[k] !== undefined)
          if (unknown.length) {
            const known = Object.keys(props)
            throw new Refusal(
              `${path} has ${unknown.map((k) => `"${k}"`).join(', ')}, which ${unknown.length === 1 ? 'is' : 'are'} not an argument here. ` +
                (known.length ? `It takes: ${known.join(', ')}.` : 'It takes no arguments.')
            )
          }
        }
        for (const [key, sub] of Object.entries(props)) {
          const v = record[key]
          // Null is a value only where the schema takes it; elsewhere it is the same as leaving it out.
          const nullable = sub.type === undefined || (Array.isArray(sub.type) && (sub.type as string[]).includes('null'))
          if (v === undefined || (v === null && !nullable)) {
            if (required.has(key)) throw new Refusal(`${path}.${key} is required`)
            continue
          }
          out[key] = checkValue(sub, v, `${path}.${key}`)
        }
        for (const key of Object.keys(record)) {
          if (!(key in props) && schema.additionalProperties !== false) out[key] = record[key]
        }
        return out
      }
      case 'null':
        break
      default:
        return value
    }
  }
  const wanted = types.map((t) => (t === 'integer' ? 'a whole number' : t === 'array' ? 'a list' : t === 'object' ? 'an object' : `a ${t}`))
  throw new Refusal(`${path} must be ${wanted.join(' or ')}; got ${typeName(value)}`)
}

/** Checks arguments against an action's schema, returning them cleaned or a sentence saying what is wrong. */
export const checkArgs = (schema: JsonSchema, args: unknown): Checked => {
  let value: unknown = args ?? {}
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) value = {}
    else {
      try {
        value = JSON.parse(text) as unknown
      } catch {
        return { ok: false, error: 'args must be a JSON object.' }
      }
    }
  }
  try {
    const out = checkValue(schema, value, 'args')
    return { ok: true, value: (out as Record<string, unknown>) ?? {} }
  } catch (err) {
    if (err instanceof Refusal) return { ok: false, error: `${err.message}.` }
    throw err
  }
}

/** `name(a, b?, c?)`: an action as the index lists it. */
export const signature = (name: string, schema: JsonSchema): string => {
  const props = (schema.properties as Record<string, unknown> | undefined) ?? {}
  const required = new Set((schema.required as string[] | undefined) ?? [])
  const parts = Object.keys(props).map((key) => (required.has(key) ? key : `${key}?`))
  return `${name}(${parts.join(', ')})`
}
