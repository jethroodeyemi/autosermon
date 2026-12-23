/**
 * Leaving the slide editor by a way that is not its own Close.
 *
 * Closing the window, Exit in the File menu and another overlay's Escape each
 * dropped the editor's edits without a word once. Each saves them now, and
 * nothing asks: "Discard unsaved changes?" is for edits the library could not
 * take. Each is driven here the way an operator reaches it.
 *
 * Every test starts its own copy of the app, because leaving ends it.
 * Everything this spec writes carries the prefix 114.
 */
import { expect, test, type Locator } from '@playwright/test'
import { NO_AI_KEYS, invoke, launch, storeState, type Harness } from './helpers'
import { startFakeModel } from './fake-model'
import { signedInProfile, startCloudGateway } from './cloud-gateway'
import { drive } from './assistant-drive'
import { allSaved, refuseSaves, unsaved } from './saving'
import { textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { EditorDraftRecord, ServiceItem, Settings } from '../../src/shared/types'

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

/** How many layers the item's one slide has in the library: one as seeded. */
const savedLayers = async (h: Harness): Promise<number> =>
  (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => i.id === ITEM)?.slides[0].layers.length ?? -1

const editorOf = (h: Harness): Locator => h.page.locator('[data-screen-label="Slide editor"]')
const addTextBox = (scope: Locator): Promise<void> => scope.locator('[class*="toolGroup"] button[aria-label="Text box"]').click()

/** A fresh app with the item in the library and its editor open. With `refused`, the library takes no save. */
async function start(refused = false): Promise<{ h: Harness; scope: Locator }> {
  const h = await launch()
  await invoke(h.page, 'library:saveItem', seedItem())
  await h.page.evaluate(async (id) => {
    const s = (window as unknown as Win).__STORE__.getState()
    await s.refreshLibrary()
    s.setActiveItem(id)
    s.setScreen('service')
    s.openEditor(id, 0)
  }, ITEM)
  const scope = editorOf(h)
  await expect(scope).toBeVisible()
  await refuseSaves(h, refused)
  return { h, scope }
}

const question = (h: Harness): Locator => h.page.getByRole('dialog', { name: 'Discard unsaved changes?' })

const closeWindow = (h: Harness): Promise<void> =>
  h.page
    .evaluate(() => void (window as unknown as { autosermon: Record<string, () => Promise<void>> }).autosermon['window:close']())
    .catch(() => undefined) // the window can be gone before it answers

const exitFromTheMenu = async (h: Harness): Promise<void> => {
  await h.page.getByRole('menubar', { name: 'Application menu' }).getByRole('menuitem', { name: 'File', exact: true }).click()
  await h.page.getByRole('menu', { name: 'File', exact: true }).getByRole('menuitem', { name: /^Exit/ }).click()
}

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

/** The app again, on the profile the last one left. */
async function startAgain(old: Harness): Promise<Harness> {
  // Its renderer and GPU processes take a moment to follow it.
  await new Promise((resolve) => setTimeout(resolve, 1000))
  return launch({ userData: old.userData })
}

/** The next start holds nothing back: no question, and nothing kept to offer. */
async function nothingToRecover(h: Harness): Promise<void> {
  await h.page.waitForTimeout(1500) // an absence has to be waited for
  await expect(h.page.getByRole('dialog', { name: 'Recovered changes' })).toHaveCount(0)
  expect(await invoke<EditorDraftRecord[]>(h.page, 'editor:drafts')).toEqual([])
}

test.describe('closing the window or leaving the app', () => {
  // A Mac's window closing leaves the app in its Dock, which is another question.
  test.skip(process.platform === 'darwin', 'a Mac app stays in the Dock when its window closes')

  for (const [way, leave] of [
    ['the window’s Close', closeWindow],
    ['Exit in the File menu', exitFromTheMenu]
  ] as const) {
    test(`${way} saves an edit just made and goes, without a question`, async () => {
      test.setTimeout(120_000)
      const first = await start()
      let h = first.h
      try {
        const gone = exitWithin(h, 20_000)
        await addTextBox(first.scope)
        await leave(h)
        expect(await gone, `${way} did not quit over an edit it could save`).not.toBe('running')

        h = await startAgain(h)
        expect(await savedLayers(h), 'the edit went with the window').toBe(2)
        await nothingToRecover(h)
      } finally {
        await h.close()
      }
    })
  }

  test('edits the library cannot take are asked about: Cancel keeps them, Discard and quit lets them go', async () => {
    test.setTimeout(120_000)
    const first = await start(true)
    const { scope } = first
    let h = first.h
    try {
      await addTextBox(scope)
      await closeWindow(h)
      await expect(question(h), 'the window closed over edits it could not save').toBeVisible()
      await expect(h.page.getByRole('status').filter({ hasText: 'Could not save. The disk is full.' }).first()).toBeVisible()
      expect(h.app.process().exitCode, 'the app went while the question was up').toBeNull()
      await expect(h.page.getByRole('button', { name: 'Discard and quit' })).toBeVisible()

      // Cancel: the editor is as it was, edits and all.
      await h.page.getByRole('button', { name: 'Cancel' }).click()
      await expect(question(h)).toHaveCount(0)
      await expect(scope.locator('[data-editor-layer]')).toHaveCount(2)
      await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()

      // Exit asks the same, and Discard and quit ends the app.
      await exitFromTheMenu(h)
      await expect(question(h), 'Exit quit over edits it could not save').toBeVisible()
      expect(h.app.process().exitCode).toBeNull()
      const gone = exitWithin(h, 20_000)
      await h.page.getByRole('button', { name: 'Discard and quit' }).click()
      expect(await gone, 'Discard and quit did not end the app').not.toBe('running')

      h = await startAgain(h)
      expect(await savedLayers(h), 'what was discarded was saved').toBe(1)
      await nothingToRecover(h)
    } finally {
      await h.close()
    }
  })

  test('with the library taking saves again, the same Close saves and goes', async () => {
    test.setTimeout(120_000)
    const first = await start(true)
    let h = first.h
    try {
      await addTextBox(first.scope)
      await closeWindow(h)
      await expect(question(h)).toBeVisible()
      await h.page.getByRole('button', { name: 'Cancel' }).click()
      await refuseSaves(h, false)

      const gone = exitWithin(h, 20_000)
      await closeWindow(h)
      expect(await gone, 'the window stayed though its edits could be saved').not.toBe('running')
      h = await startAgain(h)
      expect(await savedLayers(h)).toBe(2)
      await nothingToRecover(h)
    } finally {
      await h.close()
    }
  })

  test('a quit already under way is not held back by edits that cannot be saved', async () => {
    const { h, scope } = await start(true)
    try {
      await addTextBox(scope)
      await expect(unsaved(scope)).toBeVisible()
      // app.quit() is what the assistant's quit_app (which asks first), an update's
      // restart and this harness use; the edits do not keep the app from leaving.
      const gone = exitWithin(h, 20_000)
      await h.app.evaluate(({ app }) => app.quit()).catch(() => undefined)
      expect(await gone, 'a quit already under way was held by the unsaved edits').not.toBe('running')
    } finally {
      await h.close()
    }
  })
})

test('another overlay’s Escape closes that overlay, and the editor stays, its edits saved or not', async () => {
  const { h, scope } = await start()
  const palette = async (): Promise<void> => {
    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setOverlay({ searchOpen: true }))
    await expect.poll(() => storeState<boolean>(h.page, 'searchOpen')).toBe(true)
    // Focus on nothing in particular, as after a click in the palette's empty space.
    await h.page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
    await h.page.keyboard.press('Escape')
    await expect.poll(() => storeState<boolean>(h.page, 'searchOpen'), 'Escape did not close the palette').toBe(false)
  }
  try {
    // Nothing edited, then an edit saved by itself, then one the library cannot take.
    await palette()
    await expect(scope, 'Escape for the palette closed the editor').toBeVisible()

    await addTextBox(scope)
    await expect(allSaved(scope)).toBeVisible()
    await palette()
    await expect(scope, 'Escape for the palette closed an editor whose edits were saved').toBeVisible()

    await refuseSaves(h, true)
    await addTextBox(scope)
    await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()
    await palette()
    await expect(scope, 'Escape for the palette closed the editor and its edits').toBeVisible()
    await expect(scope.locator('[data-editor-layer]')).toHaveCount(3)
    await expect(question(h)).toHaveCount(0)
  } finally {
    await h.close()
  }
})

test('the assistant closing the windows saves the editor first, and leaves open one that cannot save', async () => {
  const model = await startFakeModel({ models: ['fake-assistant'] })
  const gw = await startCloudGateway('pro')
  const h = await launch({
    userData: signedInProfile(gw),
    env: { ...NO_AI_KEYS, OPENAI_API_KEY: 'exercise-not-a-real-key', AUTOSERMON_GATEWAY: gw.url }
  })
  try {
    await invoke<Settings>(h.page, 'settings:patch', {
      ai: { defaultProvider: 'openai', assistantEnabled: true, providers: { openai: { baseUrl: `${model.url}/v1`, defaultModel: 'fake-assistant' } } }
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
    const scope = editorOf(h)
    // The editor covers the button that opens the drawer, so the drawer is opened first.
    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setOverlay({ assistantOpen: true }))
    await expect(d.drawer()).toBeVisible()

    await open()
    await expect(scope).toBeVisible()
    await addTextBox(scope)
    await d.exercise('close_windows')
    await expect(scope).toHaveCount(0)
    expect(await storeState<boolean>(h.page, 'editorOpen')).toBe(false)
    expect(await savedLayers(h), 'the edit went with the editor').toBe(2)

    await d.newConversation()
    await refuseSaves(h, true)
    await open()
    await addTextBox(scope)
    const { result } = await d.exercise('close_windows')
    expect(JSON.stringify(result), 'the assistant did not say the editor stayed').toContain('could not be saved')
    await expect(scope, 'the assistant closed an editor it could not save').toBeVisible()
    await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()
    await expect(scope.locator('[data-editor-layer]')).toHaveCount(3)
  } finally {
    await h.close()
    await model.close()
    await gw.close()
  }
})
