/**
 * Leaving the slide editor over edits that are not saved.
 *
 * Closing the window, Exit in the File menu and another overlay's Escape each
 * dropped the editor's drafts without a word — the editor's own Close asked
 * "Discard unsaved changes?" and the three ways around it did not. Each is
 * driven here the way an operator reaches it.
 *
 * Every test starts its own copy of the app, because answering the question
 * with "Discard and quit" ends it. Everything this spec writes carries the
 * prefix 114.
 */
import { expect, test, type Locator } from '@playwright/test'
import { NO_AI_KEYS, invoke, launch, storeState, type Harness } from './helpers'
import { startFakeModel } from './fake-model'
import { signedInProfile, startCloudGateway } from './cloud-gateway'
import { drive } from './assistant-drive'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem, Settings } from '../../src/shared/types'

const P = '114'
const ITEM = `${P}-item`

interface StoreApi {
  openEditor: (itemId?: string, slideIndex?: number) => void
  refreshLibrary: () => Promise<void>
  setActiveItem: (id: string) => void
  setScreen: (screen: string) => void
  setOverlay: (patch: Record<string, unknown>) => void
}
type Win = { __STORE__: { getState: () => StoreApi } }

const seedItem = (): ServiceItem => {
  const now = Date.now()
  return {
    id: ITEM,
    kind: 'presentation',
    name: `${P} Close guard`,
    color: '#8b9cf5',
    tags: [],
    slides: [{ ...textSlide(''), id: `${P}-s0` }],
    createdAt: now,
    updatedAt: now
  }
}

/** A fresh app with the item in the library, its editor open, and one edit made and not saved. */
async function startWithUnsavedEdit(): Promise<{ h: Harness; scope: Locator }> {
  const h = await launch()
  await invoke(h.page, 'library:saveItem', seedItem())
  await h.page.evaluate(async (id) => {
    const s = (window as unknown as Win).__STORE__.getState()
    await s.refreshLibrary()
    s.setActiveItem(id)
    s.setScreen('service')
    s.openEditor(id, 0)
  }, ITEM)
  const scope = h.page.locator('[data-screen-label="Slide editor"]')
  await expect(scope).toBeVisible()
  await scope.locator('[class*="toolGroup"] button[aria-label="Text box"]').click()
  await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()
  return { h, scope }
}

const question = (h: Harness): Locator => h.page.getByRole('dialog', { name: 'Discard unsaved changes?' })

/** Resolves with the exit code when the app goes, or 'running' if it is still there after `ms`. */
const exitWithin = (h: Harness, ms: number): Promise<number | null | 'running'> =>
  new Promise((done) => {
    const child = h.app.process()
    if (child.exitCode !== null) return done(child.exitCode)
    const timer = setTimeout(() => done('running'), ms)
    child.once('exit', (code) => {
      clearTimeout(timer)
      done(code)
    })
  })

test.describe('closing the window or leaving the app', () => {
  // A Mac's window closing leaves the app in its Dock, which is another question.
  test.skip(process.platform === 'darwin', 'a Mac app stays in the Dock when its window closes')

  test('the window’s Close asks before it takes the edits, and Cancel keeps them', async () => {
    const { h, scope } = await startWithUnsavedEdit()
    try {
      await h.page.evaluate(() => void (window as unknown as { autosermon: Record<string, () => Promise<void>> }).autosermon['window:close']()).catch(() => undefined) // the window can be gone before it answers

      await expect(question(h), 'the window closed over unsaved edits without asking').toBeVisible()
      expect(h.app.process().exitCode, 'the app went while the question was up').toBeNull()
      await expect(h.page.getByRole('button', { name: 'Discard and quit' })).toBeVisible()

      // Cancel: the editor is as it was, edits and all.
      await h.page.getByRole('button', { name: 'Cancel' }).click()
      await expect(question(h)).toHaveCount(0)
      await expect(scope).toBeVisible()
      await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()

      // Closing again asks again, and Discard and quit ends the app.
      await h.page.evaluate(() => void (window as unknown as { autosermon: Record<string, () => Promise<void>> }).autosermon['window:close']()).catch(() => undefined) // the window can be gone before it answers
      await expect(question(h)).toBeVisible()
      const gone = exitWithin(h, 20_000)
      await h.page.getByRole('button', { name: 'Discard and quit' }).click()
      expect(await gone, 'Discard and quit did not end the app').not.toBe('running')
    } finally {
      await h.close()
    }
  })

  test('Exit in the File menu asks the same, and a quit already under way is not held back', async () => {
    const { h, scope } = await startWithUnsavedEdit()
    try {
      await h.page.getByRole('menubar', { name: 'Application menu' }).getByRole('menuitem', { name: 'File', exact: true }).click()
      await h.page.getByRole('menu', { name: 'File', exact: true }).getByRole('menuitem', { name: /^Exit/ }).click()

      await expect(question(h), 'Exit quit over unsaved edits without asking').toBeVisible()
      expect(h.app.process().exitCode, 'the app went while the question was up').toBeNull()
      await h.page.getByRole('button', { name: 'Cancel' }).click()
      await expect(question(h)).toHaveCount(0)
      await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()

      // app.quit() is what the assistant's quit_app (which asks first), an update's
      // restart and this harness use; the edits do not keep the app from leaving.
      const started = Date.now()
      const gone = exitWithin(h, 20_000)
      await h.app.evaluate(({ app }) => app.quit()).catch(() => undefined)
      expect(await gone, 'a quit already under way was held by the unsaved edits').not.toBe('running')
      expect(Date.now() - started).toBeLessThan(20_000)
    } finally {
      await h.close()
    }
  })

  test('saved edits are not asked about, so closing goes straight through', async () => {
    const { h, scope } = await startWithUnsavedEdit()
    try {
      await scope.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(scope.getByText('Unsaved changes', { exact: true })).toHaveCount(0)
      // Main hears that the editor is clean before the window is closed.
      await expect.poll(async () => (await storeState<string[]>(h.page, 'unsavedWork')).length).toBe(0)

      const gone = exitWithin(h, 20_000)
      await h.page.evaluate(() => void (window as unknown as { autosermon: Record<string, () => Promise<void>> }).autosermon['window:close']()).catch(() => undefined) // the window can be gone before it answers
      expect(await gone, 'closing a window with nothing unsaved did not quit').not.toBe('running')
    } finally {
      await h.close()
    }
  })
})

test('another overlay’s Escape leaves an editor with unsaved edits open', async () => {
  const { h, scope } = await startWithUnsavedEdit()
  try {
    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setOverlay({ searchOpen: true }))
    await expect.poll(() => storeState<boolean>(h.page, 'searchOpen')).toBe(true)
    // Focus on nothing in particular, as after a click in the palette's empty space.
    await h.page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
    await h.page.keyboard.press('Escape')

    await expect.poll(() => storeState<boolean>(h.page, 'searchOpen'), 'Escape did not close the palette').toBe(false)
    await expect(scope, 'Escape for the palette closed the editor and its drafts').toBeVisible()
    await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()
  } finally {
    await h.close()
  }
})

test('the assistant closing the windows leaves an editor with unsaved edits open', async () => {
  const model = await startFakeModel({ models: ['fake-assistant'] })
  const gw = await startCloudGateway('pro')
  const h = await launch({
    userData: signedInProfile(gw),
    env: { ...NO_AI_KEYS, OPENAI_API_KEY: 'exercise-not-a-real-key', AUTOSERMON_GATEWAY: gw.url }
  })
  try {
    await invoke<Settings>(h.page, 'settings:patch', {
      ai: { defaultProvider: 'openai', defaultModel: 'fake-assistant', assistantEnabled: true, providers: { openai: { baseUrl: `${model.url}/v1` } } }
    })
    const d = await drive(h, model)
    await invoke(h.page, 'library:saveItem', seedItem())
    const open = (): Promise<void> =>
      h.page.evaluate(async (id) => {
        const s = (window as unknown as Win).__STORE__.getState()
        await s.refreshLibrary()
        s.setActiveItem(id)
        s.setScreen('service')
        s.openEditor(id, 0)
      }, ITEM)
    const scope = h.page.locator('[data-screen-label="Slide editor"]')
    // The editor covers the button that opens the drawer, so the drawer is opened first.
    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setOverlay({ assistantOpen: true }))
    await expect(d.drawer()).toBeVisible()

    // With nothing unsaved the editor does close, so the check below is not blind.
    await open()
    await expect(scope).toBeVisible()
    await d.exercise('close_windows')
    await expect(scope).toHaveCount(0)
    expect(await storeState<boolean>(h.page, 'editorOpen')).toBe(false)

    await d.newConversation()
    await open()
    await scope.locator('[class*="toolGroup"] button[aria-label="Text box"]').click()
    await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()
    const { result } = await d.exercise('close_windows')
    expect(JSON.stringify(result), 'the assistant did not say the editor stayed').toContain('unsaved')
    await expect(scope, 'the assistant closed an editor holding unsaved edits').toBeVisible()
    await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()
  } finally {
    await h.close()
    await model.close()
    await gw.close()
  }
})
