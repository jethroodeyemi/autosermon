/**
 * The Free tier and the signed-out state.
 *
 * `src/shared/entitlements.ts` is the only place that decides what an operator
 * may start, and until now almost nothing checked that the app then *acts* on
 * that decision. tests/unit/entitlements.test.ts proves the arithmetic — but it
 * passes a handful of features to `gate()` and never launches the app, so a
 * feature quietly added to Free's list, a control that forgot its gate, or a
 * quota the main process ignores would all sail through it.
 *
 * So this file does three things the unit test cannot:
 *
 *   1. Enumerates EVERY FeatureId for both states Free covers — signed out and
 *      signed in on an active Free plan — with the exact message each one is
 *      supposed to render. A feature added to the union with no verdict here
 *      fails the list assertion rather than slipping in ungated.
 *   2. Runs the real app against a Free account whose allowance is already
 *      spent, seeded on disk exactly as `account.ts` persists it, and asserts
 *      the main process refuses the work — not that `gate()` returned a value.
 *   3. Proves the rule written at the top of the entitlements file: "a gate may
 *      refuse to START work, but it must never interrupt work already on
 *      screen." Something goes live, the account is dropped to a lapsed,
 *      zero-quota state, and the output must not so much as flicker.
 *
 * The app is launched ONCE, with a Free account that has burned all 120 cloud
 * minutes and all 200 weekly credits, and whose usage window opened in 1970.
 * The order of the describes matters and Playwright runs them in file order:
 * the spent-allowance tests run before the sign-out that clears it.
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { signedInProfile, startCloudGateway, STAND_IN_ANSWER, type CloudGateway } from './cloud-gateway'
import { CLOUD_TRANSCRIPTION_LIVE } from '../../src/shared/cloud'
import {
  FEATURE_LABELS,
  PLANS,
  atDeviceLimit,
  cloudAiGate,
  effectivePlan,
  emptyUsage,
  gate,
  lowestPlanWith,
  remaining,
  signedOutAccount,
  usedFraction,
  windowElapsed,
  type AccountState,
  type FeatureId
} from '../../src/shared/entitlements'
import type { ProgramState, ServiceItem, Settings, TranscriptionStatus } from '../../src/shared/types'

/* ------------------------------------------------------------- harness */

const ROOT = process.cwd()

/**
 * The state this whole file is about: a real Free account, signed in and
 * active, that has spent every minute and every credit it will ever get.
 *
 * `since` is deliberately the epoch. The weekly credit window has therefore
 * elapsed thousands of times over, while the minute window is `lifetime` and
 * must never elapse at all — which is the only way to tell a genuine lifetime
 * allowance from a monthly one that simply has not rolled yet.
 */
const spentFreeAccount = (): AccountState => ({
  signedIn: true,
  email: 'spec31-free@example.test',
  plan: 'free',
  active: true,
  usage: {
    credits: PLANS.free.limits.aiCredits,
    minutes: PLANS.free.limits.cloudMinutes,
    since: new Date(0).toISOString(),
    devices: PLANS.free.limits.devices
  }
})

let app: ElectronApplication
let page: Page
let userData = ''
let asr: FakeAsr

/**
 * Launches the packaged build against a userData directory that already holds
 * an account.
 *
 * `launch()` in helpers.ts makes its own throwaway directory and hands it back
 * only after the app has booted, which is too late to seed anything the main
 * process reads at register time. Everything else here matches it.
 */
async function launchWithAccount(account: AccountState): Promise<void> {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-31-'))
  // Exactly the shape account.ts writes, so this exercises its real loader
  // rather than a shape invented by the test.
  writeFileSync(
    join(userData, 'account.json'),
    JSON.stringify({ version: 1, account, unreported: { credits: 0, minutes: 0 } }, null, 2),
    'utf8'
  )

  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) if (typeof value === 'string') env[key] = value
  // Same two escapes helpers.ts makes: either one turns the Electron binary
  // into plain Node and the main process dies before it opens a window.
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH

  app = await electron.launch({
    args: [join(ROOT, 'out/main/index.js'), '--disable-gpu', '--no-sandbox', `--user-data-dir=${userData}`],
    env: {
      ...env,
      // A church on the Free plan with no provider of its own. Specs 07 and 10
      // put a Gemini key into this worker's environment for their live tests,
      // and it reached this app when they ran first.
      ...NO_AI_KEYS,
      NODE_ENV: 'test',
      AUTOSERMON_E2E: '1',
      AUTOSERMON_USER_DATA: userData,
      AUTOSERMON_SKIP_ONBOARDING: '1',
      // Never the real site: this profile has no token, but nothing here
      // should be able to find the live gateway if it had one.
      AUTOSERMON_GATEWAY: 'http://127.0.0.1:9'
    },
    timeout: 60_000
  })

  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForSelector('header', { timeout: 30_000 })
}

test.beforeAll(async () => {
  await launchWithAccount(spentFreeAccount())
  asr = await startFakeAsr()
  await invoke(page, 'settings:patch', { transcription: { remoteUrl: asr.url } })
  // Several refusals reach the operator only as a toast, so collect them once.
  await page.evaluate(() => {
    const w = window as unknown as { __SPEC31_TOASTS__?: string[] }
    w.__SPEC31_TOASTS__ = []
    window.autosermon.on((e) => {
      if (e.type === 'toast') w.__SPEC31_TOASTS__!.push(e.message)
    })
  })
})

test.afterAll(async () => {
  await asr?.close()
  await app?.close().catch(() => undefined)
  if (userData) rmSync(userData, { recursive: true, force: true })
})

/** Pushes an account snapshot into the renderer store, as `account:changed` would. */
async function setAccount(patch: Partial<AccountState>): Promise<void> {
  await page.evaluate((a) => {
    const store = (
      window as unknown as {
        __STORE__: { setState: (p: unknown) => void; getState: () => { account: AccountState } }
      }
    ).__STORE__
    store.setState({ account: { ...store.getState().account, ...(a as object) } })
  }, patch)
  await page.waitForTimeout(150)
}

/** Drains the toasts seen since the last call. */
const takeToasts = (): Promise<string[]> =>
  page.evaluate(() => {
    const w = window as unknown as { __SPEC31_TOASTS__: string[] }
    const out = [...w.__SPEC31_TOASTS__]
    w.__SPEC31_TOASTS__ = []
    return out
  })

const settings = (): Promise<Settings> => invoke<Settings>(page, 'settings:get')

/* ------------------------------------------------- 1. the whole gate table */

/** Every feature the platform sells, read off the labels so none can hide. */
const FEATURES = Object.keys(FEATURE_LABELS) as FeatureId[]

/** A signed-in, active Free account with a clean slate. */
const freeAccount = (usage: Partial<AccountState['usage']> = {}): AccountState => ({
  signedIn: true,
  email: 'spec31-free@example.test',
  plan: 'free',
  active: true,
  usage: { ...emptyUsage(), ...usage }
})

test.describe('what Free is, feature by feature', () => {
  test('the feature list is the one this file has verdicts for', () => {
    // A new FeatureId with no decision below would otherwise be silently
    // untested — and an untested feature is one nobody gated.
    // The AI features are not here: credits ration AutoSermon Cloud on every
    // plan, so no tier sells them (section 7 covers Cloud AI on Free).
    expect(FEATURES).toEqual(['cloudTranscription', 'aiImagesHd', 'proPresenter', 'webOutput', 'recapSlides', 'advancedExport'])
  })

  test('Free unlocks cloud transcription and nothing else', () => {
    // Stated as an equality, not a membership check: the failure this guards
    // against is a feature being ADDED to Free, which `includes` would miss.
    expect([...PLANS.free.features]).toEqual(['cloudTranscription'])
  })

  test('a signed-out operator is asked to create an account, and told which plan', () => {
    const out = signedOutAccount()
    expect(effectivePlan(out).id).toBe('free')

    for (const feature of FEATURES) {
      const verdict = gate(out, feature)
      if (feature === 'cloudTranscription') {
        // Signed out is not the same as barred: Free includes cloud minutes, so
        // the tier gate opens and it is the missing token that stops the work
        // further down. The message must stay empty so no screen renders one.
        expect(verdict, 'cloud transcription is on Free, so the tier gate opens').toMatchObject({
          allowed: true,
          reason: 'ok',
          needs: null,
          message: ''
        })
        continue
      }
      const needs = lowestPlanWith(feature)!
      expect(verdict.allowed, `${feature} must be refused when signed out`).toBe(false)
      // 'signin' rather than 'upgrade': there is nothing to upgrade yet, and
      // Locked.tsx renders a different button for each.
      expect(verdict.reason, `${feature} refused for the wrong reason`).toBe('signin')
      expect(verdict.needs?.id).toBe(needs.id)
      expect(verdict.message).toBe(`${FEATURE_LABELS[feature]} needs an AutoSermon account on ${needs.name}.`)
    }
  })

  test('an active Free account is asked to upgrade, and told to what', () => {
    const free = freeAccount()
    expect(effectivePlan(free).id).toBe('free')

    for (const feature of FEATURES) {
      const verdict = gate(free, feature)
      if (feature === 'cloudTranscription') {
        expect(verdict).toMatchObject({ allowed: true, reason: 'ok', message: '' })
        continue
      }
      const needs = lowestPlanWith(feature)!
      expect(verdict.allowed, `${feature} must be refused on Free`).toBe(false)
      expect(verdict.reason, `${feature} refused for the wrong reason`).toBe('upgrade')
      expect(verdict.needs?.id).toBe(needs.id)
      expect(verdict.message).toBe(`${FEATURE_LABELS[feature]} is included with ${needs.name}.`)
    }
  })

  test('the plan named in each refusal is one that can actually be bought', () => {
    // Naming Scale would send an operator to a checkout that does not exist.
    for (const feature of FEATURES) {
      const needs = gate(signedOutAccount(), feature).needs
      if (!needs) continue
      expect(needs.available, `${feature} points at an unsellable plan`).toBe(true)
      expect(['standard', 'pro']).toContain(needs.id)
    }
  })

  test('a lapsed paid subscription is refused exactly like Free, not like a stranger', () => {
    // The account is still there, so every prompt must be "upgrade", never
    // "create an account" — and the library must never be held hostage.
    const lapsed = freeAccount()
    const wasPro: AccountState = { ...lapsed, plan: 'pro', active: false }
    for (const feature of FEATURES) {
      expect(gate(wasPro, feature), `${feature} treats a lapsed account differently`).toEqual(
        gate(lapsed, feature)
      )
    }
    expect(effectivePlan(wasPro).id).toBe('free')
  })
})

/* ---------------------------------------------------- 2. the three limits */

test.describe('the Free limits, exactly', () => {
  test('one device, and the second is over the line', () => {
    expect(PLANS.free.limits.devices).toBe(1)
    expect(atDeviceLimit(freeAccount({ devices: 0 }))).toBe(false)
    expect(atDeviceLimit(freeAccount({ devices: 1 }))).toBe(true)
    expect(atDeviceLimit(freeAccount({ devices: 2 }))).toBe(true)
    // A lapsed Pro account is back to one device, not three.
    expect(atDeviceLimit({ ...freeAccount({ devices: 1 }), plan: 'pro', active: false })).toBe(true)
  })

  test('200 AI credits, per week, counted to the last one', () => {
    expect(PLANS.free.limits.aiCredits).toBe(200)
    expect(PLANS.free.limits.creditPeriod).toBe('week')
    expect(remaining(freeAccount(), 'credits')).toBe(200)
    expect(remaining(freeAccount({ credits: 199 }), 'credits')).toBe(1)
    expect(remaining(freeAccount({ credits: 200 }), 'credits')).toBe(0)
    expect(remaining(freeAccount({ credits: 10_000 }), 'credits')).toBe(0)
    expect(usedFraction(freeAccount({ credits: 100 }), 'credits')).toBeCloseTo(0.5, 5)
  })

  test('the weekly credit allowance is Free’s to spend, on AutoSermon Cloud', () => {
    /*
     * The pricing page sells "200 AI credits / week" on Free. Cloud AI used to
     * be gated on features Free did not have, so those credits could never be
     * spent; now Cloud gates on the account and the credits alone, so the
     * quota branch is what stops a Free account, at exactly 200.
     */
    expect(cloudAiGate(freeAccount({ credits: 199 })).allowed).toBe(true)
    const spent = cloudAiGate(freeAccount({ credits: 200 }))
    expect(spent.allowed).toBe(false)
    expect(spent.reason).toBe('quota')
    expect(spent.needs?.id).toBe('standard')
    expect(spent.message).toBe('This week’s AI credits are used up; upgrade to Standard or add an AI provider key.')
  })

  test('120 cloud minutes, and the gate turns at exactly 120', () => {
    expect(PLANS.free.limits.cloudMinutes).toBe(120)
    expect(gate(freeAccount({ minutes: 119 }), 'cloudTranscription', 'minutes').allowed).toBe(true)
    expect(gate(freeAccount({ minutes: 119.9 }), 'cloudTranscription', 'minutes').allowed).toBe(true)

    const spent = gate(freeAccount({ minutes: 120 }), 'cloudTranscription', 'minutes')
    expect(spent.allowed).toBe(false)
    // Quota, not upgrade: the plan is right, the allowance is gone. The two
    // render different buttons, and only one of them is honest here.
    expect(spent.reason).toBe('quota')
    expect(spent.message).toBe('You have used every cloud transcription minute on Free.')
    expect(spent.needs?.id).toBe('standard')
  })

  test('the minute allowance is lifetime, so no clock ever gives it back', () => {
    expect(PLANS.free.limits.minutePeriod).toBe('lifetime')
    // Not "has not rolled yet" — never rolls, at any distance, in either
    // direction, which is what separates lifetime from a long month.
    expect(windowElapsed('lifetime', new Date(0).toISOString())).toBe(false)
    expect(windowElapsed('lifetime', '2020-01-01T00:00:00.000Z')).toBe(false)
    expect(windowElapsed('lifetime', new Date(Date.now() + 86_400_000).toISOString())).toBe(false)
    // Meanwhile the weekly credit window on that same stamp has long elapsed,
    // which is what makes the pair worth asserting together.
    expect(windowElapsed('week', new Date(0).toISOString())).toBe(true)
  })
})

/* ------------------------------ 3. the app honours a spent Free allowance */

test.describe('the app honours a spent Free allowance', () => {
  test('the seeded account survives the boot, minutes intact and credits rolled', async () => {
    const account = await invoke<AccountState>(page, 'account:state')

    expect(account.signedIn).toBe(true)
    expect(account.plan).toBe('free')
    // The weekly window opened in 1970, so the credits are handed back...
    expect(account.usage.credits, 'the weekly credit window should have rolled').toBe(0)
    // ...and the lifetime minutes are not, by the same rollover pass. This is
    // the assertion that tells a real lifetime allowance from a monthly one:
    // both windows share one `since`, and only one of them may reset off it.
    expect(account.usage.minutes, 'a lifetime allowance must never roll over').toBe(120)
    expect(new Date(account.usage.since).getTime()).toBeGreaterThan(Date.now() - 10 * 60_000)
  })

  test('a spent lifetime allowance still refuses cloud transcription after the roll', async () => {
    // Re-read after the roll rewrote `since` to now: the refusal has to come
    // from the minutes themselves, not from a stale timestamp.
    await invoke(page, 'account:state')
    const account = await invoke<AccountState>(page, 'account:state')
    expect(remaining(account, 'minutes')).toBe(0)
    expect(gate(account, 'cloudTranscription', 'minutes').reason).toBe('quota')
  })

  test('starting AutoSermon Cloud transcription is refused, and says which allowance is gone', async () => {
    test.skip(!CLOUD_TRANSCRIPTION_LIVE, 'AutoSermon Cloud transcription is not live')
    await invoke(page, 'transcribe:stop').catch(() => undefined)
    const before = (await invoke<AccountState>(page, 'account:state')).usage.minutes

    // The defaults are cloud mode on the autosermon provider, which is the one
    // path that draws on the subscription.
    const s = await settings()
    expect(s.transcription.cloudProvider).toBe('autosermon')

    await takeToasts()
    let message = ''
    await invoke(page, 'transcribe:start', 'cloud').catch((err: Error) => {
      message = err.message
    })

    expect(message, 'a refused start must say why').toMatch(/cloud transcription minute/i)
    expect(message).toContain('Free')

    // And it has to reach the operator, not just the caller: a refusal nobody
    // sees looks exactly like the app freezing at the worst possible moment.
    expect((await takeToasts()).join(' ')).toMatch(/cloud transcription minute/i)

    const status = await storeState<TranscriptionStatus>(page, 'transcription')
    // The refusal has to actually stop it. Cloud must not be listening, whether
    // the app errored outright or dropped down to a local engine.
    expect(status.state === 'listening' && status.mode === 'cloud').toBe(false)

    // And a refused start must not bill. A gate that charges for work it would
    // not do is worse than no gate at all.
    const after = (await invoke<AccountState>(page, 'account:state')).usage.minutes
    expect(after).toBe(before)
  })

  test('a local splitting template still builds slides on Free', async () => {
    /*
     * Free keeps every splitter that costs us nothing — the QuickImport modal
     * promises exactly that, and gating the whole importer would take away
     * work no allowance pays for. Asserted here so a future "lock the
     * importer" change has to argue with a test rather than slip through.
     */
    const templates = await storeState<Array<{ id: string; processing: string }>>(page, 'templates')
    const local = templates.find((t) => t.processing !== 'ai')
    expect(local, 'the shipped templates should include a local splitter').toBeTruthy()
    const slides = await invoke<unknown[]>(page, 'ai:slidesFromText', 'One line\n\nAnother line', local!.id)
    expect(slides.length).toBeGreaterThan(0)
  })

  test('unmetered work still runs, because Free is not a lock-out', async () => {
    // The whole point of falling back to Free rather than locking the account
    // is that the church still runs on Sunday. Remote transcription draws on
    // nothing of ours and must start on a spent account.
    await invoke(page, 'transcribe:start', 'remote')
    await expect
      .poll(async () => (await storeState<TranscriptionStatus>(page, 'transcription')).state, { timeout: 8000 })
      .toBe('listening')
    await invoke(page, 'transcribe:stop')
  })
})

/* --------------------------------- 4. signed out, before anything is paid */

test.describe('signed out', () => {
  test.beforeAll(async () => {
    // Drops the token and resets usage, exactly as the Sign out button does.
    await invoke(page, 'account:signOut')
    await page.waitForTimeout(200)
  })

  test('signing out really does return the app to Free with a clean slate', async () => {
    const account = await invoke<AccountState>(page, 'account:state')
    expect(account.signedIn).toBe(false)
    expect(account.email).toBeNull()
    expect(account.plan).toBe('free')
    expect(account.usage.minutes).toBe(0)
    expect(account.usage.credits).toBe(0)
  })

  test('the assistant signed out, with no provider, asks for a sign-in or a key instead of answering', async () => {
    // Signed out there is nobody to bill, so AutoSermon Cloud is never used:
    // the reply names both ways to get an AI provider.
    const reply = await invoke<{ text: string }>(page, 'ai:assistant', 'Summarise the sermon', {}, 'spec31-conv')
    expect(reply.text).toMatch(/No AI provider is set up/)
    expect(reply.text).toMatch(/sign in for AutoSermon Cloud/i)
  })

  test('cloud transcription is refused for want of an account, not for want of minutes', async () => {
    test.skip(!CLOUD_TRANSCRIPTION_LIVE, 'AutoSermon Cloud transcription is not live')
    // Free includes the feature and the allowance is now untouched, so the tier
    // gate opens — and the app must still refuse, because there is no account
    // to bill. Getting this the wrong way round would tell a brand new operator
    // their free minutes were spent before they had started.
    const account = await invoke<AccountState>(page, 'account:state')
    expect(gate(account, 'cloudTranscription', 'minutes').allowed).toBe(true)

    let message = ''
    await invoke(page, 'transcribe:start', 'cloud').catch((err: Error) => {
      message = err.message
    })
    expect(message).toMatch(/sign in/i)
    expect(message, 'this is not a quota problem').not.toMatch(/minute/i)

    const status = await storeState<TranscriptionStatus>(page, 'transcription')
    expect(status.state === 'listening' && status.mode === 'cloud').toBe(false)
  })
})

/* --------------------------- 5. the UI blocks what Free cannot start */

test.describe('the UI blocks what Free cannot start', () => {
  test.beforeAll(async () => {
    await setAccount(signedOutAccount())
  })

  test.afterAll(async () => {
    // Leave nothing switched on for the next describe, whatever happened above.
    await invoke(page, 'settings:patch', {
      display: { web: { enabled: false }, ndi: { enabled: false } },
      ai: { defaultProvider: '' }
    })
    await invoke(page, 'server:stop').catch(() => undefined)
  })

  test('the AI slide builder button says it needs an AI provider, not a plan', async () => {
    await goTo(page, 'service')
    const button = page.getByRole('button', { name: /AI slide builder/ })
    await expect(button).toBeVisible()

    // The control is never hidden, but it must say what it needs. With Cloud
    // not live that is a provider of the church's own, on every plan.
    await expect(button).toHaveAttribute('title', 'Needs an AI provider')
    await expect(button).not.toContainText('Standard')
  })

  test('the quick import offers no AI preview without a provider, only the reason and the way to fix it', async () => {
    const templates = await storeState<Array<{ id: string; processing: string }>>(page, 'templates')
    const aiTemplate = templates.find((t) => t.processing === 'ai')
    expect(aiTemplate, 'the shipped templates should include an AI one').toBeTruthy()

    await page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: unknown) => void } } }).__STORE__
        .getState()
        .setOverlay({ quickImportOpen: true })
    )
    await page.waitForTimeout(300)
    await page.locator('select[title="How the text is split into slides"]').selectOption(aiTemplate!.id)
    await page.getByLabel('Text to import').fill('One line\n\nAnother line')
    await page.waitForTimeout(400)

    // The note replaces the "Preview with AI" affordance outright, so there is
    // no button to press and no request to fail.
    const note = page.getByTestId('ai-provider-needed')
    await expect(note).toContainText('needs an AI provider')
    await expect(note).not.toContainText('Standard')
    await expect(page.getByRole('button', { name: 'Preview with AI' })).toHaveCount(0)

    // Its one button closes the dialog and opens Settings → AI providers.
    await note.getByRole('button', { name: 'Set up AI provider' }).click()
    await page.waitForTimeout(300)
    expect(await storeState<boolean>(page, 'quickImportOpen')).toBe(false)
    expect(await storeState<string>(page, 'settingsPage')).toBe('ai')
    await goTo(page, 'service')
  })

  test('the web display switch is not a control at all on Free', async () => {
    await page.evaluate(() =>
      (
        window as unknown as {
          __STORE__: { getState: () => { setSettingsPage: (p: string, t?: string) => void } }
        }
      ).__STORE__
        .getState()
        .setSettingsPage('display', 'Web display')
    )
    await page.waitForTimeout(400)

    // Found by the description an operator reads, not by a hashed class name.
    const row = page
      .locator('button,div')
      .filter({ hasText: 'Show the audience screen in a browser on your network' })
      .last()
    await expect(row).toHaveAttribute('title', 'Web output needs an AutoSermon account on Standard.')
    // A locked SwitchRow drops its onClick, so it renders as a div rather than
    // a button: there is nothing left to press. That is stronger than a
    // `disabled` attribute, which a stray click handler could still bypass.
    expect(await row.evaluate((el) => el.tagName)).toBe('DIV')

    await row.click({ force: true })
    await page.waitForTimeout(500)
    expect((await settings()).display.web.enabled, 'a locked switch must not change the setting').toBe(false)
    const server = await invoke<{ running: boolean }>(page, 'server:status')
    expect(server.running, 'and must not start the server behind it').toBe(false)
  })

  test('the ProPresenter switch is not a control at all on Free', async () => {
    await page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
        .getState()
        .setSettingsPage('integrations')
    )
    await page.waitForTimeout(400)

    const row = page
      .locator('button,div')
      .filter({ hasText: 'Writes what is on screen to text files' })
      .last()
    await expect(row).toHaveAttribute('title', 'ProPresenter output needs an AutoSermon account on Standard.')
    expect(await row.evaluate((el) => el.tagName)).toBe('DIV')

    await row.click({ force: true })
    await page.waitForTimeout(500)
    expect((await settings()).integrations.proPresenter).toBe(false)
  })

  test('the locked panel explains itself and offers exactly one way out', async () => {
    // LockNote is the inline strip. Signed out means "create an account", not
    // "upgrade" — there is nothing to upgrade from yet.
    const note = page.getByRole('note').first()
    await expect(note).toContainText('ProPresenter output needs an AutoSermon account on Standard.')
    await expect(note.getByRole('button', { name: 'Create account' })).toBeVisible()
  })

  test('with no AI provider the assistant says it needs one, not which plan to buy', async () => {
    /*
     * AutoSermon Cloud is not live, so the default is no provider at all and
     * nothing AI is plan-locked. What stops the assistant on a fresh install
     * is the missing provider, and that is what it has to say — with the one
     * button that fixes it.
     */
    expect((await settings()).ai.defaultProvider).toBe('')
    await page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: unknown) => void } } }).__STORE__
        .getState()
        .setOverlay({ assistantOpen: true })
    )
    await page.waitForTimeout(600)

    const drawer = page.locator('aside[aria-label="Assistant"]')
    await expect(drawer).toBeVisible()
    await expect(drawer).toContainText('The assistant needs an AI provider')
    await expect(drawer).not.toContainText('Standard')

    // The composer itself is closed, not just the Send button — so there is no
    // Enter key to press round the block, and the placeholder says why.
    const composer = drawer.getByLabel('Message the assistant')
    await expect(composer).toBeDisabled()
    await expect(composer).toHaveAttribute('placeholder', 'Needs an AI provider')
    await expect(drawer.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect((await storeState<unknown[]>(page, 'assistantMessages')).length).toBe(0)

    await drawer.getByRole('button', { name: 'Set up AI provider' }).click()
    await page.waitForTimeout(300)
    expect(await storeState<string>(page, 'screen')).toBe('settings')
    expect(await storeState<string>(page, 'settingsPage')).toBe('ai')
    expect(await storeState<boolean>(page, 'assistantOpen')).toBe(false)
  })

  test('a church on its own AI provider is not gated, in the assistant as in the Bible tabs', async () => {
    /*
     * The gate exists to protect OUR spend. A church paying its own OpenAI
     * bill is not spending our allowance, and the Bible tabs draw that line
     * explicitly (`usesOurCloud ? entitlement : { ...entitlement, allowed: true }`
     * in ChapterTab.tsx:46 and ChatTab.tsx:80). ai/index.ts:203 draws it too:
     * it only gates a completion when `provider === 'cloud'`.
     *
     * AssistantDrawer.tsx:38 does not — it calls `useEntitlement('assistant')`
     * raw, and `gate()` knows nothing about which provider is selected. Its own
     * comment at line 122 says "Only our hosted tier is gated. A church on its
     * own key pays its own bill, and `gate` returns allowed for it", which is
     * the behaviour this asserts.
     */
    await invoke(page, 'settings:setSecret', 'openai', 'sk-spec31-own-key')
    await invoke(page, 'settings:patch', { ai: { defaultProvider: 'openai' } })
    await page.waitForTimeout(400)
    expect((await settings()).ai.defaultProvider).toBe('openai')

    try {
      await page.evaluate(() =>
        (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: unknown) => void } } }).__STORE__
          .getState()
          .setOverlay({ assistantOpen: true })
      )
      await page.waitForTimeout(600)

      const drawer = page.locator('aside[aria-label="Assistant"]')
      await expect(
        drawer.getByLabel('Message the assistant'),
        'the assistant should be usable on the operator’s own provider'
      ).toBeEnabled()
      await expect(drawer).not.toContainText('needs an AI provider')

      await page.evaluate(() =>
        (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: unknown) => void } } }).__STORE__
          .getState()
          .setOverlay({ assistantOpen: false })
      )
    } finally {
      await invoke(page, 'settings:clearSecret', 'openai')
      await invoke(page, 'settings:patch', { ai: { defaultProvider: '' } })
    }
  })

  test('the schedule importer names no plan: it runs on the church’s own provider', async () => {
    /** The importer's menu row, read with the Load schedule submenu open. */
    const importerLabel = async (): Promise<string> => {
      await goTo(page, 'timer')
      await page.getByRole('button', { name: /Load schedule/ }).first().click()
      await page.waitForTimeout(300)
      // The importer lives in the "Load schedule" submenu, which opens on hover.
      await page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: 'Load schedule' }).first().hover()
      await page.waitForTimeout(300)
      const item = page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: 'From image (AI)' }).first()
      await item.waitFor({ state: 'visible' })
      const label = (await item.innerText()).trim()
      await page.keyboard.press('Escape')
      await page.waitForTimeout(200)
      return label
    }

    // Signed out, a choice of AutoSermon Cloud cannot be used, and nothing
    // here is sold on a plan either way.
    await invoke(page, 'settings:patch', { ai: { defaultProvider: 'cloud' } })
    await page.waitForTimeout(300)
    expect(await importerLabel()).not.toContain('Standard')

    // On the church's own key it is not gated, like every other AI feature:
    // it used to ask for Standard here too.
    await invoke(page, 'settings:patch', { ai: { defaultProvider: 'openai' } })
    await page.waitForTimeout(300)
    expect(await importerLabel()).toBe('From image (AI)')
  })

  test('the web display cannot be started from the program panel either', async () => {
    /*
     * Settings → Display gates this switch, but the same paid feature has a
     * second door: the display menu under the program preview. A gate that
     * covers one route and not the other is not a gate, so this drives the
     * route the settings page does not own.
     */
    await goTo(page, 'service')
    await page.locator('button[title="Output to preview"]').first().click()
    await page.waitForTimeout(300)

    await page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: /^Web display/ }).first().click()
    await page.waitForTimeout(900)

    const s = await settings()
    const server = await invoke<{ running: boolean }>(page, 'server:status')
    // Both in one assertion so a failure shows how far the bypass got.
    expect(
      { enabled: s.display.web.enabled, serverRunning: server.running },
      'Free must not be able to turn the web display on from the program panel'
    ).toEqual({ enabled: false, serverRunning: false })
  })
})

/* --------------------------- 6. a gate never interrupts work on screen */

test.describe('a gate never interrupts work already on screen', () => {
  test('losing the plan mid-service leaves the output exactly as it was', async () => {
    /*
     * The rule at the top of entitlements.ts, tested the only way that means
     * anything: with real content live and the account pulled out from under
     * it. Sunday morning does not stop because a quota rolled over.
     */
    await setAccount({ signedIn: true, active: true, plan: 'pro', email: 'spec31-pro@example.test' })
    await goTo(page, 'service')

    const items = await storeState<ServiceItem[]>(page, 'items')
    const target = items.find((i) => i.slides.length >= 2)
    expect(target, 'the seeded library should hold an item with slides').toBeTruthy()
    await page.evaluate(
      (id) =>
        (window as unknown as { __STORE__: { getState: () => { setActiveItem: (i: string) => void } } }).__STORE__
          .getState()
          .setActiveItem(id),
      target!.id
    )
    await page.waitForTimeout(300)

    await page.locator('[data-slide-index="1"]').click()
    await expect
      .poll(async () => (await invoke<ProgramState>(page, 'program:state')).content?.type, { timeout: 5000 })
      .toBe('slide')

    // A live transcript is the other thing on screen a quota change could
    // plausibly wipe, so put words into that too.
    await invoke(page, 'transcribe:start', 'remote')
    await expect
      .poll(async () => (await storeState<TranscriptionStatus>(page, 'transcription')).state, { timeout: 8000 })
      .toBe('listening')
    await invoke(page, 'transcribe:pushText', 'For God so loved the world', true)
    await expect
      .poll(async () => (await storeState<unknown[]>(page, 'transcript')).length, { timeout: 5000 })
      .toBeGreaterThan(0)

    const programBefore = await invoke<ProgramState>(page, 'program:state')
    const paintedBefore = await page.locator('[data-tour="program"]').innerText()
    const transcriptBefore = await storeState<Array<{ text: string }>>(page, 'transcript')
    expect(paintedBefore.length, 'the program panel should be painting something').toBeGreaterThan(0)

    // The subscription lapses and every allowance goes at once — the worst
    // version of the event this rule exists for.
    await setAccount({
      active: false,
      plan: 'free',
      usage: { credits: 200, minutes: 120, since: new Date().toISOString(), devices: 1 }
    })
    await page.waitForTimeout(800)

    const programAfter = await invoke<ProgramState>(page, 'program:state')
    expect(programAfter.content, 'the output must not be cleared').toEqual(programBefore.content)
    expect(programAfter.live).toBe(programBefore.live)
    expect(programAfter.blackout, 'nothing may blank the projector').toBe(false)
    expect(await page.locator('[data-tour="program"]').innerText()).toBe(paintedBefore)
    expect(await storeState<Array<{ text: string }>>(page, 'transcript')).toEqual(transcriptBefore)
    expect((await storeState<TranscriptionStatus>(page, 'transcription')).state).toBe('listening')

    // ...and yet the gate DID land. Same event, two outcomes: nothing already
    // on screen moved, and nothing new can be started. Without this half the
    // assertions above would pass just as well if entitlements were ignored.
    const account = await storeState<AccountState>(page, 'account')
    expect(gate(account, 'webOutput').allowed, 'web output must be refused to new work on Free').toBe(false)

    await invoke(page, 'transcribe:stop')
  })

  test('the deck already live can still be driven after the plan lapses', async () => {
    // Refusing to START work is the gate's whole remit. Advancing the deck that
    // is already up is work in progress, and has to keep working.
    const before = await invoke<ProgramState>(page, 'program:state')
    await page.locator('[data-slide-index="0"]').click()
    await expect
      .poll(async () => (await invoke<ProgramState>(page, 'program:state')).content, { timeout: 5000 })
      .not.toEqual(before.content)

    const after = await invoke<ProgramState>(page, 'program:state')
    expect(after.content?.type).toBe('slide')
    expect(after.content).toMatchObject({ slideIndex: 0 })
  })

  test('clearing the output stays the operator’s decision, never the gate’s', async () => {
    await invoke(page, 'program:clear')
    expect((await invoke<ProgramState>(page, 'program:state')).content).toBeNull()
  })
})

/* ------------------------------------ 7. AutoSermon Cloud AI on Free */

/**
 * Cloud AI on the Free plan, against a stand-in gateway (./cloud-gateway.ts),
 * never the real site or DigitalOcean.
 *
 * A second app, signed in on Free with a token the stand-in accepts and no AI
 * key of its own, so the only provider that can answer is AutoSermon Cloud.
 */
test.describe('AutoSermon Cloud AI on Free', () => {
  let gw: CloudGateway
  let cloudApp: Harness

  test.beforeAll(async () => {
    gw = await startCloudGateway('free')
    cloudApp = await launch({
      userData: signedInProfile(gw),
      env: { ...NO_AI_KEYS, AUTOSERMON_GATEWAY: gw.url }
    })
    // A local Ollama must not count as the church's own provider here.
    await invoke(cloudApp.page, 'settings:patch', { ai: { providers: { ollama: { baseUrl: 'http://127.0.0.1:9' } } } })
    await expect
      .poll(async () => (await invoke<AccountState>(cloudApp.page, 'account:state')).syncedAt, { timeout: 20_000 })
      .toBeTruthy()
    await invoke(cloudApp.page, 'ai:providers')
  })

  test.afterAll(async () => {
    await cloudApp?.close()
    await gw?.close()
  })

  const ask = async (): Promise<{ text: string; error: string }> => {
    let error = ''
    const res = await invoke<{ text: string }>(cloudApp.page, 'ai:complete', {
      model: '',
      messages: [{ role: 'user', content: 'Two lines about grace.' }]
    }).catch((err: Error) => {
      error = err.message
      return { text: '' }
    })
    return { text: res.text, error }
  }

  test('with no key of its own, a signed-in Free account is answered by AutoSermon Cloud', async () => {
    const providers = await invoke<Array<{ id: string; configured: boolean }>>(cloudApp.page, 'ai:providers')
    expect(providers.find((p) => p.id === 'cloud')?.configured).toBe(true)

    const before = gw.chats.length
    const { text, error } = await ask()
    expect(error).toBe('')
    expect(text).toBe(STAND_IN_ANSWER)
    expect(gw.chats.length).toBe(before + 1)
    const chat = gw.chats[gw.chats.length - 1]
    expect(chat.path).toBe('/api/v1/ai/chat')
    expect(chat.auth, 'the device token, not an API key').toBe(`Bearer ${gw.token}`)
  })

  test('the gateway meters the credits once, and the app shows its total', async () => {
    const used = gw.snapshot.usage.credits
    await expect
      .poll(async () => (await invoke<AccountState>(cloudApp.page, 'account:state')).usage.credits)
      .toBe(used)
    // Metered by the gateway as it answered, so never reported again: a
    // second report would charge the church twice for one request.
    await invoke(cloudApp.page, 'account:refresh')
    expect(gw.reports.every((r) => !Number(r.usedCredits ?? 0))).toBe(true)
    expect(gw.snapshot.usage.credits).toBe(used)
  })

  test('a spent week is refused before anything is sent, with the way out', async () => {
    gw.snapshot.usage.credits = PLANS.free.limits.aiCredits
    await invoke(cloudApp.page, 'account:refresh')
    const before = gw.chats.length
    const { error } = await ask()
    expect(error).toContain('This week’s AI credits are used up; upgrade to Standard or add an AI provider key.')
    expect(gw.chats.length, 'nothing reaches the gateway once the week is spent').toBe(before)
  })

  test('the gateway’s own refusal reaches the operator in its own words', async () => {
    gw.snapshot.usage.credits = 0
    await invoke(cloudApp.page, 'account:refresh')
    const sentence = 'Your Free plan covers 1 device for AutoSermon Cloud; sign one out in the workspace or upgrade.'
    gw.refuseNext(403, sentence, 'device_limit')
    expect((await ask()).error).toContain(sentence)
  })

  test('a key of the church’s own comes first when no provider is chosen', async () => {
    await invoke(cloudApp.page, 'settings:setSecret', 'openai', 'sk-spec31-own-key')
    await invoke(cloudApp.page, 'settings:patch', { ai: { providers: { openai: { baseUrl: `${gw.url}/v1` } } } })
    try {
      const cloudBefore = gw.chats.length
      const ownBefore = gw.ownKey.length
      expect((await ask()).text).toBe(STAND_IN_ANSWER)
      expect(gw.ownKey.length, 'the church’s own provider answered').toBe(ownBefore + 1)
      expect(gw.chats.length, 'and no credits were spent').toBe(cloudBefore)

      // Choosing Cloud explicitly wins over the key.
      await invoke(cloudApp.page, 'settings:patch', { ai: { defaultProvider: 'cloud' } })
      await ask()
      expect(gw.chats.length).toBe(cloudBefore + 1)
    } finally {
      await invoke(cloudApp.page, 'settings:patch', { ai: { defaultProvider: '' } })
      await invoke(cloudApp.page, 'settings:clearSecret', 'openai')
      // Re-reads the keychain, so the removed key stops counting at once.
      await invoke(cloudApp.page, 'ai:providers')
    }
  })

  test('the AI providers page shows the credits left, and signing out takes Cloud away', async () => {
    await cloudApp.page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
        .getState()
        .setSettingsPage('ai')
    )
    const left = PLANS.free.limits.aiCredits - gw.snapshot.usage.credits
    await expect(cloudApp.page.getByTestId('cloud-credits')).toContainText(`${left.toLocaleString()} of 200 left this week`)

    await invoke(cloudApp.page, 'account:signOut')
    const before = gw.chats.length
    const { error } = await ask()
    expect(error).toMatch(/No AI provider is set up/)
    expect(error).toMatch(/sign in for AutoSermon Cloud/i)
    expect(gw.chats.length, 'signed out, nothing goes to Cloud').toBe(before)
  })
})
