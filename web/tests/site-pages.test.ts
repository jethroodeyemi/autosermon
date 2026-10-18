/**
 * Every page the browser can reach: the marketing site, the auth pages, device
 * activation and the workspace.
 *
 * Nothing under `web/src/app` had a test before this file. The gateway suite
 * covers `/api/v1/*` and the plan suites cover the PlanTier rules, but
 * no test had ever asked whether a page renders, whether it renders the same
 * figures the gateway enforces, or whether a signed-out visitor is really kept
 * out of the workspace. Those are three different ways to ship a site that
 * looks finished and is not:
 *
 *   - a page that 500s, which only a visitor would discover;
 *   - a pricing page whose prices were typed in by hand and have since drifted
 *     from the PlanTier table, so the site sells an allowance the gateway refuses;
 *   - a workspace route that renders for someone who is not signed in.
 *
 * So the assertions here are deliberately about *effects*, not existence.
 * Every figure on the pricing page, the plan table in the workspace, the
 * download links and the docs sidebar is compared against the module that
 * defines it, so adding a plan bullet or renaming a platform without touching
 * the page fails here rather than in front of a church.
 *
 * Running it (the database migrated, so the PlanTier table holds the tiers):
 *
 *   docker compose up -d && npx prisma migrate dev && npm run dev     # in web/
 *   npx vitest run tests/site-pages.test.ts
 *
 * Skipped wholesale when the dev server is not up, so `npm test` still works
 * for the pure unit suites. The signed-in half additionally needs the Clerk
 * dev instance; it skips itself if the sign-in does not complete.
 */
import { PrismaClient, type Plan, type SubscriptionStatus } from '@prisma/client'
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  ALL_DOCS,
  APP_VERSION,
  CONTACTS,
  DOC_GROUPS,
  DOWNLOADS,
  FAQ,
  FEATURES,
  FEATURE_ROWS,
  FOOTER,
  NAV,
  RELEASES,
  STEPS
} from '../src/lib/content'
import { faqId, sectionIds } from '../src/lib/search'
import {
  CONTACT_EMAIL,
  builtInCatalog,
  catalogFrom,
  formatPlanPrice,
  monthlyFigure,
  planInForce,
  windowStart,
  yearlySaving,
  type PlanCatalog,
  type PlanDef
} from '../src/lib/plans'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from '../src/lib/cloud'
import { LEGAL_DOCS } from '../src/lib/legal'
import {
  BIBLE_SOURCES,
  CATALOG_EXAMPLE,
  CATALOG_FIELDS,
  IMPORT_FORMATS,
  OFFICIAL_TRANSLATIONS,
  PUBLISHERS
} from '../src/lib/bible-sources'

const BASE = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const prisma = new PrismaClient()

/** Clerk dev instance; `+clerk_test` addresses accept the fixed code below. */
const MEMBER_EMAIL = 'autosermon+clerk_test@example.com'
const MEMBER_PASSWORD = 'Sermon!Test9421'
const MEMBER_CODE = '424242'

/** Prefix on everything this spec writes, so parallel suites cannot collide. */
const TAG = `site-pages-${Date.now().toString(36)}`

const LONG = 60_000
const SLOW = 120_000

/* ------------------------------------------------------------------ http */

interface Res {
  status: number
  /** As sent, which for Next's own redirects is a relative path. */
  location: string | null
  body: string
}

/** A GET that does not follow redirects — the redirect *is* the assertion. */
async function raw(path: string): Promise<Res> {
  const res = await fetch(`${BASE}${path}`, { redirect: 'manual' })
  return { status: res.status, location: res.headers.get('location'), body: await res.text() }
}

/** React escapes text into HTML; titles need it undone before comparing. */
const decode = (s: string): string =>
  s
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

const titleOf = (html: string): string => decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '')

/* ----------------------------------------------------------------- plans */

/** The tiers as the database holds them now: what every page must agree with. */
const readCatalog = async (): Promise<PlanCatalog> =>
  catalogFrom(await prisma.planTier.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }))

/** "$14", in the tier's currency. */
const money = (plan: PlanDef, minor: number): string => formatPlanPrice(minor, plan.price.currency)

/** Polls until a page agrees with the table: each cached read of it lives 30 seconds. */
async function until(what: string, check: () => Promise<boolean>, ms = 45_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check().catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`gave up waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

/** Collapses the whitespace JSX indentation leaves in rendered text. */
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim()

/* --------------------------------------------------------------- browser */

/**
 * Everything the signed-in tests need is resolved here, at module scope.
 *
 * `it.skipIf` is evaluated while tests are collected, which happens before any
 * hook runs — deciding in `beforeAll` whether the Clerk session exists would
 * skip the entire signed-in half every time.
 */
const up: boolean = await fetch(`${BASE}/`)
  .then((r) => r.ok)
  .catch(() => false)

let browser: Browser | null = null
let anon: BrowserContext | null = null
let member: BrowserContext | null = null
/**
 * One page left open on the workspace for the whole run.
 *
 * Clerk's `__session` cookie is a short-lived JWT that the client renews from
 * inside an open page. With every page closed between tests the token expires,
 * the next server render correctly decides nobody is signed in, and the
 * signed-in tests fail for a reason that has nothing to do with the product.
 */
let keepalive: Page | null = null
/** False when the Clerk sign-in did not complete; the signed-in half skips. */
let signedIn = false
/** The account rows behind MEMBER_EMAIL, so page figures can be checked. */
let memberUserId = ''
let memberOrgId = ''

async function signIn(page: Page): Promise<void> {
  await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' })
  // The fields are React-controlled and the submit button is disabled until
  // state says an email is present, so typing before hydration types into a
  // node nothing is listening to and the form can never be submitted.
  await hydrated(page.getByLabel('Email'))
  await page.getByLabel('Email').fill(MEMBER_EMAIL)
  await page.locator('#auth-password').fill(MEMBER_PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()

  /*
   * The Clerk instance decides the first factor and ClerkAuthForm follows it:
   * a password instance lands on /workspace directly, a passwordless one asks
   * for an emailed code. Wait for whichever arrives rather than assuming.
   */
  const code = page.getByLabel('Verification code')
  await Promise.race([
    code.waitFor({ timeout: 30_000 }),
    page.waitForURL('**/workspace', { timeout: 30_000 })
  ])
  if (await code.isVisible().catch(() => false)) {
    await code.fill(MEMBER_CODE)
    await page.getByRole('button', { name: 'Continue' }).click()
  }
  await page.waitForURL('**/workspace', { timeout: 30_000 })
}

/** The tiers at the start of the run; the suite that switches one off restores them. */
const catalog: PlanCatalog = up ? await readCatalog() : builtInCatalog()

if (up) {
  browser = await chromium.launch({ headless: true })
  anon = await browser.newContext()
  member = await browser.newContext()

  const page = await member.newPage()
  try {
    await signIn(page)
    signedIn = true
    keepalive = page
    const m = await prisma.membership.findFirst({ where: { user: { email: MEMBER_EMAIL } } })
    memberUserId = m?.userId ?? ''
    memberOrgId = m?.organizationId ?? ''
  } catch (err) {
    console.error('site-pages: Clerk sign-in did not complete; signed-in tests skipped.', err)
    await page.close()
  }
}

/** True when the signed-in half cannot run. */
const noSession = !up || !signedIn

/** Whether the server takes payments: an unsigned checkout is 401 there, and 503 without a Stripe key. */
const serverStripe: boolean =
  up &&
  (await fetch(`${BASE}/api/v1/billing/checkout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    .then((r) => r.status !== 503)
    .catch(() => false))

afterAll(async () => {
  // Only rows this spec created: other suites run against the same database.
  await prisma.contactMessage.deleteMany({ where: { email: { startsWith: TAG } } }).catch(() => undefined)
  await prisma.deviceCode.deleteMany({ where: { installId: { startsWith: TAG } } }).catch(() => undefined)
  await prisma.$disconnect()
  await keepalive?.close()
  await browser?.close()
})

/** A fresh page in the signed-out context. */
const anonPage = async (path: string): Promise<Page> => {
  const page = await anon!.newPage()
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' })
  return page
}

/** A fresh page carrying the signed-in session. */
const memberPage = async (path: string): Promise<Page> => {
  const page = await member!.newPage()
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' })
  return page
}

/**
 * Waits for React to hydrate a node before anything clicks it.
 *
 * Server-rendered markup is clickable long before its handlers are attached,
 * and a click that lands in that window either does nothing or — on a form —
 * fires a native submit that navigates away. React stamps its own internal
 * props onto every host node it hydrates, which is the one honest signal that
 * the element is really live.
 */
async function hydrated(locator: Locator): Promise<void> {
  const el = locator.first()
  await el.waitFor({ state: 'attached', timeout: 30_000 })
  const deadline = Date.now() + 30_000
  for (;;) {
    const live = await el.evaluate((node) => Object.keys(node).some((k) => k.startsWith('__react')))
    if (live) return
    if (Date.now() > deadline) throw new Error('React never hydrated the element under test')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

const count = async (locator: Locator): Promise<number> => locator.count()

/* ================================================================== tests */

describe('every public page renders', () => {
  const PUBLIC: Array<[string, string]> = [
    ['/', 'AutoSermon — the verse is on screen before the pastor finishes the sentence'],
    ['/pricing', 'Pricing — AutoSermon'],
    ['/features', 'Features — AutoSermon'],
    ['/docs', 'Documentation — AutoSermon'],
    ['/changelog', 'Changelog — AutoSermon'],
    ['/contact', 'Contact — AutoSermon'],
    ['/download', 'Download — AutoSermon'],
    ['/bibles', 'Bible sources — AutoSermon'],
    ['/bibles/catalogs', 'Translation catalogues — AutoSermon'],
    ['/sign-in', 'Sign in — AutoSermon'],
    ['/sign-up', 'Create account — AutoSermon'],
    ['/sso-callback', 'Signing in — AutoSermon']
  ]

  // The title comes from each page's own `metadata`, so matching it proves the
  // page itself rendered rather than an error boundary or the wrong route.
  it.skipIf(!up).each(PUBLIC)(
    '%s answers 200 as itself',
    async (path, title) => {
      const res = await raw(path)
      expect(res.status, path).toBe(200)
      expect(titleOf(res.body), path).toBe(title)
    },
    LONG
  )

  it.skipIf(!up)('an unknown path is a 404, not a soft landing on the home page', async () => {
    const res = await raw('/definitely-not-a-page')
    expect(res.status).toBe(404)
  }, LONG)

  it.skipIf(!up)('every link in the header and footer goes somewhere real', async () => {
    const hrefs = [
      ...NAV.map(([href]) => href),
      ...FOOTER.flatMap((col) => col.links.map(([, href]) => href).filter((h): h is string => Boolean(h)))
    ]
    for (const href of new Set(hrefs)) {
      const res = await raw(href)
      // /workspace answers 307 to the sign-in page; everything else is a page.
      expect([200, 307], `${href} answered ${res.status}`).toContain(res.status)
    }
  }, LONG)

  it.skipIf(!up)('the marketing shell is on the site and nowhere else', async () => {
    const blurb = 'Scripture on screen while the sermon is still happening.'
    expect(decode((await raw('/pricing')).body)).toContain(blurb)
    // Auth and activation sit outside (site) deliberately: a header full of
    // marketing links is the last thing a half-finished sign-in needs.
    expect(decode((await raw('/sign-in')).body)).not.toContain(blurb)
  }, LONG)
})

describe('home page', () => {
  it.skipIf(!up)('renders the three steps and every feature cell from content.ts', async () => {
    const page = await anonPage('/')
    const text = norm(await page.locator('main').innerText())
    for (const step of STEPS) {
      expect(text, step.title).toContain(step.title)
      expect(text, step.body).toContain(norm(step.body))
    }
    for (const f of FEATURES) {
      expect(text, f.title).toContain(f.title)
      expect(text, f.body).toContain(norm(f.body))
    }
    await page.close()
  }, LONG)

  it.skipIf(!up)('the mini plan cards quote the tiers on sale, not a typed-in copy', async () => {
    const page = await anonPage('/')
    // The nav and footer also link to /pricing, but only the teaser cards carry
    // a plan name and a price, so matching on those isolates them.
    const cards = (await page.locator('a[href="/pricing"]').allInnerTexts()).map(norm)
    for (const plan of catalog.sellable()) {
      const want = `${money(plan, plan.price.monthly)}${plan.price.monthly === 0 ? ' forever' : ' / mo'}`
      const card = cards.find((t) => t.startsWith(plan.name) && t.includes(want))
      expect(card, `no mini card for ${plan.id} showing "${want}"`).toBeTruthy()
      // The teaser is the first three bullets verbatim — if a bullet is added
      // to the tier the teaser changes with it, which catches a hardcode.
      expect(card, plan.id).toContain(norm(plan.bullets.slice(0, 3).join(' · ')))
    }
    // A quoted tier is a conversation, so it has no card here.
    for (const plan of catalog.offered().filter((p) => p.quoted)) {
      expect(cards.some((t) => t.startsWith(plan.name)), plan.id).toBe(false)
    }
    await page.close()
  }, LONG)
})

describe('pricing page figures come from the PlanTier table', () => {
  it.skipIf(!up).each(catalog.offered().map((p) => p.id))(
    'the %s card matches its plan definition exactly',
    async (id) => {
      const plan = catalog.byId(id)!
      const page = await anonPage('/pricing')
      const card = page.locator(`[data-plan="${id}"]`)
      expect(await count(card), id).toBe(1)

      expect(norm(await card.locator('h2').innerText())).toBe(plan.name)
      expect(norm(await card.innerText())).toContain(norm(plan.blurb))

      // Monthly is the default view, so the amount must be the raw price —
      // except for a plan that is quoted rather than sold, which must show no
      // figure at all. Rendering Scale's price 0 as "$0 forever" advertised
      // multi-site and priority support at no charge.
      const price = norm(await card.locator('div').first().innerText())
      if (!plan.quoted) {
        expect(price, id).toContain(money(plan, plan.price.monthly))
        expect(price, id).toContain(plan.price.monthly === 0 ? 'forever' : '/ month')
      } else {
        expect(price, id).not.toContain('$')
      }
      // The badge follows the row's featured flag, not a tier picked in code.
      expect(await count(card.getByText('Recommended', { exact: true })), id).toBe(plan.featured ? 1 : 0)

      // Exact array equality: a bullet added or reworded on either side fails.
      const bullets = (await card.locator('li').allTextContents()).map((t) => t.replace('✓', '').trim())
      expect(bullets).toEqual([...plan.bullets])

      await page.close()
    },
    LONG
  )

  it.skipIf(!up)('a quoted tier, Scale as seeded, is quoted rather than sold', async () => {
    const page = await anonPage('/pricing')
    for (const plan of catalog.offered().filter((p) => p.quoted)) {
      const card = page.locator(`[data-plan="${plan.id}"]`)
      // Being quoted has to keep it out of everything that sells. A /sign-up
      // link here starts a checkout for a plan Stripe has no price for.
      expect(await count(card.locator('a[href="/sign-up"]')), plan.id).toBe(0)
      const cta = card.locator('a[href^="mailto:"]')
      expect(await cta.getAttribute('href')).toContain(CONTACT_EMAIL)
      expect(norm(await card.innerText())).toContain('By arrangement')
    }

    // Every plan that IS sold offers the real call to action.
    for (const plan of catalog.sellable()) {
      expect(await count(page.locator(`[data-plan="${plan.id}"] a[href="/sign-up"]`)), plan.id).toBe(1)
    }
    await page.close()
  }, LONG)

  it.skipIf(!up)('the yearly toggle applies the yearly prices the table holds', async () => {
    const page = await anonPage('/pricing')
    const yearly = page.getByRole('tab', { name: /Yearly/ })
    // The switch names the largest saving on sale: −10% for the seeded tiers.
    expect(norm(await yearly.innerText())).toContain(`−${yearlySaving(catalog.offered())}%`)
    await hydrated(yearly)
    await yearly.click()
    // Wait for the rerender rather than assuming the click landed.
    const first = catalog.sellable().find((p) => p.price.yearly !== null)!
    await page
      .locator(`[data-plan="${first.id}"]`)
      .getByText(money(first, monthlyFigure(first, 'yearly')), { exact: true })
      .waitFor({ timeout: 15_000 })

    for (const plan of catalog.offered()) {
      const text = norm(await page.locator(`[data-plan="${plan.id}"]`).innerText())
      // Free has nothing to discount and must not sprout a yearly line; a
      // quoted plan shows no figure in either view.
      if (plan.price.monthly === 0) {
        expect(text, plan.id).toContain(plan.quoted ? 'talk' : '$0')
        expect(text, plan.id).not.toContain('billed yearly')
        continue
      }
      if (plan.price.yearly === null) {
        expect(text, plan.id).toContain('billed monthly only')
        continue
      }
      expect(text, plan.id).toContain(money(plan, monthlyFigure(plan, 'yearly')))
      expect(text, plan.id).toContain(`${money(plan, plan.price.yearly)} / year`)
    }

    // And back: the toggle is a view, not a one-way door.
    await page.getByRole('tab', { name: 'Monthly' }).click()
    await page
      .locator(`[data-plan="${first.id}"]`)
      .getByText(money(first, first.price.monthly), { exact: true })
      .waitFor({ timeout: 15_000 })
    expect(norm(await page.locator(`[data-plan="${first.id}"]`).innerText())).not.toContain('billed yearly')
    await page.close()
  }, LONG)
})

describe('features page', () => {
  it.skipIf(!up)('renders every row in FEATURE_ROWS with its points', async () => {
    const page = await anonPage('/features')
    const text = norm(await page.locator('main').innerText())
    for (const row of FEATURE_ROWS) {
      expect(text, row.title).toContain(row.title)
      expect(text, row.body).toContain(norm(row.body))
      for (const p of row.points) expect(text, p).toContain(p)
      /*
       * A real screenshot of the app, described for anyone who cannot see it.
       * This used to be a labelled grey box; the alt text kept its wording, so
       * the page still says what the picture shows.
       */
      const shot = page.locator(`img[alt="${row.shot}"]`)
      expect(await count(shot), row.shot).toBe(1)
      const src = await shot.getAttribute('src')
      expect(src, `${row.shot} must point at a real file`).toBeTruthy()
      // Next rewrites the src through its optimiser; the file must still 200.
      const res = await fetch(new URL(src!, BASE).toString())
      expect(res.status, `${row.shot} image ${src}`).toBe(200)
    }
    await page.close()
  }, LONG)
})

describe('legal', () => {
  /*
   * These exist because sign-up asks people to agree to them.
   *
   * The links were removed once already for pointing at /docs/terms and
   * /docs/privacy, which were never routes — a form claiming agreement to
   * documents nobody can open says nothing. So the pages are checked for
   * reachability and for the sections that carry the claims, not just for a
   * 200.
   */
  for (const doc of LEGAL_DOCS) {
    it.skipIf(!up)(`/${doc.id} renders every section`, async () => {
      const page = await anonPage(`/${doc.id}`)
      const text = norm(await page.locator('article').innerText())
      expect(text).toContain(doc.title)
      for (const section of doc.sections) {
        expect(text, section.heading).toContain(section.heading)
        for (const p of section.body) expect(text, section.heading).toContain(norm(p))
        for (const point of section.points ?? []) expect(text, point).toContain(norm(point))
      }
      await page.close()
    }, LONG)
  }

  it.skipIf(!up)('the footer links to both, and neither 404s', async () => {
    const page = await anonPage('/')
    for (const doc of LEGAL_DOCS) {
      const link = page.locator(`footer a[href="/${doc.id}"]`)
      expect(await count(link), `footer link to /${doc.id}`).toBe(1)
    }
    await page.close()

    for (const doc of LEGAL_DOCS) {
      const res = await fetch(`${BASE}/${doc.id}`)
      expect(res.status, `/${doc.id}`).toBe(200)
    }
  }, LONG)

  it.skipIf(!up)('sign-up asks for agreement and links to the real pages', async () => {
    const page = await anonPage('/sign-up')
    const text = norm(await page.locator('body').innerText())
    expect(text, 'sign-up must say what is being agreed to').toContain('Terms')
    for (const doc of LEGAL_DOCS) {
      expect(await count(page.locator(`a[href="/${doc.id}"]`)), `/${doc.id} link`).toBeGreaterThan(0)
    }
    await page.close()
  }, LONG)
})

describe('docs', () => {
  it.skipIf(!up)('the sidebar lists every doc, grouped', async () => {
    const page = await anonPage('/docs')
    const side = page.locator('aside[aria-label="Documentation"]')
    const links = await side.getByRole('link').allInnerTexts()
    expect(links.map(norm)).toEqual(ALL_DOCS.map((d) => d.title))
    // Group headings are upper-cased in CSS, so compare case-insensitively
    // rather than coupling the test to a style rule.
    const sidebar = norm(await side.innerText()).toLowerCase()
    for (const group of DOC_GROUPS) expect(sidebar, group.name).toContain(group.name.toLowerCase())
    await page.close()
  }, LONG)

  it.skipIf(!up)('?p= selects the article and the sidebar agrees where you are', async () => {
    for (const doc of ALL_DOCS) {
      const res = await raw(`/docs?p=${doc.id}`)
      expect(res.status, doc.id).toBe(200)

      const page = await anonPage(`/docs?p=${doc.id}`)
      expect(norm(await page.locator('h1').innerText()), doc.id).toBe(doc.title)
      const body = norm(await page.locator('article').innerText())
      expect(body, doc.id).toContain(norm(doc.lede))
      expect(body, doc.id).toContain(doc.crumb)
      for (const section of doc.sections) {
        expect(body, section.h).toContain(section.h)
        for (const text of [section.p, section.note, ...(section.steps ?? []), ...(section.list ?? [])]) {
          if (text) expect(body, section.h).toContain(norm(text))
        }
      }
      const current = await page
        .locator('aside[aria-label="Documentation"] [aria-current="page"]')
        .allInnerTexts()
      expect(current.map(norm), doc.id).toEqual([doc.title])
      await page.close()
    }
  }, SLOW)

  it.skipIf(!up)('an unknown ?p= falls back to the first doc rather than a blank page', async () => {
    const page = await anonPage('/docs?p=does-not-exist')
    expect(norm(await page.locator('h1').innerText())).toBe(ALL_DOCS[0].title)
    await page.close()
  }, LONG)
})

describe('site search', () => {
  /*
   * A section below the fold of a doc that is not the default one: the last
   * section of the longest doc. Picked from content.ts, so editing the docs
   * moves the target rather than breaking the test.
   */
  const doc = [...ALL_DOCS.slice(1)].sort((a, b) => b.sections.length - a.sections.length)[0]
  const section = doc.sections[doc.sections.length - 1]
  const anchor = sectionIds(doc.sections)[doc.sections.length - 1]
  const href = `/docs?p=${doc.id}#${anchor}`

  const trigger = (page: Page): Locator => page.locator('header').getByRole('button', { name: 'Search' })
  const dialogOf = (page: Page): Locator => page.getByRole('dialog', { name: 'Search' })
  /** Matches a URL by path, query and hash. */
  const is =
    (target: string) =>
    (url: URL): boolean =>
      url.pathname + url.search + url.hash === target

  /** Clicks the header's Search button once React is listening, and returns the dialog. */
  const openFromHeader = async (page: Page): Promise<Locator> => {
    await hydrated(trigger(page))
    await trigger(page).click()
    const dialog = dialogOf(page)
    await dialog.waitFor()
    return dialog
  }

  /** Types a query, then walks the active result down to `target` with the arrow keys. */
  const arrowTo = async (dialog: Locator, query: string, target: string): Promise<void> => {
    const box = dialog.getByRole('combobox')
    await box.fill(query)
    await dialog.locator(`[role="option"] a[href="${target}"]`).waitFor({ timeout: 15_000 })
    const hrefs = await dialog
      .locator('[role="option"] a')
      .evaluateAll((els) => els.map((e) => e.getAttribute('href')))
    const index = hrefs.indexOf(target)
    for (let i = 0; i < index; i++) await box.press('ArrowDown')
    const option = dialog.getByRole('option').nth(index)
    expect(await option.getAttribute('aria-selected')).toBe('true')
    expect(await box.getAttribute('aria-activedescendant')).toBe(await option.getAttribute('id'))
  }

  /** Waits until the page has scrolled the element into view, clear of the sticky header. */
  const landedOn = async (page: Page, id: string): Promise<void> => {
    await page.waitForFunction(
      (target) => {
        const box = document.getElementById(target)?.getBoundingClientRect()
        return !!box && window.scrollY > 0 && box.top >= 56 && box.top <= window.innerHeight - 40
      },
      id,
      { timeout: 15_000 }
    )
  }

  it.skipIf(!up)('opens from the header, finds a doc section and lands on its heading', async () => {
    const page = await anonPage('/features')
    const dialog = await openFromHeader(page)
    const box = dialog.getByRole('combobox')
    expect(await box.evaluate((el) => el === document.activeElement), 'focus starts in the field').toBe(true)
    // Before anything is typed, the pages are listed.
    await dialog.getByRole('option', { name: 'Pricing' }).waitFor({ timeout: 15_000 })

    await arrowTo(dialog, section.h, href)
    const option = dialog.locator(`[role="option"]:has(a[href="${href}"])`)
    // Where the result sits, and the words that matched.
    expect(norm(await option.innerText())).toContain(doc.crumb)
    expect(await option.locator('mark').count()).toBeGreaterThan(0)

    await box.press('Enter')
    await page.waitForURL(is(href), { timeout: 30_000 })
    await page.locator('h1', { hasText: doc.title }).waitFor({ timeout: 30_000 })
    expect(norm(await page.locator(`h2[id="${anchor}"]`).innerText())).toBe(section.h)
    await landedOn(page, anchor)
    expect(await dialog.isVisible()).toBe(false)
    await page.close()
  }, SLOW)

  it.skipIf(!up)('from another doc, a clicked result switches the article and scrolls to the section', async () => {
    const start = ALL_DOCS.find((d) => d.id !== doc.id)!
    const page = await anonPage(`/docs?p=${start.id}`)
    // The field at the top of the docs sidebar opens the same dialog.
    const field = page.locator('aside[aria-label="Documentation"]').getByRole('button', { name: 'Search' })
    await hydrated(field)
    await field.click()
    const dialog = dialogOf(page)
    await dialog.getByRole('combobox').fill(section.h)
    await dialog.locator(`[role="option"] a[href="${href}"]`).click()

    await page.waitForURL(is(href), { timeout: 30_000 })
    await page.locator('h1', { hasText: doc.title }).waitFor({ timeout: 30_000 })
    await landedOn(page, anchor)
    await page.close()
  }, SLOW)

  it.skipIf(!up)('Ctrl+K and / open it, Esc closes it, and focus goes back to the button', async () => {
    const page = await anonPage('/contact')
    const dialog = await openFromHeader(page)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    expect(await trigger(page).evaluate((el) => el === document.activeElement)).toBe(true)

    await page.keyboard.press('Control+KeyK')
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('/')
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })

    // A / typed into a form field is text, not a shortcut.
    const name = page.getByLabel('Name')
    await name.click()
    await page.keyboard.type('a/b')
    expect(await name.inputValue()).toBe('a/b')
    expect(await dialog.isVisible()).toBe(false)
    await page.close()
  }, SLOW)

  it.skipIf(!up)('says so when nothing matches', async () => {
    const page = await anonPage('/')
    const dialog = await openFromHeader(page)
    // The pages are listed once the index has loaded.
    await dialog.getByRole('option', { name: 'Pricing' }).waitFor({ timeout: 15_000 })
    await dialog.getByRole('combobox').fill('zzqxv')
    // The first is on screen; the second is the live region that announces it.
    await dialog.getByText('No results for “zzqxv”').first().waitFor()
    expect(await dialog.getByRole('option').count()).toBe(0)
    await page.close()
  }, LONG)

  it.skipIf(!up)('an FAQ result opens its answer, from another page and on the same one', async () => {
    // Not the first question: that one is open anyway.
    for (const [from, [question, answer]] of [
      ['/features', FAQ[1]],
      ['/pricing', FAQ[FAQ.length - 1]]
    ] as const) {
      const page = await anonPage(from)
      const target = `/pricing#${faqId(question)}`
      const dialog = await openFromHeader(page)
      await arrowTo(dialog, question, target)
      await dialog.getByRole('combobox').press('Enter')
      await page.waitForURL(is(target), { timeout: 30_000 })
      const item = page.locator(`[id="${faqId(question)}"]`)
      await item.getByRole('button', { expanded: true }).waitFor({ timeout: 15_000 })
      expect(norm(await item.innerText()), question).toContain(norm(answer))
      await landedOn(page, faqId(question))
      await page.close()
    }
  }, SLOW)

  it.skipIf(!up)('fits a phone: no sideways scroll, and the dialog is a full-width sheet', async () => {
    const phone = await browser!.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true })
    const page = await phone.newPage()
    for (const path of ['/', '/docs', `/docs?p=${doc.id}`, '/pricing']) {
      await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' })
      await hydrated(trigger(page))
      const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
      expect(scroll, `${path} scrolls sideways`).toBeLessThanOrEqual(inner)
    }

    await trigger(page).click()
    const dialog = dialogOf(page)
    await dialog.waitFor()
    await dialog.getByRole('combobox').fill(section.h)
    await dialog.locator(`[role="option"] a[href="${href}"]`).waitFor({ timeout: 15_000 })
    const box = await dialog.boundingBox()
    expect(box?.x).toBe(0)
    expect(box?.width).toBe(360)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)

    // No Esc key on a phone: Cancel closes it.
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await phone.close()
  }, SLOW)
})

describe('changelog', () => {
  it.skipIf(!up)('every release is on the page with all of its entries', async () => {
    const page = await anonPage('/changelog')
    const articles = (await page.locator('article').allInnerTexts()).map(norm)
    expect(articles.length).toBe(RELEASES.length)

    /*
     * Nothing has shipped, so the page must say that rather than render an
     * empty list under a heading — a changelog with no entries and no
     * explanation reads as a page that failed to load.
     */
    if (RELEASES.length === 0) {
      expect(norm(await page.locator('body').innerText())).toContain('Nothing has shipped yet')
    }

    for (const release of RELEASES) {
      const article = articles.find((t) => t.includes(release.title))
      expect(article, `no article for ${release.v}`).toBeTruthy()
      expect(article, release.v).toContain(release.v)
      expect(article, release.date).toContain(release.date)
      for (const item of release.items) {
        expect(article, item.text).toContain(item.text)
        expect(article, item.kind).toContain(item.kind)
      }
    }
    await page.close()
  }, LONG)
})

describe('download page', () => {
  /** Platforms the release pipeline has actually published, as the page asks. */
  const publishedPlatforms = async (): Promise<Set<string>> => {
    const rows = await prisma.release.findMany({ where: { channel: 'main' }, select: { platform: true } })
    return new Set(rows.map((r) => r.platform.toLowerCase()))
  }

  it.skipIf(!up)('lists each build with its requirements and the shipped version', async () => {
    const live = await publishedPlatforms()
    const page = await anonPage('/download')
    const text = norm(await page.locator('main').innerText())
    for (const dl of DOWNLOADS) {
      expect(text, dl.os).toContain(dl.os)
      // Each card's meta line carries the shipped version.
      expect(dl.meta, dl.os).toContain(`v${APP_VERSION}`)
      expect(text, dl.meta).toContain(dl.meta)
      expect(text, dl.req).toContain(norm(dl.req))
      // The call to action only appears for a platform that has a build. A
      // platform that has none says so instead.
      expect(text, dl.os).toContain(live.has(dl.os.toLowerCase()) ? dl.cta : 'Not released yet')
    }
    await page.close()
  }, LONG)

  it.skipIf(!up)('never sends anyone to a JSON error page', async () => {
    /*
     * Every button used to link straight at /api/v1/releases/latest, which
     * answers 404 with a JSON body until a build exists — so clicking Download
     * navigated the browser to
     * {"ok":false,"error":"No main build has been published for macos yet."}.
     * The route was being honest; the page was not asking it anything.
     */
    const live = await publishedPlatforms()
    const page = await anonPage('/download')
    const hrefs = await page
      .locator('a[href^="/api/v1/releases/latest"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''))

    expect(hrefs.length, 'only published platforms may be linked').toBe(
      DOWNLOADS.filter((d) => live.has(d.os.toLowerCase())).length
    )

    for (const href of hrefs) {
      const res = await raw(href)
      expect(res.status, `${href} is offered, so it must resolve`).toBeLessThan(400)
    }

    if (live.size === 0) {
      const text = norm(await page.locator('main').innerText())
      expect(text, 'the page must say why there is nothing to download').toContain(
        'No build has been published yet'
      )
    }
    await page.close()
  }, LONG)

  it.skipIf(!up)('the release endpoint still knows every platform label the page uses', async () => {
    // A renamed OS label would produce 400 "unknown platform" rather than the
    // honest 404, so the label set is checked directly whatever is published.
    for (const dl of DOWNLOADS) {
      const res = await raw(`/api/v1/releases/latest?platform=${dl.os.toLowerCase()}`)
      expect(res.status, `${dl.os} must be a platform the endpoint knows`).not.toBe(400)
    }
  }, LONG)
})


describe('contact page', () => {
  it.skipIf(!up)('lists the real contact routes', async () => {
    const page = await anonPage('/contact')
    const text = norm(await page.locator('body').innerText())
    for (const row of CONTACTS) {
      expect(text, row.k).toContain(row.k)
      expect(text, row.v).toContain(row.v)
    }
    await page.close()
  }, LONG)

  it.skipIf(!up)('a submitted message is actually written to the database', async () => {
    const email = `${TAG}-form@church.test`
    const message = `Projector output flickers mid-service. ${TAG}`
    const page = await anonPage('/contact')
    await hydrated(page.locator('form'))

    await page.getByLabel('Name').fill('Site Pages Spec')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Church').fill('Spec Community Church')
    await page.getByLabel('Message').fill(message)
    await page.getByRole('button', { name: 'Send message' }).click()

    // The success pane may only appear once the row exists: a contact page that
    // pretends to send is worse than no contact page at all.
    await page.getByRole('status').filter({ hasText: 'Message received' }).waitFor({ timeout: 20_000 })

    const row = await prisma.contactMessage.findFirst({ where: { email } })
    expect(row, 'nothing was written for a form the page said it received').toBeTruthy()
    expect(row!.name).toBe('Site Pages Spec')
    expect(row!.church).toBe('Spec Community Church')
    expect(row!.message).toBe(message)
    expect(row!.handled).toBe(false)
    await page.close()
  }, SLOW)

  it.skipIf(!up)('an omitted church is stored as null, not an empty string', async () => {
    const email = `${TAG}-nochurch@church.test`
    const page = await anonPage('/contact')
    await hydrated(page.locator('form'))
    await page.getByLabel('Name').fill('No Church')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Message').fill(`Solo operator question ${TAG}`)
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByRole('status').filter({ hasText: 'Message received' }).waitFor({ timeout: 20_000 })

    const row = await prisma.contactMessage.findFirst({ where: { email } })
    expect(row!.church).toBeNull()
    await page.close()
  }, SLOW)

  it.skipIf(!up)('the 5000-character limit is enforced and nothing is stored', async () => {
    const email = `${TAG}-long@church.test`
    const page = await anonPage('/contact')
    await hydrated(page.locator('form'))
    await page.getByLabel('Name').fill('Too Long')
    await page.getByLabel('Email').fill(email)
    // The browser cannot reject this: length is only checked server-side, so
    // this exercises the server action rather than HTML validation.
    await page.getByLabel('Message').fill('x'.repeat(5001))
    await page.getByRole('button', { name: 'Send message' }).click()

    await page.getByRole('alert').filter({ hasText: 'too long' }).waitFor({ timeout: 20_000 })
    // The form must still be a form: no success pane, and no row.
    expect(await count(page.getByRole('status'))).toBe(0)
    expect(await prisma.contactMessage.count({ where: { email } })).toBe(0)
    await page.close()
  }, SLOW)
})

describe('auth pages', () => {
  it.skipIf(!up)('the sign-in form offers the factors the app supports', async () => {
    const page = await anonPage('/sign-in')
    expect(await count(page.getByRole('heading', { name: 'Sign in to AutoSermon' }))).toBe(1)
    expect(await count(page.getByRole('button', { name: 'Continue with Google' }))).toBe(1)
    expect(await count(page.getByLabel('Email'))).toBe(1)
    expect(await count(page.locator('#auth-password'))).toBe(1)
    await page.close()
  }, LONG)

  it.skipIf(!up)('the sign-up page asks for the church the workspace is named after', async () => {
    const page = await anonPage('/sign-up')
    expect(await count(page.getByRole('heading', { name: 'Create your account' }))).toBe(1)
    expect(await count(page.getByLabel('Church or team name'))).toBe(1)
    await page.close()
  }, LONG)

  it.skipIf(!up)('carries ?next through the sign-in / sign-up swap link', async () => {
    // Device activation depends on this: lose `next` and the short code the
    // operator was approving is gone.
    const res = await raw('/sign-in?next=%2Fworkspace%2Fbilling')
    expect(res.body).toContain('href="/sign-up?next=%2Fworkspace%2Fbilling"')
  }, LONG)

  it.skipIf(!up)('refuses to carry an off-site ?next into the swap link', async () => {
    const res = await raw('/sign-in?next=https%3A%2F%2Fevil.com')
    // safeNext must have replaced it with the default before it was rendered.
    expect(res.body).toContain('href="/sign-up?next=%2Fworkspace"')
    expect(res.body).not.toContain('href="/sign-up?next=https')
  }, LONG)

  it.skipIf(!up)('the SSO callback page says what it is doing', async () => {
    // Clerk is configured on this deployment, so it should be signing someone
    // in rather than reporting missing keys.
    const page = await anonPage('/sso-callback')
    expect(await count(page.getByRole('heading', { name: 'Signing you in' }))).toBe(1)
    await page.close()
  }, LONG)
})

describe('signed-out visitors cannot reach the workspace', () => {
  // Back to the page that was asked for, not the overview: the layout's guard sent everyone to /workspace.
  it.skipIf(!up).each(['/workspace', '/workspace/billing', '/workspace/download', '/workspace/bibles'])(
    '%s redirects to sign-in, and back to itself',
    async (path) => {
      const res = await raw(path)
      expect(res.status, path).toBe(307)
      expect(res.location, path).toBe(`/sign-in?next=${encodeURIComponent(path)}`)
    },
    LONG
  )

  it.skipIf(!up)('activation bounces to the form matching the button that was pressed', async () => {
    const code = 'AB12-CD34'
    const back = encodeURIComponent(`/activate?code=${code}`)

    // Three different buttons in the desktop app open this URL; without the
    // intent all three landed on sign-in, so "Create an account" asked people
    // to sign in to an account they had not made yet.
    expect((await raw(`/activate?code=${code}`)).location).toBe(`/sign-in?next=${back}`)
    expect((await raw(`/activate?code=${code}&intent=signup`)).location).toBe(`/sign-up?next=${back}`)
    expect((await raw(`/activate?code=${code}&intent=google`)).location).toBe(
      `/sign-in?next=${back}&sso=google`
    )
  }, LONG)
})

describe('signed in', () => {
  it.skipIf(noSession)('the marketing header swaps Get started for Workspace', async () => {
    const out = await anonPage('/')
    expect(await count(out.locator('header a[href="/sign-in"]'))).toBe(1)
    expect(await count(out.locator('header a[href="/sign-up"]'))).toBe(1)
    expect(await count(out.locator('header a[href="/workspace"]'))).toBe(0)
    await out.close()

    // The marketing pages are built once, signed out; Clerk's session in the
    // browser swaps the buttons once it loads, as it does for a visitor.
    const inn = await memberPage('/')
    await inn.locator('header a[href="/workspace"]').waitFor({ timeout: 15_000 })
    expect(await count(inn.locator('header a[href="/workspace"]'))).toBe(1)
    expect(await count(inn.locator('header a[href="/sign-up"]'))).toBe(0)
    await inn.close()
  }, SLOW)

  it.skipIf(noSession)('the sign-in page sends a live session onward instead of showing a form', async () => {
    const page = await memberPage('/sign-in?next=%2Fworkspace%2Fbilling')
    expect(new URL(page.url()).pathname).toBe('/workspace/billing')
    await page.close()
  }, SLOW)

  it.skipIf(noSession)('an off-site ?next cannot redirect a live session away from the app', async () => {
    // The open-redirect surface that matters: a "sign in to AutoSermon" link
    // that lands on someone else's site is a credible phish.
    const page = await memberPage('/sign-in?next=https%3A%2F%2Fevil.com')
    const landed = new URL(page.url())
    expect(landed.origin).toBe(new URL(BASE).origin)
    expect(landed.pathname).toBe('/workspace')
    await page.close()
  }, SLOW)

  it.skipIf(noSession)('the workspace overview reports what the database actually holds', async () => {
    const org = await prisma.organization.findUnique({
      where: { id: memberOrgId },
      include: { subscription: true }
    })
    const { plan } = planInForce(await readCatalog(), org?.subscription)
    const limits = plan.limits

    const [credits, minutes, devices] = await Promise.all([
      prisma.usagePeriod.findFirst({
        where: {
          organizationId: memberOrgId,
          kind: 'AI_CREDIT',
          periodStart: windowStart(limits.creditPeriod)
        }
      }),
      prisma.usagePeriod.findFirst({
        where: {
          organizationId: memberOrgId,
          kind: 'TRANSCRIPTION',
          periodStart: windowStart(limits.minutePeriod)
        }
      }),
      prisma.device.count({ where: { organizationId: memberOrgId, revokedAt: null } })
    ])
    const usedCredits = credits?.used ?? 0
    const usedMinutes = Math.round((minutes?.used ?? 0) / 60)

    const page = await memberPage('/workspace')
    /*
     * Scoped to the content column, not the whole page: once Cloud is live
     * the sidebar meters carry the same "AI credits" label, and reading those
     * instead answered "0 / 15,000" where the stat card says how many are left.
     */
    const main = page.locator('aside + div')
    // Each stat is a label span followed by its value; read the value out of
    // the labelled card rather than searching the page for a number.
    const stat = async (label: string): Promise<string[]> =>
      (await main.getByText(label, { exact: true }).locator('..').locator('span').allTextContents()).map(
        norm
      )

    expect((await stat('Current plan'))[1]).toBe(plan.name)
    /*
     * Minutes and credits measure the two halves of AutoSermon Cloud. A half
     * that is not live is not offered by the app, so the workspace must not
     * meter it anywhere — not as a stat, and not in the sidebar.
     */
    if (CLOUD_AI_LIVE) {
      expect((await stat('AI credits'))[1]).toBe(Math.max(0, limits.aiCredits - usedCredits).toLocaleString())
      expect(await count(page.locator('aside').getByText('AI credits', { exact: true }))).toBe(1)
    } else {
      expect(await count(page.getByText('AI credits', { exact: true })), 'AI credits').toBe(0)
    }
    if (CLOUD_TRANSCRIPTION_LIVE) {
      expect((await stat('Minutes left'))[1]).toBe(String(Math.max(0, limits.cloudMinutes - usedMinutes)))
    } else {
      for (const label of ['Minutes left', 'Cloud minutes']) {
        expect(await count(page.getByText(label, { exact: true })), label).toBe(0)
      }
    }
    // The device figure is the one the gateway refuses on; it has to agree.
    expect((await stat('Active devices'))[1]).toBe(`${devices} / ${limits.devices}`)

    // The empty state and the device list are mutually exclusive, and the same
    // count decides which one shows.
    expect(await count(page.getByText('No devices yet', { exact: false }))).toBe(devices === 0 ? 1 : 0)
    await page.close()
  }, SLOW)

  it.skipIf(noSession)('the workspace shell has no marketing chrome and names the account', async () => {
    const page = await memberPage('/workspace')
    expect(await count(page.locator('header a[href="/sign-up"]'))).toBe(0)
    const text = norm(await page.locator('body').innerText())
    expect(text).not.toContain('Scripture on screen while the sermon is still happening')
    // A shared desk has to be able to tell whose account it is looking at.
    expect(text).toContain(MEMBER_EMAIL)
    await page.close()
  }, SLOW)

  it.skipIf(noSession)('billing lists every plan on offer with the figures the table holds', async () => {
    const org = await prisma.organization.findUnique({
      where: { id: memberOrgId },
      include: { subscription: true }
    })
    const live = await readCatalog()
    const { plan: current } = planInForce(live, org?.subscription)

    const page = await memberPage('/workspace/billing')
    for (const p of live.offered()) {
      const id = p.id
      const label = `${p.name}${id === current.id ? ' · current' : ''}${p.quoted ? ' · by arrangement' : ''}`
      const row = page.locator(`[data-plan="${id}"]`)
      expect(await count(row), id).toBe(1)
      expect(await count(row.getByText(label, { exact: true })), label).toBe(1)
      const text = norm(await row.innerText())

      // The blurb and bullets are the pricing page's, word for word: the
      // workspace used to print its own summary, Cloud allowances included.
      expect(text, id).toContain(norm(p.blurb))
      const bullets = (await row.locator('li').allTextContents()).map(norm)
      expect(bullets, id).toEqual(p.bullets.map(norm))

      // Monthly is the default period, so that is the figure on first render.
      // A plan that is quoted rather than sold shows no figure at all.
      if (!p.quoted) expect(text, id).toContain(p.price.monthly === 0 ? '$0' : `${money(p, p.price.monthly)} / mo`)
      else expect(text, id).not.toContain('$')
    }

    // Exactly one plan can be the current one.
    expect(await count(page.getByText('· current', { exact: false }))).toBe(1)

    /*
     * The yearly option has to be a control, not a sentence.
     *
     * The page used to say "Yearly billing is 10% less per month" and print
     * "$14 · $13 yearly" beside every plan while every Choose button bought a
     * monthly subscription — a church quoted $156 a year was charged $168.
     */
    const yearly = page.getByRole('tab', { name: /yearly/i })
    expect(await count(yearly), 'the workspace must offer a yearly period, not just mention it').toBe(1)
    await hydrated(yearly)
    await yearly.click()
    // Wait for the re-render rather than reading straight after the click.
    await page.getByText('billed yearly', { exact: false }).first().waitFor({ timeout: 15_000 })
    const afterToggle = norm(await page.innerText('body'))
    for (const p of live.sellable()) {
      if (p.price.monthly === 0 || p.price.yearly === null) continue
      expect(afterToggle, p.id).toContain(
        `${money(p, monthlyFigure(p, 'yearly'))} / mo · ${money(p, p.price.yearly)} billed yearly`
      )
    }
    await page.close()
  }, SLOW)

  it.skipIf(noSession)('the workspace download page offers the same builds as the public one', async () => {
    /** Every download button on a page, as [href, label]. */
    const buttons = async (p: Page): Promise<string[][]> =>
      p
        .locator('a[href^="/api/v1/releases/latest"]')
        .evaluateAll((els) => els.map((e) => [e.getAttribute('href') ?? '', (e.textContent ?? '').trim()]))

    const pub = await anonPage('/download')
    const offered = await buttons(pub)
    await pub.close()

    const page = await memberPage('/workspace/download')
    const text = norm(await page.locator('body').innerText())
    expect(text).toContain(`Version ${APP_VERSION}`)
    for (const dl of DOWNLOADS) expect(text, dl.os).toContain(dl.os)
    // Same links, same labels, same order: one per published platform, one
    // per chip on a Mac, none for a platform with no build.
    expect(await buttons(page)).toEqual(offered)
    // The other half of connecting a device.
    expect(await count(page.locator('a[href="/activate"]'))).toBe(1)
    await page.close()
  }, SLOW)
})

describe('device activation, signed in', () => {
  /** A grant tagged so a parallel suite neither sees nor cleans it up. */
  const seed = async (suffix: string, expiresAt: Date): Promise<string> => {
    const userCode = `SP81-${suffix}`
    await prisma.deviceCode.create({
      data: {
        deviceCode: `${TAG}-secret-${suffix}`,
        userCode,
        deviceName: 'Spec Booth Mac',
        installId: `${TAG}-${suffix}`,
        platform: 'MACOS',
        appVersion: '2.0.16',
        expiresAt
      }
    })
    return userCode
  }

  const inTenMinutes = (): Date => new Date(Date.now() + 10 * 60_000)

  it.skipIf(noSession)('shows what is being approved before asking', async () => {
    const code = await seed('AAAA', inTenMinutes())
    const page = await memberPage(`/activate?code=${code}`)

    // The whole point of confirming is knowing what you are letting in.
    const text = norm(await page.locator('body').innerText())
    expect(text).toContain('Spec Booth Mac')
    expect(text).toContain('macOS')
    expect(text).toContain('v2.0.16')
    expect(text).toContain(MEMBER_EMAIL)
    expect(await page.getByLabel('Device code').inputValue()).toBe(code)
    await page.close()
  }, SLOW)

  it.skipIf(noSession)('approving stamps the grant with this account', async () => {
    const code = await seed('ABAB', inTenMinutes())
    const page = await memberPage(`/activate?code=${code}`)
    const approve = page.getByRole('button', { name: 'Approve' })
    await hydrated(approve)
    await approve.click()
    await page.getByRole('status').filter({ hasText: 'Device connected' }).waitFor({ timeout: 20_000 })

    const grant = await prisma.deviceCode.findUnique({ where: { userCode: code } })
    expect(grant!.status).toBe('APPROVED')
    // Without both of these the app's next poll has nothing to exchange.
    expect(grant!.userId).toBe(memberUserId)
    expect(grant!.organizationId).toBe(memberOrgId)
    await page.close()
  }, SLOW)

  it.skipIf(noSession)('declining is terminal and connects nothing', async () => {
    const code = await seed('ACAC', inTenMinutes())
    const page = await memberPage(`/activate?code=${code}`)
    const decline = page.getByRole('button', { name: 'Decline' })
    await hydrated(decline)
    await decline.click()
    await page.getByRole('status').filter({ hasText: 'Request declined' }).waitFor({ timeout: 20_000 })

    const grant = await prisma.deviceCode.findUnique({ where: { userCode: code } })
    expect(grant!.status).toBe('DENIED')
    expect(grant!.userId).toBeNull()
    expect(grant!.organizationId).toBeNull()
    await page.close()
  }, SLOW)

  it.skipIf(noSession)('an expired code is neither shown nor approvable', async () => {
    const code = await seed('ADAD', new Date(Date.now() - 60_000))
    const page = await memberPage(`/activate?code=${code}`)
    // Nothing left to confirm, so the device card must not appear.
    expect(norm(await page.locator('body').innerText())).not.toContain('Spec Booth Mac')

    const approve = page.getByRole('button', { name: 'Approve' })
    await hydrated(approve)
    await approve.click()
    await page.getByRole('alert').filter({ hasText: 'expired' }).waitFor({ timeout: 20_000 })
    const grant = await prisma.deviceCode.findUnique({ where: { userCode: code } })
    expect(grant!.status).toBe('PENDING')
    await page.close()
  }, SLOW)

  it.skipIf(noSession)('an unknown code is refused rather than silently accepted', async () => {
    const page = await memberPage('/activate')
    const field = page.getByLabel('Device code')
    await hydrated(field)
    await field.fill('ZZZZ-ZZZZ')
    await page.getByRole('button', { name: 'Approve' }).click()
    await page.getByRole('alert').filter({ hasText: 'not recognised' }).waitFor({ timeout: 20_000 })
    await page.close()
  }, SLOW)
})

describe('pages the desktop opens', () => {
  it.skipIf(!up)('/bibles lists the Official translations, each source, the import formats and the publishers', async () => {
    const html = decode((await raw('/bibles')).body)
    for (const t of OFFICIAL_TRANSLATIONS) expect(html, t.name).toContain(t.name)
    for (const source of BIBLE_SOURCES) {
      expect(html, source.name).toContain(source.name)
      expect(html, source.href).toContain(`href="${source.href}"`)
    }
    for (const format of IMPORT_FORMATS) expect(html, format.name).toContain(format.name)
    for (const p of PUBLISHERS) {
      expect(html, p.name).toContain(p.name)
      if (p.href) expect(html, p.href).toContain(`href="${p.href}"`)
    }
    expect(html).toContain('href="/bibles/catalogs"')
    expect(html).toContain('href="/docs?p=translations#importing-your-own-files"')
  }, LONG)

  it.skipIf(!up)('/bibles/catalogs documents every catalogue field and shows the example', async () => {
    const html = decode((await raw('/bibles/catalogs')).body)
    for (const field of CATALOG_FIELDS) {
      expect(html, field.name).toContain(field.rule)
      for (const alias of field.aliases) expect(html, alias).toContain(alias)
    }
    // The example is shown as written, so a church can copy it.
    expect(norm(html)).toContain(norm(CATALOG_EXAMPLE))
  }, LONG)

  it.skipIf(!up)('/support, which 1.0.0 opens to report an issue, lands on the contact page', async () => {
    const res = await raw('/support')
    expect([301, 308], `/support answered ${res.status}`).toContain(res.status)
    expect(res.location).toBe('/contact')
  }, LONG)
})

describe('links the pages themselves promise', () => {
  /**
   * Whatever a page links to has to resolve.
   *
   * The sign-up form used to promise Terms and a Privacy Policy and link to
   * /docs/terms and /docs/privacy, neither of which exists — /docs is a single
   * page with no [slug] route. An agreement nobody can read is not one anybody
   * can give, so the claim was removed rather than pointed somewhere plausible.
   * This asserts the general rule instead: no internal link on the auth pages
   * may 404, whether or not the terms come back.
   */
  for (const path of ['/sign-in', '/sign-up', '/bibles', '/bibles/catalogs']) {
    it.skipIf(!up)(`every internal link on ${path} resolves`, async () => {
      const html = (await raw(path)).body
      const hrefs = [...html.matchAll(/href="(\/[a-z0-9/-]*)"/g)]
        .map((m) => m[1])
        .filter((h) => !h.startsWith('/_next'))

      for (const href of new Set(hrefs)) {
        const res = await raw(href)
        expect(res.status, `${path} links to ${href}, which answered ${res.status}`).not.toBe(404)
      }
    }, LONG)
  }
})

describe('a tier switched off', () => {
  /*
   * Standard is switched off in the table, the way the owner would, with the
   * member's church on it. Every place that offers plans must drop it, and
   * the church must keep it. Everything is put back afterwards, and waiting
   * out every page's cached read of the tiers is part of putting it back.
   */
  let wasActive = true
  let had: { plan: Plan; status: SubscriptionStatus } | null = null

  beforeAll(async () => {
    if (!up) return
    wasActive = (await prisma.planTier.findUnique({ where: { id: 'standard' } }))?.active ?? true
    if (memberOrgId) {
      had = await prisma.subscription.findUnique({
        where: { organizationId: memberOrgId },
        select: { plan: true, status: true }
      })
      await prisma.subscription.update({
        where: { organizationId: memberOrgId },
        data: { plan: 'STANDARD', status: 'ACTIVE' }
      })
    }
    await prisma.planTier.update({ where: { id: 'standard' }, data: { active: false } })
  }, LONG)

  afterAll(async () => {
    if (!up) return
    if (had) await prisma.subscription.update({ where: { organizationId: memberOrgId }, data: had })
    await prisma.planTier.update({ where: { id: 'standard' }, data: { active: wasActive } })
    await new Promise((resolve) => setTimeout(resolve, 31_000))
  }, SLOW)

  it.skipIf(!up)('leaves the pricing page and the home page', async () => {
    await until('the pricing page to drop Standard', async () => !(await raw('/pricing')).body.includes('data-plan="standard"'))
    const live = await readCatalog()
    const page = await anonPage('/pricing')
    expect(await count(page.locator('[data-plan="standard"]'))).toBe(0)
    for (const plan of live.offered()) expect(await count(page.locator(`[data-plan="${plan.id}"]`)), plan.id).toBe(1)
    await page.close()

    await until('the home page to drop Standard', async () => !/miniName[^"]*">Standard</.test((await raw('/')).body))
    const home = await anonPage('/')
    const cards = (await home.locator('a[href="/pricing"]').allInnerTexts()).map(norm)
    expect(cards.some((t) => t.startsWith('Standard'))).toBe(false)
    for (const plan of live.sellable()) expect(cards.some((t) => t.startsWith(plan.name)), plan.id).toBe(true)
    await home.close()
  }, SLOW)

  it.skipIf(noSession)('stays the church’s plan in the workspace, marked no longer offered, with only Manage', async () => {
    const page = await memberPage('/workspace/billing')
    const label = 'Standard · current · no longer offered'
    await until('the workspace to mark Standard no longer offered', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' })
      return (await count(page.getByText(label, { exact: true }))) === 1
    })
    const row = page.locator('[data-plan="standard"]')
    expect(await count(row.getByRole('button', { name: /Choose|Change/ }))).toBe(0)
    // Every other tier on offer is still there to move to.
    const live = await readCatalog()
    expect(await count(page.locator('[data-plan]'))).toBe(live.offered().length + 1)
    await page.close()

    const overview = await memberPage('/workspace')
    const plan = overview.locator('aside + div').getByText('Current plan', { exact: true }).locator('..')
    expect(norm(await plan.innerText())).toContain('Standard')
    await overview.close()
  }, SLOW)

  it.skipIf(noSession || !serverStripe)('refuses to start a checkout for it, in words that say why', async () => {
    const res = await member!.request.post(`${BASE}/api/billing/checkout`, { data: { plan: 'standard', period: 'monthly' } })
    expect(res.status()).toBe(400)
    expect((await res.json()).error).toBe('Standard is no longer offered. Choose another plan.')
  }, LONG)
})
