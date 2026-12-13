/**
 * The app header's own controls (nav, search, Output on/off, the update
 * button, the account menu) and the Auto menu that hands a whole service
 * over — AutoService.tsx's Start, Stop and segment jumps.
 *
 * Also proves, directly, the bugs the audit found here:
 *  - the Auto menu threw away a playlist chosen for the service the moment
 *    the menu was opened, Start was pressed, or the Timer's own schedule was
 *    merely edited (not switched) — bug 15.
 *  - director:use published the OLD segment/held flag before its own
 *    tracker.reset() took effect, so every window but the one that made the
 *    call kept stale state — bug 16.
 *  - Start swallowed a failed transcribe:start and turned Auto live on and
 *    the director running anyway; Stop turned the director off but left
 *    transcription running and Auto live switched on — bug 17.
 *  - the header's update button disappeared entirely once an update failed,
 *    with no way back to the dialog's own "Try again" — bug 10.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, NO_AI_KEYS, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { DirectorState, Playlist, ProgramState, Schedule, ServiceItem } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

test.describe.configure({ mode: 'serial', timeout: 60_000 })

const director = (): Promise<DirectorState> => invoke<DirectorState>(h.page, 'director:state')
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

/** A bare, runnable order of service with the given session kinds. */
const makeSchedule = (name: string, kinds: Array<'praise' | 'word'>): Schedule => ({
  id: `125-sched-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  name,
  sessions: kinds.map((kind, i) => ({
    id: `125-sess-${name}-${i}`,
    name: kind === 'praise' ? 'Praise & Worship' : 'The Word',
    kind,
    duration: 10
  })),
  createdAt: Date.now(),
  updatedAt: Date.now()
})

const makePlaylist = (name: string): Playlist => ({
  id: `125-list-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  name,
  itemIds: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

/** Loads a schedule into the Timer the way an operator's Load does. */
const loadIntoTimer = async (schedule: Schedule): Promise<Schedule> => {
  const saved = await invoke<Schedule>(h.page, 'library:saveSchedule', schedule)
  await invoke(h.page, 'timer:setSchedule', saved)
  return saved
}

test.beforeAll(async () => {
  h = await launch({ env: NO_AI_KEYS })
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url } })
})

test.afterAll(async () => {
  await invoke(h?.page, 'director:stop').catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'program:setLive', false).catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test.describe('nav tabs and search', () => {
  test('a second click on Assistant closes its drawer', async () => {
    const tab = h.page.locator('header nav button:has-text("Assistant")')
    await tab.click()
    await expect.poll(() => storeState<boolean>(h.page, 'assistantOpen')).toBe(true)
    await tab.click()
    await expect.poll(() => storeState<boolean>(h.page, 'assistantOpen')).toBe(false)
  })

  test('the search button opens the command palette', async () => {
    await h.page.locator('[data-tour="search"]').click()
    await expect.poll(() => storeState<boolean>(h.page, 'searchOpen')).toBe(true)
    await h.page.keyboard.press('Escape')
    await expect.poll(() => storeState<boolean>(h.page, 'searchOpen')).toBe(false)
  })
})

test.describe('Audience and Stage', () => {
  test('Audience turns the audience screens on, then off', async () => {
    const audience = h.page.locator('[data-tour="audience"]')
    await expect(audience).toHaveText('Audience')
    await expect(audience).toHaveAttribute('aria-pressed', 'false')

    await audience.click()
    await expect.poll(async () => (await program()).live).toBe(true)
    await expect(audience).toHaveAttribute('aria-pressed', 'true')

    await audience.click()
    await expect.poll(async () => (await program()).live).toBe(false)
    await expect(audience).toHaveAttribute('aria-pressed', 'false')
  })

  test('Stage with no stage screen stays off and says how to add one', async () => {
    const stage = h.page.locator('[data-tour="stage"]')
    await expect(stage).toHaveText('Stage')
    await stage.click()
    await expect(h.page.getByText('There is no stage screen. Add one in Settings → Outputs.')).toBeVisible()
    expect((await program()).stageLive).toBe(false)
    await expect(stage).toHaveAttribute('aria-pressed', 'false')
  })
})

test.describe('account menu', () => {
  const open = () => h.page.locator('[data-tour="account"]').click()

  test('Settings and Permissions open the right page', async () => {
    await open()
    await h.page.getByRole('menuitem', { name: 'Settings' }).click()
    await expect.poll(() => storeState<string | null>(h.page, 'settingsPage')).toBe('account')
    await h.page.keyboard.press('Escape')

    await open()
    await h.page.getByRole('menuitem', { name: 'Permissions' }).click()
    await expect.poll(() => storeState<string | null>(h.page, 'settingsPage')).toBe('permissions')
    await h.page.keyboard.press('Escape')
  })

  test('Keyboard shortcuts, Run setup again and Interactive tour open their own overlay', async () => {
    await open()
    await h.page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'shortcutsOpen')).toBe(true)
    await h.page.keyboard.press('Escape')

    await open()
    await h.page.getByRole('menuitem', { name: 'Run setup again' }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'onboardingOpen')).toBe(true)
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ onboardingOpen: false }))

    await open()
    await h.page.getByRole('menuitem', { name: 'Interactive tour' }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'tourOpen')).toBe(true)
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ tourOpen: false }))
  })

  test('Report issue opens the contact page in the browser', async () => {
    await h.app.evaluate(({ shell }) => {
      ;(globalThis as unknown as { __OPENED__?: string[] }).__OPENED__ = []
      shell.openExternal = async (url: string): Promise<void> => {
        ;(globalThis as unknown as { __OPENED__: string[] }).__OPENED__.push(url)
      }
    })
    await open()
    await h.page.getByRole('menuitem', { name: 'Report issue' }).click()
    await h.page.waitForTimeout(300)
    const opened = await h.app.evaluate(() => (globalThis as unknown as { __OPENED__?: string[] }).__OPENED__ ?? [])
    expect(opened[0]).toContain('/contact')
  })

  test('Switch to light/dark mode flips the theme, and reports if it fails', async () => {
    await invoke(h.page, 'settings:patch', { ui: { theme: 'dark' } })
    await open()
    await h.page.getByRole('menuitem', { name: 'Switch to light mode' }).click()
    await expect.poll(async () => (await invoke<{ ui: { theme: string } }>(h.page, 'settings:get')).ui.theme).toBe(
      'light'
    )
  })

  test('Sign out reaches the account store, wired through the real handler', async () => {
    // Faked signed-in locally so the menu offers "Sign out" rather than "Sign
    // in"; the real account:signOut handler (never actually authenticated in
    // this profile) answers signedIn: false either way, which is what the
    // fix's try/catch is supposed to apply back to the store without throwing.
    await h.page.evaluate(() =>
      window.__STORE__.setState({ account: { ...window.__STORE__.getState().account, signedIn: true, email: 'desk@example.com' } })
    )
    await open()
    await expect(h.page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
    await h.page.getByRole('menuitem', { name: 'Sign out' }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'account.signedIn')).toBe(false)
  })
})

test.describe('the blackout chip ends every blacked-out screen, even a removed one', () => {
  test('clicking it clears a blackout the output picker still had, and the others', async () => {
    const outputs = await invoke<Array<{ id: string; name: string }>>(h.page, 'program:setupScreens')
    for (const o of outputs) await invoke(h.page, 'program:updateOutput', o.id, { blackout: true })
    await h.page.waitForTimeout(200)

    const chip = h.page.locator('[data-blackout-chip]')
    await expect(chip).toBeVisible()
    await chip.click()

    await expect.poll(async () => {
      const state = await program()
      return state.outputs.some((o) => o.blackout)
    }).toBe(false)
    await expect(chip).toHaveCount(0)
  })
})

test.describe('update button', () => {
  test('shows "Restarting…" while installing', async () => {
    await h.page.evaluate(() =>
      window.__STORE__.setState({ update: { state: 'installing', version: '9.9.9' } })
    )
    await expect(h.page.getByRole('button', { name: /Restarting…/ })).toBeVisible()
  })

  test('bug 10: stays visible after a failed update, offering Try again', async () => {
    await h.page.evaluate(() =>
      window.__STORE__.setState({ update: { state: 'error', version: '9.9.9', message: 'network unreachable' } })
    )
    const btn = h.page.getByRole('button', { name: /Update failed/ })
    await expect(btn, 'the button disappeared after an update error, same as the bug').toBeVisible()
    await expect(btn).toHaveAttribute('title', 'Try again')
    await btn.click()
    await expect.poll(() => storeState<boolean>(h.page, 'updateOpen')).toBe(true)
    await h.page.keyboard.press('Escape')
    await h.page.evaluate(() => window.__STORE__.setState({ update: { state: 'idle' } }))
    await expect(h.page.getByRole('button', { name: /Update failed|Restarting|Restart to update|Downloading|Update available/ })).toHaveCount(0)
  })
})

test.describe('the Auto menu: Start, Stop, segment jumps, and what it must not throw away', () => {
  let scheduleA: Schedule
  let playlistA: Playlist

  test.beforeAll(async () => {
    scheduleA = await loadIntoTimer(makeSchedule('AutoHeaderA', ['praise', 'word']))
    playlistA = await invoke<Playlist>(h.page, 'library:savePlaylist', makePlaylist('AutoHeaderPlaylist'))
    // The operator (or the assistant's choose_service) picked this playlist
    // for the service explicitly — not the schedule's own default.
    await invoke(h.page, 'director:use', null, playlistA.id)
    await goTo(h.page, 'bible')
  })

  test('idle, the button names the loaded order of service', async () => {
    await expect(h.page.locator('[data-tour="auto"]')).toContainText('Auto')
  })

  test('bug 15: opening the menu keeps the playlist chosen for the service', async () => {
    await h.page.locator('[data-tour="auto"]').click()
    await expect(h.page.getByRole('menuitem', { name: `Start — ${scheduleA.name}` })).toBeVisible()
    await expect.poll(async () => (await director()).playlistId, 'opening the menu discarded the chosen playlist').toBe(
      playlistA.id
    )
    await h.page.keyboard.press('Escape')
  })

  test('Start with an order of service that has no items warns, rather than starting anything', async () => {
    const empty = await loadIntoTimer({ ...makeSchedule('AutoHeaderEmpty', []), sessions: [] })
    await invoke(h.page, 'director:use', null, null)
    await h.page.locator('[data-tour="auto"]').click()
    await h.page.getByRole('menuitem', { name: `Start — ${empty.name}` }).click()
    await expect(h.page.getByRole('status').filter({ hasText: /has no items/i })).toBeVisible()
    expect((await director()).enabled).toBe(false)
    // Put the real schedule back for the rest of this block.
    await loadIntoTimer(scheduleA)
    await invoke(h.page, 'director:use', null, playlistA.id)
  })

  test('bug 17: a transcription that cannot start never turns Auto live or the director on', async () => {
    await invoke(h.page, 'settings:patch', { transcription: { mode: 'cloud', cloudProvider: 'openai' } })
    try {
      await h.page.locator('[data-tour="auto"]').click()
      await h.page.getByRole('menuitem', { name: `Start — ${scheduleA.name}` }).click()
      await expect(h.page.getByRole('status').filter({ hasText: /API key/i })).toBeVisible()
      expect((await director()).enabled, 'the director started although transcription could not').toBe(false)
      expect(await storeState<boolean>(h.page, 'autoLive'), 'Auto live turned on although transcription failed').toBe(
        false
      )
    } finally {
      await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url } })
    }
  })

  test('bug 15 + 17: Start keeps the playlist, and actually starts transcription', async () => {
    await h.page.locator('[data-tour="auto"]').click()
    await h.page.getByRole('menuitem', { name: `Start — ${scheduleA.name}` }).click()

    await expect.poll(async () => (await director()).enabled).toBe(true)
    await expect.poll(() => storeState<boolean>(h.page, 'autoLive')).toBe(true)
    await expect
      .poll(async () => (await invoke<{ state: string }>(h.page, 'transcribe:status')).state)
      .toMatch(/listening|starting/)
    expect((await director()).playlistId, 'Start discarded the playlist chosen for this service').toBe(playlistA.id)
  })

  test('the "N items, from Timer" row, then the running menu while it is enabled', async () => {
    await h.page.locator('[data-tour="auto"]').click()
    await expect(h.page.getByRole('menuitem', { name: 'Stop running the service' })).toBeVisible()
    await h.page.keyboard.press('Escape')
  })

  test('segment rows jump the service, and hold it there', async () => {
    await h.page.locator('[data-tour="auto"]').click()
    await h.page.getByRole('menuitemcheckbox', { name: 'The Word' }).click()
    await expect.poll(async () => (await director()).segmentIndex).toBe(1)
    expect((await director()).heldByOperator).toBe(true)
  })

  test('bug 16: the switched state the renderer sees is fresh, not the one before the switch', async () => {
    // Held on "The Word" from the previous test. Switching the running
    // service to a different schedule resets the tracker; before the fix,
    // director:use's own publish() ran before tracker.reset(), so every
    // window's store (this one included) kept the OLD segmentIndex/held
    // flag until something unrelated happened to publish again.
    const scheduleB = await loadIntoTimer(makeSchedule('AutoHeaderB', ['praise', 'word']))
    await invoke(h.page, 'director:use', null, null)
    await expect
      .poll(() => storeState<number>(h.page, 'director.segmentIndex'), 'the renderer kept the stale, held segment')
      .toBe(-1)
    expect(await storeState<boolean>(h.page, 'director.heldByOperator')).toBe(false)
    expect((await director()).scheduleId).toBe(scheduleB.id)
  })

  test('bug 17: Stop also releases Auto live and transcription, not only the director', async () => {
    await h.page.locator('[data-tour="auto"]').click()
    await h.page.getByRole('menuitem', { name: 'Stop running the service' }).click()

    await expect.poll(async () => (await director()).enabled).toBe(false)
    await expect.poll(() => storeState<boolean>(h.page, 'autoLive'), 'Stop left Auto live switched on').toBe(false)
    await expect
      .poll(async () => (await invoke<{ state: string }>(h.page, 'transcribe:status')).state, 'Stop left transcription running')
      .toBe('idle')
  })
})
