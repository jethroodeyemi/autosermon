/**
 * The assistant's catalog against the app it drives.
 *
 * Coverage is checked, not claimed: every IPC key the window can call is
 * reached by an action, read by a scope, used by the drawer's attachments, or
 * excluded with a reason — and never both covered and excluded. Every store
 * action the screens call is mapped the same way. INVENTORY.md has to list all
 * of it. And each catalog entry has to be well-formed: a schema the checker
 * reads, an executor where it runs in main, and only real keys and actions.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { API_KEYS, type ApiKey } from '../../src/shared/ipc'
import { ACTIONS, ALIASES, actionNamed, catalogIndex, describeAction, overview, resolveAlias } from '../../src/main/services/ai/actions/catalog'
import { EXCLUDED_IPC, INTAKE_IPC, READ_IPC, STORE_COVERAGE } from '../../src/main/services/ai/actions/inventory'
import { MAIN_SCOPES, RENDERER_SCOPES } from '../../src/main/services/ai/actions/reads'
import { checkArgs } from '../../src/main/services/ai/actions/schema'
import { SETTINGS_GUIDE } from '../../src/main/services/ai/actions/settings-guide'
import { defaultSettings } from '../../src/shared/defaults'

const ROOT = process.cwd()
const inventory = readFileSync(join(ROOT, 'src/main/services/ai/actions/INVENTORY.md'), 'utf8')

const coveredByAction = new Set<string>(ACTIONS.flatMap((a) => a.ipc ?? []))

describe('every IPC key', () => {
  it('is reached by an action, read by a scope, used for attachments, or excluded with a reason', () => {
    const missing = API_KEYS.filter((key) => !coveredByAction.has(key) && !READ_IPC[key] && !INTAKE_IPC.includes(key) && !EXCLUDED_IPC[key])
    expect(missing, 'keys the assistant neither covers nor excludes').toEqual([])
  })

  it('is never both covered and excluded', () => {
    const both = (Object.keys(EXCLUDED_IPC) as ApiKey[]).filter((key) => coveredByAction.has(key) || READ_IPC[key] || INTAKE_IPC.includes(key))
    expect(both).toEqual([])
  })

  it('names only keys the schema has, with a reason worth reading', () => {
    const known = new Set<string>(API_KEYS)
    const named = [...coveredByAction, ...Object.keys(READ_IPC), ...INTAKE_IPC, ...Object.keys(EXCLUDED_IPC)]
    expect(named.filter((k) => !known.has(k))).toEqual([])
    for (const [key, why] of Object.entries(EXCLUDED_IPC)) expect(why?.length ?? 0, key).toBeGreaterThan(20)
    for (const scopes of Object.values(READ_IPC)) for (const s of scopes ?? []) expect(MAIN_SCOPES[s], s).toBeTruthy()
  })
})

describe('every store action the screens call', () => {
  const source = readFileSync(join(ROOT, 'src/renderer/src/store/index.ts'), 'utf8')
  const block = /export interface AppActions \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? ''
  const names = [...block.matchAll(/^ {2}([a-zA-Z]+)(?:\?)?:/gm)].map((m) => m[1])

  it('was found in the store', () => {
    expect(names.length).toBeGreaterThan(80)
    expect(names).toContain('createItem')
  })

  it('is covered by actions that exist, or excluded with a reason', () => {
    expect(names.filter((n) => !STORE_COVERAGE[n]), 'store actions with no entry').toEqual([])
    expect(Object.keys(STORE_COVERAGE).filter((n) => !names.includes(n)), 'entries for store actions that are gone').toEqual([])
    for (const [name, cover] of Object.entries(STORE_COVERAGE)) {
      if ('actions' in cover) for (const a of cover.actions) expect(actionNamed(a), `${name} → ${a}`).toBeTruthy()
      else expect(cover.excluded.length, name).toBeGreaterThan(10)
    }
  })
})

/**
 * The tests that run every action, once each, against the real services or
 * the real app: an action is named in one of them by `exercise('name'` (or,
 * for one that ends the app, the scripted `act('name'`). An action added to
 * the catalog fails here until it is run there.
 */
const EXERCISE_TESTS = ['tests/unit/assistant-exercise.test.ts', 'tests/e2e/108-assistant-exercise.spec.ts', 'tests/e2e/109-assistant-exercise-system.spec.ts']

describe('every action', () => {
  it('runs in an exercise test', () => {
    const named = new Set<string>()
    for (const file of EXERCISE_TESTS) {
      for (const m of readFileSync(join(ROOT, file), 'utf8').matchAll(/\b(?:exercise|act)\(\s*'([a-z_]+)'/g)) named.add(m[1])
    }
    const unexercised = ACTIONS.map((a) => a.name).filter((name) => !named.has(name))
    expect(unexercised, 'actions no exercise test runs').toEqual([])
    const unknown = [...named].filter((name) => !actionNamed(name))
    expect(unknown, 'names in the exercise tests that are not actions').toEqual([])
  })
})

describe('INVENTORY.md', () => {
  it('lists every IPC key, every action and every store action', () => {
    for (const key of API_KEYS) expect(inventory, key).toContain(`\`${key}\``)
    for (const a of ACTIONS) expect(inventory, a.name).toContain(`\`${a.name}\``)
    for (const name of Object.keys(STORE_COVERAGE)) expect(inventory, name).toContain(`\`${name}\``)
    for (const scope of [...Object.keys(MAIN_SCOPES), ...Object.keys(RENDERER_SCOPES)]) expect(inventory, scope).toContain(`\`${scope}\``)
    expect(inventory).toContain(`## Actions (${ACTIONS.length})`)
  })
})

describe('the catalog', () => {
  it('has unique names, real domains, and an executor where it runs in main', () => {
    const names = ACTIONS.map((a) => a.name)
    expect(new Set(names).size).toBe(names.length)
    for (const a of ACTIONS) {
      expect(a.name, a.name).toMatch(/^[a-z][a-z_]*$/)
      expect(a.summary.length, a.name).toBeGreaterThan(10)
      expect(a.args.type, a.name).toBe('object')
      if (a.runs === 'main') expect(typeof a.run, a.name).toBe('function')
      else expect(a.run, a.name).toBeUndefined()
      // Whatever asks the operator first says what it will do.
      if (a.risk === 'destructive' || a.confirm) expect(typeof a.describeCall === 'function' || a.summary.length > 0, a.name).toBe(true)
    }
  })

  it('covers every domain the design names', () => {
    const domains = new Set(ACTIONS.map((a) => a.domain))
    for (const d of ['library', 'slides', 'themes', 'layouts', 'stage', 'props', 'messages', 'output', 'timer', 'bible', 'transcription', 'recorder', 'media', 'settings', 'data', 'network', 'midi', 'account', 'app', 'ui', 'assistant']) {
      expect(domains.has(d as never), d).toBe(true)
    }
  })

  it('marks deleting and overwriting as destructive', () => {
    // Deleting a record, emptying Recovery, replacing the library or the settings.
    for (const a of ACTIONS) if (/^(delete|purge|uninstall)_/.test(a.name)) expect(a.risk, a.name).toBe('destructive')
    for (const name of ['remove_output', 'remove_ai_key', 'remove_speech_model', 'restore_backup', 'reset_settings', 'import_settings']) {
      expect(actionNamed(name)?.risk, name).toBe('destructive')
    }
    for (const name of ['show_slide', 'show_scripture', 'clear', 'blackout', 'set_output_live', 'show_prop', 'show_message', 'show_stage_message', 'set_timer']) {
      expect(actionNamed(name)?.risk, name).toBe('live')
    }
    // A screen's look is set-up; its blackout, on/off and monitor are the screens changing.
    const output = actionNamed('update_output')!
    expect(output.riskFor?.({ outputId: 'x', background: '#00b140' })).toBe('change')
    for (const key of ['blackout', 'enabled', 'displayId', 'windowed']) expect(output.riskFor?.({ outputId: 'x', [key]: true }), key).toBe('live')
    for (const name of ['sign_out', 'install_update', 'restart_app', 'quit_app']) expect(actionNamed(name)?.confirm, name).toBe(true)
    for (const name of ['open_url', 'open_billing', 'upgrade_plan', 'buy_translation']) expect(actionNamed(name)?.risk, name).toBe('external')
  })

  it('answers the old tool names with real actions', () => {
    for (const [name, alias] of Object.entries(ALIASES)) expect(actionNamed(alias.action), name).toBeTruthy()
    expect(resolveAlias('navigate', { screen: 'settings', page: 'ai' })).toEqual({ action: 'open_settings', args: { page: 'ai' } })
    expect(resolveAlias('go_live', { itemId: 'x', slideIndex: 2 })).toEqual({ action: 'show_slide', args: { itemId: 'x', slide: 2 } })
    expect(resolveAlias('create_slides', { name: 'N', slides: [{ text: 'a' }] })?.action).toBe('create_item')
    // The old update_schedule shape still checks.
    expect(checkArgs(actionNamed('update_schedule')!.args, { sessions: [{ name: 'Welcome', durationMinutes: 5 }] }).ok).toBe(true)
  })

  it('describes an action with its schema and the shapes it takes', () => {
    const d = describeAction('create_prop') as { args: unknown; shapes: string[]; does: string }
    expect(d.does).toMatch(/prop/)
    expect(d.shapes.join(' ')).toMatch(/1920×1080/)
    expect(d.shapes.join(' ')).toMatch(/scroll/)
    expect(describeAction('make_coffee')).toMatchObject({ error: expect.stringMatching(/no action "make_coffee"/) })
    expect((overview('props') as { domains: Record<string, unknown> }).domains).toHaveProperty('props')
  })

  it('indexes every action in a few kilobytes', () => {
    const index = catalogIndex()
    for (const a of ACTIONS) expect(index).toContain(`${a.name}(`)
    expect(index.length).toBeLessThan(16_000)
  })

  it('guides only settings that exist, by their real keys', () => {
    const settings = defaultSettings() as unknown as Record<string, unknown>
    const at = (path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), settings)
    const missing = Object.keys(SETTINGS_GUIDE).filter((path) => at(path) === undefined)
    expect(missing).toEqual([])
  })
})
