/**
 * The controls the release audit still found untested around the app's shell:
 * setup's Back, its translation download and its permission rows, the web
 * display chosen on a plan that has it; the tour's Back and its shade; the
 * three ways an upgrade note points onward; the ProPresenter import's own
 * Browse; the translations window's third-party catalogues and its two links;
 * and the Bible screen's and the header's failure paths — each driven like an
 * operator, with what it should have done read back.
 *
 * A failure the app can meet in the field (a store that does not answer, a
 * main-process call that throws) is made by answering that one call from the
 * main process, as a real fault would arrive.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, goTo, invoke, launch, storeState, type Harness } from './helpers'
import { startCloudGateway } from './cloud-gateway'
import {
  dialogAsked,
  failIpc,
  openPage,
  recordShell,
  restoreFetch,
  shellCalls,
  spyIpc,
  stubFetch,
  stubOpenDialog,
  toast
} from './settings-kit'
import { writeWorkspace } from './propresenter-fixture'
import type { BibleTranslation, Output, ProgramState, Settings } from '../../src/shared/types'

/* ------------------------------------------------------------------ rig */

const SETUP = '[role="dialog"][aria-label="Set up AutoSermon"]'
const TOUR = '[role="dialog"][aria-label^="Tour:"]'

/** A profile signed in on a plan, with nothing spent. */
function profileOn(plan: 'standard' | 'free', extra: Record<string, unknown> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), `autosermon-e2e-135-${plan}-`))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: `spec135-${plan}@church.test`,
        plan,
        active: true,
        usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 },
        ...extra
      },
      unreported: { credits: 0, minutes: 0 }
    }),
    'utf8'
  )
  return dir
}

/** A translation in the layout the downloader reads, long enough to be taken for one. */
function fakeBible(id: string): unknown {
  const verses: Array<{ b: number; c: number; v: number; t: string }> = []
  for (let c = 1; c <= 40; c++) for (let v = 1; v <= 30; v++) verses.push({ b: 1, c, v, t: `${id} Genesis ${c}:${v}.` })
  verses.push({ b: 43, c: 3, v: 16, t: `For God so loved the world (${id}).` })
  return { verses }
}

/**
 * Answers one main-process call from the spec: each answer in turn (the last
 * repeated), an `{ error }` answer as a thrown fault, or — with `pass` — the
 * real answer after `delayMs`, so a spinner can be seen.
 */
async function stubIpc(
  h: Harness,
  key: string,
  opts: { replies?: unknown[]; delayMs?: number; pass?: boolean }
): Promise<void> {
  await h.app.evaluate(({ ipcMain }, [name, o]) => {
    type Handler = (event: unknown, key: string, ...args: unknown[]) => unknown
    const box = globalThis as unknown as {
      __STUB135__?: Record<string, { replies: unknown[]; i: number; delayMs: number; pass: boolean }>
      __WRAPPED135__?: boolean
    }
    box.__STUB135__ = { ...(box.__STUB135__ ?? {}), [name as string]: { replies: [], i: 0, delayMs: 0, pass: false, ...(o as object) } }
    if (box.__WRAPPED135__) return
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
    const real = map.get('autosermon:invoke')
    if (!real) throw new Error('the IPC router is not installed')
    map.set('autosermon:invoke', async (event, k, ...args) => {
      const stub = box.__STUB135__?.[k]
      if (!stub) return real(event, k, ...args)
      if (stub.delayMs) await new Promise((r) => setTimeout(r, stub.delayMs))
      if (stub.pass) return real(event, k, ...args)
      const reply = stub.replies[Math.min(stub.i, stub.replies.length - 1)] as { error?: string } | undefined
      stub.i += 1
      if (reply && typeof reply === 'object' && 'error' in reply && Object.keys(reply).length === 1) throw new Error(reply.error)
      return reply
    })
    box.__WRAPPED135__ = true
  }, [key, opts] as const)
}

const unstub = (h: Harness, key: string): Promise<void> =>
  h.app.evaluate((_, name) => {
    const box = globalThis as unknown as { __STUB135__?: Record<string, unknown> }
    if (box.__STUB135__) delete box.__STUB135__[name]
  }, key)

const settingsOf = (h: Harness): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')

/* --------------------------------------------------------------- setup */

test.describe('setup', () => {
  let h: Harness
  test.describe.configure({ mode: 'serial' })
  test.beforeAll(async () => {
    h = await launch({ seed: false })
    await h.page.waitForSelector(SETUP, { timeout: 20_000 })
  })
  test.afterAll(async () => {
    await restoreFetch(h).catch(() => undefined)
    await h?.close()
  })

  const counter = (): ReturnType<Page['locator']> => h.page.locator(`${SETUP} [class*="counter"]`)
  const goToStep = async (name: string): Promise<void> => {
    await h.page.locator(`${SETUP} [aria-label^="Step "][aria-label$=": ${name}"]`).click()
    await expect(counter()).toContainText(name)
  }

  test('Back goes to the step before, one at a time', async () => {
    await goToStep('Output')
    await expect(counter()).toContainText('Step 4 of 7 · Output')
    await h.page.locator(SETUP).getByRole('button', { name: 'Back', exact: true }).click()
    await expect(counter()).toContainText('Step 3 of 7 · Bible')
    await h.page.locator(SETUP).getByRole('button', { name: 'Back', exact: true }).click()
    await expect(counter()).toContainText('Step 2 of 7 · Account')
  })

  test('a translation that is not installed downloads, and is then the one in use', async () => {
    await stubFetch(h, [
      { match: 'scrollmapper.*/ASV\\.json', json: fakeBible('ASV') },
      { match: 'scrollmapper.*/AKJV\\.json', status: 404 }
    ])
    await goToStep('Bible')
    const asv = h.page.locator(`${SETUP} button[title="Download American Standard Version (1901)"]`)
    await expect(asv).toBeVisible()
    await asv.click()
    await expect.poll(() => storeState<string>(h.page, 'translation'), { timeout: 30_000 }).toBe('ASV')
    const installed = await invoke<BibleTranslation[]>(h.page, 'bible:translations')
    expect(installed.find((t) => t.id === 'ASV')?.installed).toBe(true)
    // Now installed, the row offers it rather than a download, and shows it chosen.
    await expect(h.page.locator(`${SETUP} button[title="American Standard Version (1901)"]`)).toHaveAttribute('aria-pressed', 'true')
  })

  test('a download that fails says why, and the translation in use stays', async () => {
    await goToStep('Bible')
    await h.page.locator(`${SETUP} button[title="Download American King James Version"]`).click()
    await expect(h.page.locator(`${SETUP} [role="alert"]`)).toBeVisible({ timeout: 30_000 })
    expect(await storeState<string>(h.page, 'translation')).toBe('ASV')
    await restoreFetch(h)
  })

  test('a licensed translation not bought is never offered as a download', async () => {
    await goToStep('Bible')
    // The step lists the free ones; a licensed one shows only as the store has it (owned, or Buy).
    await expect(h.page.locator(`${SETUP} button[title="Download American Standard Version (1901)"], ${SETUP} button[title="American Standard Version (1901)"]`)).toHaveCount(1)
    const catalog = await invoke<BibleTranslation[]>(h.page, 'bible:catalog')
    const licensed = catalog.filter((t) => t.licensed && !t.installed && t.store?.state !== 'owned')
    expect(licensed.length, 'the catalog lists no licensed translations to check').toBeGreaterThan(0)
    for (const t of licensed) {
      await expect(h.page.locator(`${SETUP} button[title="Download ${t.name}"]`), `${t.id} was offered as a download`).toHaveCount(0)
    }
  })

  test('Permissions: Allow asks the system and shows Granted; Network → Check reads again', async () => {
    const denied = { microphone: 'denied', camera: 'denied', network: 'denied' }
    await stubIpc(h, 'system:permissions', { replies: [denied, { ...denied, microphone: 'granted', network: 'granted' }] })
    await stubIpc(h, 'system:requestPermission', { replies: [{ ...denied, microphone: 'granted' }] })
    await spyIpc(h, ['system:requestPermission'])
    await goToStep('Permissions')
    const rowOf = (name: string) => h.page.locator(`${SETUP} [class*="permRow"]`).filter({ hasText: name })

    await expect(rowOf('Microphone').getByRole('button', { name: 'Allow' })).toBeVisible()
    await expect(rowOf('Network').getByRole('button', { name: 'Check' })).toBeVisible()

    await rowOf('Microphone').getByRole('button', { name: 'Allow' }).click()
    await expect(rowOf('Microphone')).toContainText('Granted')
    await expect(rowOf('Camera').getByRole('button', { name: 'Allow' })).toBeVisible()

    await rowOf('Network').getByRole('button', { name: 'Check' }).click()
    await expect(rowOf('Network')).toContainText('Granted')
    await unstub(h, 'system:permissions')
    await unstub(h, 'system:requestPermission')
  })
})

test.describe('setup on a plan with the web display', () => {
  test('choosing Web display starts the local server and turns the display on', async () => {
    const h = await launch({ seed: false, userData: profileOn('standard') })
    try {
      await h.page.waitForSelector(SETUP, { timeout: 20_000 })
      await invoke(h.page, 'settings:patch', { network: { port: 20_220 } })
      await h.page.locator(`${SETUP} [aria-label^="Step "][aria-label$=": Output"]`).click()
      const web = h.page.locator(`${SETUP} [class*="list"] button`).filter({ hasText: 'Web display' })
      await expect(web).toBeEnabled()
      await expect(web).toContainText('Opens in a browser on your network')
      await web.click()
      await expect(web).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(async () => (await settingsOf(h)).display.web.enabled).toBe(true)
      await expect.poll(async () => (await invoke<{ running: boolean }>(h.page, 'server:status')).running).toBe(true)
      const res = await fetch('http://127.0.0.1:20220/display')
      expect(res.status).toBe(200)
    } finally {
      await invoke(h.page, 'server:stop').catch(() => undefined)
      await h.close()
    }
  })
})

/* ---------------------------------------------------------------- tour */

test.describe('the tour', () => {
  test('Back returns to the step before, and a click on the shade ends the tour', async () => {
    const h = await launch()
    try {
      await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ tourOpen: true }))
      const tour = h.page.locator(TOUR)
      const count = tour.locator('[class*="count"]')
      await expect(count).toHaveText(/^1 \//)
      await tour.getByRole('button', { name: 'Next', exact: true }).click()
      await expect(count).toHaveText(/^2 \//)
      await tour.getByRole('button', { name: 'Back', exact: true }).click()
      await expect(count).toHaveText(/^1 \//)
      await tour.getByRole('button', { name: 'Next', exact: true }).click()
      await expect(count).toHaveText(/^2 \//)

      await tour.locator('[class*="shade"]').first().click({ position: { x: 4, y: 4 } })
      await expect(tour).toHaveCount(0)
      await expect.poll(async () => (await settingsOf(h)).ui.tourDone).toBe(true)
    } finally {
      await h.close()
    }
  })
})

/* ------------------------------------------------------- upgrade notes */

test.describe('an upgrade note points the operator onward', () => {
  let h: Harness
  test.describe.configure({ mode: 'serial' })
  test.beforeAll(async () => {
    h = await launch()
    await recordShell(h)
  })
  test.afterAll(async () => {
    await h?.close()
  })

  const setAccount = (a: Record<string, unknown>): Promise<void> =>
    h.page.evaluate((p) => {
      const s = window.__STORE__ as unknown as { setState: (x: unknown) => void; getState: () => { account: object } }
      s.setState({ account: { ...s.getState().account, ...(p as object) } })
    }, a)
  /** Puts AutoSermon Cloud in use as the AI provider, as a signed-in desk would have it. */
  const onCloud = async (): Promise<void> => {
    await invoke(h.page, 'settings:patch', { ai: { defaultProvider: 'cloud' } })
    // The window takes the change in and reads its providers again; the list set below must come after that read.
    await expect.poll(() => storeState<string>(h.page, 'settings.ai.defaultProvider')).toBe('cloud')
    await h.page.evaluate(async () => {
      const s = window.__STORE__ as unknown as { getState: () => { refreshProviders: () => Promise<void> }; setState: (x: unknown) => void }
      await s.getState().refreshProviders()
      s.setState({ aiProviders: [{ id: 'cloud', name: 'AutoSermon Cloud', configured: true, models: [] }] })
    })
  }
  const lastExternal = async (): Promise<string> => (await shellCalls(h)).external.at(-1) ?? ''

  test('a plan below the one a feature needs: "Upgrade to Standard" opens billing', async () => {
    await setAccount({ signedIn: true, active: true, plan: 'free', email: 'free@church.test' })
    await openPage(h, 'version')
    await openPage(h, 'display', 'Web display')
    const note = h.page.getByRole('note').filter({ hasText: 'Web output' })
    await expect(note).toBeVisible()
    await note.getByRole('button', { name: 'Upgrade to Standard' }).click()
    await expect.poll(lastExternal).toMatch(/\/workspace\/billing$/)
  })

  test('a lapsed subscription on Cloud: "See plans" opens billing', async () => {
    await setAccount({ signedIn: true, active: false, plan: 'standard', email: 'lapsed@church.test' })
    await onCloud()
    await goTo(h.page, 'service')
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ quickImportOpen: 'ai' }))
    const note = h.page.getByRole('note').filter({ hasText: 'inactive' })
    await expect(note).toBeVisible()
    await note.getByRole('button', { name: 'See plans' }).click()
    await expect.poll(lastExternal).toMatch(/\/workspace\/billing$/)
    await h.page.keyboard.press('Escape')
  })

  test('credits used up on Cloud: "View usage" opens billing', async () => {
    await setAccount({
      signedIn: true,
      active: true,
      plan: 'standard',
      email: 'spent@church.test',
      usage: { credits: 10_000_000, minutes: 0, since: new Date().toISOString(), devices: 1 }
    })
    await onCloud()
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ quickImportOpen: 'ai' }))
    const note = h.page.getByRole('note').filter({ hasText: 'credits are used up' })
    await expect(note).toBeVisible()
    await note.getByRole('button', { name: 'View usage' }).click()
    await expect.poll(lastExternal).toMatch(/\/workspace\/billing$/)
    await h.page.keyboard.press('Escape')
    await invoke(h.page, 'settings:patch', { ai: { defaultProvider: '' } })
  })
})

/* --------------------------------------------- ProPresenter import Browse */

test.describe('ProPresenter import', () => {
  test('Browse asks for a folder and reads the workspace chosen; Cancel keeps the one there', async () => {
    const h = await launch()
    try {
      const workspace = writeWorkspace(mkdtempSync(join(tmpdir(), 'autosermon-e2e-135-ws-')))
      await h.page.evaluate(() => window.localStorage.removeItem('autosermon.propresenter.workspace'))
      await openPage(h, 'version')
      await openPage(h, 'integrations', 'ProPresenter import')
      const card = h.page.locator('section').filter({ has: h.page.getByText('ProPresenter workspace', { exact: true }) }).last()

      await stubOpenDialog(h, [workspace])
      await card.getByRole('button', { name: 'Browse', exact: true }).click()
      expect((await dialogAsked(h))?.directory, 'Browse asked for a file, not a folder').toBe(true)
      await expect(card.getByTitle(workspace, { exact: true })).toBeVisible()
      await expect(h.page.getByText('4 presentations').first()).toBeVisible()
      expect(await h.page.evaluate(() => window.localStorage.getItem('autosermon.propresenter.workspace'))).toBe(workspace)

      await stubOpenDialog(h, [])
      await card.getByRole('button', { name: 'Browse', exact: true }).click()
      await expect(card.getByTitle(workspace, { exact: true })).toBeVisible()
    } finally {
      await h.close()
    }
  })
})

/* ------------------------------------------------ translations window */

test.describe('the translations window', () => {
  let h: Harness
  test.describe.configure({ mode: 'serial' })
  test.beforeAll(async () => {
    h = await launch()
    await recordShell(h)
    await stubFetch(h, [
      {
        match: '^https://catalog\\.example/bibles\\.json$',
        json: { translations: [{ id: 'TPB', name: 'Test Public Bible', language: 'en', url: 'https://bibles.example/TPB.json', copyright: 'Public domain.' }] }
      },
      { match: '^https://catalog\\.example/empty\\.json$', json: { translations: [] } },
      { match: '^https://bibles\\.example/TPB\\.json$', json: fakeBible('TPB') }
    ])
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ translationsModal: true }))
    await expect(h.page.getByRole('dialog', { name: 'Bible translations' })).toBeVisible()
  })
  test.afterAll(async () => {
    await restoreFetch(h).catch(() => undefined)
    await invoke(h.page, 'bible:uninstall', 'TPB').catch(() => undefined)
    await h?.close()
  })
  const win = () => h.page.getByRole('dialog', { name: 'Bible translations' })

  test('Third party: a catalogue added by its address lists its translations, and one installs', async () => {
    await win().getByRole('tab', { name: 'Third party' }).click()
    await win().getByLabel('Catalog source URL').fill('https://catalog.example/bibles.json')
    await win().getByRole('button', { name: 'Add source' }).click()
    const row = win().locator('div').filter({ hasText: 'Test Public Bible' }).filter({ has: h.page.getByRole('button') }).last()
    await expect(row).toBeVisible()
    await row.getByRole('button', { name: /Install/ }).click()
    await expect
      .poll(async () => (await invoke<BibleTranslation[]>(h.page, 'bible:translations')).find((t) => t.id === 'TPB')?.installed ?? false, { timeout: 30_000 })
      .toBe(true)
  })

  test('Third party: a catalogue that lists nothing says so', async () => {
    await win().getByLabel('Catalog source URL').fill('https://catalog.example/empty.json')
    await win().getByRole('button', { name: 'Add source' }).click()
    await expect(win()).toContainText('This catalog lists no translations')
    await expect(toast(h.page, 'That catalog listed no translations.')).toBeVisible()
  })

  test('"Find third-party catalogs" and "Find Bible sources" open their pages in the browser', async () => {
    await win().getByRole('button', { name: /Find third-party catalogs/ }).click()
    await expect.poll(async () => (await shellCalls(h)).external.at(-1) ?? '').toMatch(/^https:\/\//)
    const before = (await shellCalls(h)).external.length
    await win().getByRole('tab', { name: 'Import' }).click()
    await win().getByRole('button', { name: /Find Bible sources/ }).click()
    await expect.poll(async () => (await shellCalls(h)).external.length).toBe(before + 1)
    expect((await shellCalls(h)).external.at(-1)).toMatch(/^https:\/\//)
  })
})

test.describe('the translations window, signed out', () => {
  test('Buy asks to sign in first, and starts no checkout', async () => {
    const gw = await startCloudGateway('standard')
    const h = await launch({ env: { ...NO_AI_KEYS, AUTOSERMON_GATEWAY: gw.url } })
    try {
      await goTo(h.page, 'bible')
      await h.page.getByTitle('Change Bible translation').click()
      await h.page.getByRole('button', { name: 'Get more translations' }).click()
      const dialog = h.page.getByRole('dialog', { name: 'Bible translations' })
      await expect(dialog.getByText('Loading catalog…')).toHaveCount(0, { timeout: 20_000 })
      const buy = dialog.locator('[data-translation="TST"]').getByRole('button', { name: /^Buy/ })
      await expect(buy).toBeVisible()
      await buy.click()

      const signIn = h.page.getByRole('dialog', { name: 'Sign in to buy TST' })
      await expect(signIn).toBeVisible()
      expect(gw.bibles.checkouts, 'a signed-out device asked for a checkout').toEqual([])
      await h.page.keyboard.press('Escape')
      await expect(signIn).toHaveCount(0)
    } finally {
      await h.close()
      await gw.close()
    }
  })
})

/* ------------------------------------------- the Bible screen and header */

test.describe('the Bible screen and the header when something fails', () => {
  let h: Harness
  test.describe.configure({ mode: 'serial' })
  test.beforeAll(async () => {
    h = await launch()
  })
  test.afterAll(async () => {
    await h?.close()
  })

  test('the translation picker: a list that failed shows Retry, and Retry shows it loading before the list', async () => {
    await spyIpc(h, ['bible:translations'])
    await failIpc(h, 'bible:translations', 1)
    await goTo(h.page, 'service')
    await goTo(h.page, 'bible')
    await h.page.getByTitle('Change Bible translation').click()
    const popError = h.page.locator('[class*="popError"]')
    await expect(popError).toBeVisible()
    // The reason, as a person reads it: not the bridge's own wording around it.
    await expect(popError).toContainText('Simulated failure')
    await expect(popError).not.toContainText('invoking remote method')
    const retry = popError.getByRole('button', { name: 'Retry', exact: true })

    await stubIpc(h, 'bible:translations', { pass: true, delayMs: 1500 })
    await retry.click()
    await expect(h.page.getByText('Loading translations…')).toBeVisible()
    await expect(h.page.getByRole('group', { name: 'Installed translations' })).toBeVisible({ timeout: 10_000 })
    await unstub(h, 'bible:translations')
    await h.page.keyboard.press('Escape')
  })

  test('Shift+Enter in the Search box and the Bible reference box sends nothing live', async () => {
    await invoke(h.page, 'program:clear')
    await goTo(h.page, 'bible')
    const live = async (): Promise<unknown> => (await invoke<ProgramState>(h.page, 'program:state')).content

    // A verse is found and on screen; Shift+Enter in the box it was typed in is not "send it".
    await h.page.getByRole('tab', { name: 'Search', exact: true }).click()
    const search = h.page.getByLabel('Bible search')
    await search.fill('John 3:16')
    await search.press('Enter')
    await expect(h.page.getByText(/For God so loved the world/).first()).toBeVisible({ timeout: 15_000 })
    await search.focus()
    await search.press('Shift+Enter')
    await h.page.waitForTimeout(600)
    expect(await live(), 'Shift+Enter in the search box sent a verse live').toBeNull()

    await h.page.getByRole('tab', { name: 'Bible', exact: true }).click()
    const ref = h.page.getByLabel('Bible reference')
    await ref.fill('John 3')
    await ref.press('Enter')
    await expect(h.page.getByText(/For God so loved the world/).first()).toBeVisible({ timeout: 15_000 })
    await ref.focus()
    await ref.press('Shift+Enter')
    await h.page.waitForTimeout(600)
    expect(await live(), 'Shift+Enter in the reference box sent a verse live').toBeNull()
  })

  test('Sign out that fails says so, and the account stays signed in', async () => {
    await h.page.evaluate(() => {
      const s = window.__STORE__ as unknown as { setState: (x: unknown) => void; getState: () => { account: object } }
      s.setState({ account: { ...s.getState().account, signedIn: true, active: true, plan: 'standard', email: 'out@church.test' } })
    })
    await stubIpc(h, 'account:signOut', { replies: [{ error: 'The workspace did not answer.' }] })
    await h.page.locator('[data-tour="account"]').click()
    await h.page.getByRole('menuitem', { name: 'Sign out' }).click()
    await expect(toast(h.page, 'The workspace did not answer.')).toBeVisible()
    expect(await storeState<boolean>(h.page, 'account.signedIn')).toBe(true)
    await unstub(h, 'account:signOut')
    await h.page.keyboard.press('Escape')
  })

  test('a theme switch that fails says so, and the theme stays', async () => {
    const was = (await settingsOf(h)).ui.theme
    await spyIpc(h, ['settings:patch'])
    await failIpc(h, 'settings:patch', 1)
    await h.page.locator('[data-tour="account"]').click()
    await h.page.getByRole('menuitem', { name: /Switch to (light|dark) mode/ }).click()
    await expect(toast(h.page, /Simulated failure|Could not change the theme/)).toBeVisible()
    expect((await settingsOf(h)).ui.theme).toBe(was)
  })

  test('End blackout clears every blacked-out screen it can, and says how many it could not', async () => {
    const a = await invoke<Output>(h.page, 'program:addOutput', '135 A', null, { windowed: true, enabled: true })
    const b = await invoke<Output>(h.page, 'program:addOutput', '135 B', null, { windowed: true, enabled: true })
    await invoke(h.page, 'program:setLive', true)
    await invoke(h.page, 'program:updateOutput', a.id, { blackout: true })
    await invoke(h.page, 'program:updateOutput', b.id, { blackout: true })

    await spyIpc(h, ['program:updateOutput'])
    await failIpc(h, 'program:updateOutput', 1)
    await h.page.locator('[data-blackout-chip]').click()
    await expect(toast(h.page, 'Could not end the blackout on 1 screen.')).toBeVisible()
    const outs = (await invoke<ProgramState>(h.page, 'program:state')).outputs
    const still = outs.filter((o) => (o.id === a.id || o.id === b.id) && o.blackout)
    expect(still.length, 'the screen after the failing one was left blacked out').toBe(1)

    await invoke(h.page, 'program:setLive', false)
    await invoke(h.page, 'program:removeOutput', a.id)
    await invoke(h.page, 'program:removeOutput', b.id)
  })
})
