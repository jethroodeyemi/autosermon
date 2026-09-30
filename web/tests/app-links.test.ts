/**
 * Every autosermon.app link in the desktop app lands on a page this site has.
 *
 * The desktop opens the site from menus, dialogs and settings pages, and a
 * shipped build cannot be corrected after the fact. 1.0.0 went out opening
 * /support (never a page) from Help → Report an Issue, and /bibles and
 * /bibles/catalogs from the translations window before either existed. Each
 * was a 404 in front of a church, and nothing here noticed.
 *
 * So this reads the desktop source (../src, as plans.test.ts does) for every
 * https://autosermon.app URL, and holds each one to the routes under
 * src/app: the path has to be one this site serves, a /docs?p= id has to be a
 * doc in lib/docs, and a #anchor on /docs has to be a heading slug that doc
 * renders. A link to a page that is only a redirect fails too: redirects are
 * for builds already shipped (next.config.ts), not for new code.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ALL_DOCS } from '../src/lib/content'
import { sectionIds } from '../src/lib/search'

const DESKTOP_SRC = resolve(process.cwd(), '..', 'src')
const SITE_APP = resolve(process.cwd(), 'src', 'app')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

/* ------------------------------------------------------------ the site */

/** Each route as its segments: every page.tsx and route.ts, with route groups such as (site) removed. */
const ROUTES: string[][] = walk(SITE_APP)
  .filter((file) => /^(page\.tsx|route\.ts)$/.test(basename(file)))
  .map((file) =>
    relative(SITE_APP, dirname(file))
      .split(sep)
      .filter((seg) => seg && !/^\(.*\)$/.test(seg))
  )

/** Whether one route answers a path, honouring [param], [...catchAll] and [[...optional]]. */
function routeMatches(route: string[], path: string[]): boolean {
  for (let i = 0; i < route.length; i++) {
    const seg = route[i]
    if (/^\[\[\.\.\..+\]\]$/.test(seg)) return true
    if (/^\[\.\.\..+\]$/.test(seg)) return path.length > i
    if (i >= path.length) return false
    if (/^\[.+\]$/.test(seg)) continue
    if (seg !== path[i]) return false
  }
  return route.length === path.length
}

/**
 * Whether the site serves a path.
 *
 * Under /api the desktop also holds base URLs (the AI gateway's
 * https://autosermon.app/api/v1) that it appends endpoints to, so there a path
 * with any route beneath it counts.
 */
function served(pathname: string): boolean {
  const path = pathname.split('/').filter(Boolean)
  if (ROUTES.some((route) => routeMatches(route, path))) return true
  if (path[0] === 'api') return ROUTES.some((route) => path.every((seg, i) => route[i] === seg))
  return false
}

/* --------------------------------------------------------- the desktop */

interface AppLink {
  file: string
  line: number
  url: URL
}

/**
 * Every https://autosermon.app URL written into the desktop source.
 *
 * The host has to be exactly autosermon.app, so clerk.autosermon.app and
 * hello@autosermon.app are not links to this site. A template literal is cut
 * at its first `${`: what follows is filled in at run time.
 */
function appLinks(): AppLink[] {
  const out: AppLink[] = []
  const files = walk(DESKTOP_SRC).filter((f) => ['.ts', '.tsx', '.html', '.mts'].includes(extname(f)))
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    lines.forEach((text, i) => {
      for (const m of text.matchAll(/https:\/\/autosermon\.app(?![\w.-])([^\s'"`<>)\]]*)/g)) {
        const rest = m[1].split('${')[0]
        out.push({ file: relative(DESKTOP_SRC, file), line: i + 1, url: new URL(`https://autosermon.app${rest}`) })
      }
    })
  }
  return out
}

const LINKS = appLinks()
const where = (l: AppLink): string => `${l.file}:${l.line} ${l.url.href}`

/**
 * Paths the workspace opener in account.ts appends to the gateway.
 *
 * `account:openWorkspace` builds `${GATEWAY}${path}` from literals, which the
 * URL scan above cannot see.
 */
const ACCOUNT = readFileSync(join(DESKTOP_SRC, 'main', 'services', 'account.ts'), 'utf8')
const WORKSPACE_PATHS = [...ACCOUNT.matchAll(/'(\/workspace[^']*)'/g)].map((m) => m[1])

describe('the desktop only links to pages this site has', () => {
  it('finds the links it is meant to check', () => {
    // A scan that silently found nothing would pass every assertion below.
    const paths = new Set(LINKS.map((l) => l.url.pathname))
    for (const expected of ['/docs', '/contact', '/changelog', '/bibles', '/bibles/catalogs']) {
      expect(paths, `no desktop link to ${expected} was found`).toContain(expected)
    }
    expect(WORKSPACE_PATHS).toContain('/workspace/billing')
  })

  it('every path is a route the site serves', () => {
    const dead = LINKS.filter((l) => !served(l.url.pathname)).map(where)
    expect(dead).toEqual([])
  })

  it('every workspace page the account opener names exists', () => {
    const dead = WORKSPACE_PATHS.filter((p) => !served(p))
    expect(dead).toEqual([])
  })

  it('every /docs?p= names a doc, and every #anchor a heading in it', () => {
    // An unknown ?p= is not a 404: /docs quietly shows its first doc, which is worse.
    const problems: string[] = []
    for (const link of LINKS.filter((l) => l.url.pathname === '/docs')) {
      const id = link.url.searchParams.get('p')
      const anchor = link.url.hash.slice(1)
      if (id === null) {
        if (anchor) problems.push(`${where(link)}: an anchor without ?p= lands on the first doc`)
        continue
      }
      const doc = ALL_DOCS.find((d) => d.id === id)
      if (!doc) problems.push(`${where(link)}: there is no doc "${id}"`)
      else if (anchor && !sectionIds(doc.sections).includes(anchor)) {
        problems.push(`${where(link)}: no heading in "${id}" has the anchor "${anchor}"`)
      }
    }
    expect(problems).toEqual([])
  })
})

describe('the route matcher', () => {
  it('serves the pages and API routes the site has, and nothing it does not', () => {
    expect(served('/')).toBe(true)
    expect(served('/docs')).toBe(true)
    expect(served('/workspace/billing')).toBe(true)
    expect(served('/sign-in')).toBe(true)
    expect(served('/sign-in/factor-one')).toBe(true)
    expect(served('/api/v1/releases/latest')).toBe(true)
    expect(served('/api/v1/devices/abc')).toBe(true)
    expect(served('/api/v1')).toBe(true)
    expect(served('/support')).toBe(false)
    expect(served('/docs/http-api')).toBe(false)
    expect(served('/api/v2')).toBe(false)
  })
})
