/**
 * The action catalog: every action, the names the assistant used before it
 * had a catalog, and what the model is shown of them — a compact index for
 * the system prompt, an overview by domain, and `describe` for one action.
 */
import { inputActions } from './domains/inputs'
import { libraryActions } from './domains/library'
import { lookActions } from './domains/looks'
import { macroActions } from './domains/macros'
import { appTimerActions } from './domains/timers'
import { outputActions } from './domains/output'
import { overlayActions } from './domains/overlays'
import { scheduleActions } from './domains/schedule'
import { slideActions } from './domains/slides'
import { sourceActions } from './domains/sources'
import { streamActions } from './domains/stream'
import { systemActions } from './domains/system'
import { guidesFor } from './guide'
import { MAIN_SCOPES, RENDERER_SCOPES } from './reads'
import { signature } from './schema'
import { DOMAIN_LABELS, type ActionSpec, type Domain } from './types'

export const ACTIONS: ActionSpec[] = [
  ...libraryActions,
  ...slideActions,
  ...lookActions,
  ...overlayActions,
  ...macroActions,
  ...appTimerActions,
  ...outputActions,
  ...inputActions,
  ...scheduleActions,
  ...sourceActions,
  ...streamActions,
  ...systemActions
]

const byName = new Map(ACTIONS.map((a) => [a.name, a]))

export const actionNamed = (name: string): ActionSpec | undefined => byName.get(name)

/**
 * The assistant's tools before the catalog, still answered when a model (or
 * a conversation started on an older build) calls them by name.
 */
export const ALIASES: Record<string, { action: string; args?: (args: Record<string, unknown>) => Record<string, unknown> }> = {
  navigate: {
    action: 'open_screen',
    args: (a) => ({ screen: a.screen })
  },
  create_slides: { action: 'create_item', args: (a) => ({ name: a.name ?? 'AI slides', slides: a.slides ?? [] }) },
  go_live: { action: 'show_slide', args: (a) => ({ itemId: a.itemId, ...(a.slideIndex !== undefined ? { slide: a.slideIndex } : {}) }) },
  clear_output: { action: 'clear', args: () => ({ layer: 'all' }) },
  add_slides_to_item: { action: 'add_slides', args: (a) => ({ itemId: a.itemId, slides: a.slides }) },
  set_timer: { action: 'set_timer' },
  search_scripture: { action: 'search_scripture' },
  show_scripture: { action: 'show_scripture' },
  update_schedule: { action: 'update_schedule' },
  proofread: { action: 'proofread' },
  create_playlist: { action: 'create_playlist' },
  set_setting: { action: 'set_setting' }
}

/** A legacy `navigate` to a settings page is an `open_settings`. */
export const resolveAlias = (name: string, args: Record<string, unknown>): { action: string; args: Record<string, unknown> } | null => {
  const alias = ALIASES[name]
  if (!alias) return null
  if (name === 'navigate' && args.screen === 'settings' && typeof args.page === 'string') {
    return { action: 'open_settings', args: { page: args.page } }
  }
  return { action: alias.action, args: alias.args ? alias.args(args) : args }
}

const DOMAIN_ORDER: Domain[] = ['library', 'slides', 'props', 'messages', 'macros', 'themes', 'layouts', 'stage', 'output', 'timer', 'bible', 'transcription', 'recorder', 'stream', 'media', 'settings', 'data', 'network', 'midi', 'account', 'app', 'ui', 'assistant']

const mark = (a: ActionSpec): string => (a.risk === 'destructive' || a.confirm ? '!' : a.risk === 'live' ? '~' : a.loses ? '^' : '')

/** The index the system prompt carries: every action's signature, by domain. */
export const catalogIndex = (): string =>
  DOMAIN_ORDER.map((domain) => {
    const entries = ACTIONS.filter((a) => a.domain === domain)
    if (!entries.length) return ''
    return `${domain}: ${entries.map((a) => `${signature(a.name, a.args)}${mark(a)}`).join('; ')}`
  })
    .filter(Boolean)
    .join('\n')

/** The scopes `read` answers, one line. */
export const scopeIndex = (): string => [...Object.keys(MAIN_SCOPES), ...Object.keys(RENDERER_SCOPES)].join(', ')

/** Every domain with its actions' one-liners, or one domain. */
export const overview = (domain?: string): Record<string, unknown> => {
  const domains = DOMAIN_ORDER.filter((d) => !domain || d === domain)
  if (domain && !domains.length) return { error: `There is no domain "${domain}". Domains: ${DOMAIN_ORDER.join(', ')}.` }
  return {
    domains: Object.fromEntries(
      domains.map((d) => [
        d,
        {
          about: DOMAIN_LABELS[d],
          actions: ACTIONS.filter((a) => a.domain === d).map((a) => ({
            name: a.name,
            does: a.summary,
            ...(a.risk !== 'change' ? { risk: a.risk } : {}),
            ...(a.confirm ? { asksFirst: true } : {}),
            ...(a.loses ? { asksWhenItRemoves: true } : {})
          }))
        }
      ])
    ),
    readScopes: { ...MAIN_SCOPES, ...RENDERER_SCOPES }
  }
}

/** One action, fully: its arguments, notes and the shapes they use. */
export const describeAction = (name: string): Record<string, unknown> => {
  const alias = ALIASES[name]
  const spec = byName.get(name) ?? (alias ? byName.get(alias.action) : undefined)
  if (!spec) {
    const near = ACTIONS.filter((a) => a.name.includes(name) || name.includes(a.name.split('_')[0])).slice(0, 8).map((a) => a.name)
    return { error: `There is no action "${name}".${near.length ? ` Close: ${near.join(', ')}.` : ''} app_overview lists them all.` }
  }
  return {
    name: spec.name,
    domain: spec.domain,
    does: spec.summary,
    risk: spec.risk,
    ...(spec.confirm || spec.risk === 'destructive' ? { asksTheOperator: true } : {}),
    ...(spec.risk === 'live' ? { needsExplicit: 'Pass explicit: true only when the operator asked for this on the screens.' } : {}),
    ...(spec.loses ? { asksWhenItRemoves: 'When it would remove or overwrite something that exists, the operator is shown exactly what goes and asked first; adding is not asked.' } : {}),
    args: spec.args,
    ...(spec.notes ? { notes: spec.notes } : {}),
    ...(() => {
      const shapes = guidesFor(spec.name, spec.domain)
      return shapes.length ? { shapes } : {}
    })()
  }
}
