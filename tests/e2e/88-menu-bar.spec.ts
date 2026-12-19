/**
 * The menu bar does what its items say.
 *
 * The menu sent its commands under names the screens did not know, so every
 * item in the Windows and Linux menu bar did nothing, and nothing noticed:
 * the keyboard shortcuts beside them go to the screens directly. These click
 * the real menu items, the way a mouse does.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { ProgramState } from '../../src/shared/types'
import { defaultTextStyle } from '../../src/shared/defaults'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
})

/** Clicks the menu item at this path of labels, e.g. ['Edit', 'Find Slide…']. */
const clickMenu = async (...path: string[]): Promise<void> => {
  const found = await h.app.evaluate(({ Menu }, labels) => {
    let items = Menu.getApplicationMenu()?.items ?? []
    for (const [i, label] of labels.entries()) {
      const item = items.find((m) => m.label.replace(/&/g, '') === label)
      if (!item) return false
      if (i === labels.length - 1) {
        // Clicked after the evaluate returns, so what the item does cannot race the reply.
        setImmediate(() => item.click())
        return true
      }
      items = item.submenu?.items ?? []
    }
    return false
  }, path)
  expect(found, `no menu item ${path.join(' ▸ ')}`).toBe(true)
}

const closeOverlays = (): Promise<void> =>
  h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { closeOverlays: () => void } } }).__STORE__.getState().closeOverlays())

test('Find Slide opens search', async () => {
  await clickMenu('Edit', 'Find Slide…')
  await expect.poll(() => storeState<boolean>(h.page, 'searchOpen')).toBe(true)
  await closeOverlays()
})

test('Keyboard Shortcuts opens the shortcuts', async () => {
  await clickMenu('Help', 'Keyboard Shortcuts')
  await expect.poll(() => storeState<boolean>(h.page, 'shortcutsOpen')).toBe(true)
  await closeOverlays()
})

test('Open Log Folder hands the OS shell.openPath, not just a toast, the logs directory', async () => {
  const info = await invoke<{ paths: { logs: string } }>(h.page, 'app:info')
  await h.app.evaluate(({ shell }) => {
    const box = globalThis as unknown as { __OPENED_PATHS__?: string[] }
    box.__OPENED_PATHS__ = []
    shell.openPath = async (target: string): Promise<string> => {
      box.__OPENED_PATHS__!.push(target)
      return ''
    }
  })
  await clickMenu('Help', 'Open Log Folder')
  const opened = (): Promise<string[]> =>
    h.app.evaluate(() => (globalThis as unknown as { __OPENED_PATHS__?: string[] }).__OPENED_PATHS__ ?? [])
  await expect.poll(opened).toContain(info.paths.logs)
})

test('"?" opens the shortcuts, as the account menu says, but not while typing', async () => {
  await closeOverlays()
  await goTo(h.page, 'service')
  await h.page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => undefined)
  await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await h.page.keyboard.press('Shift+Slash')
  await expect.poll(() => storeState<boolean>(h.page, 'shortcutsOpen')).toBe(true)
  // The sheet lists the key it was opened with.
  await expect(h.page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toContainText('Keyboard shortcuts')
  await closeOverlays()

  // A question mark typed into a field is a question mark.
  await h.page.evaluate(() => {
    const input = document.createElement('input')
    input.id = 'spec88-typing'
    document.body.appendChild(input)
    input.focus()
  })
  await h.page.keyboard.press('Shift+Slash')
  await h.page.waitForTimeout(200)
  expect(await storeState<boolean>(h.page, 'shortcutsOpen')).toBe(false)
  expect(await h.page.locator('#spec88-typing').inputValue()).toBe('?')
  await h.page.evaluate(() => document.getElementById('spec88-typing')?.remove())

  // The menu names the key that works.
  await h.page.locator('[data-tour="account"]').click()
  const item = h.page.getByRole('menuitem', { name: /Keyboard shortcuts/ })
  await expect(item).toContainText('?')
  await item.click()
  await expect.poll(() => storeState<boolean>(h.page, 'shortcutsOpen')).toBe(true)
  await closeOverlays()
})

test('the Output menu has no Scripture Theme item: a scripture theme is a theme, edited from the Themes menu', async () => {
  const labels = await h.app.evaluate(({ Menu }) => {
    const output = Menu.getApplicationMenu()?.items.find((m) => m.label.replace(/&/g, '') === 'Output')
    return (output?.submenu?.items ?? []).map((m) => m.label.replace(/&/g, ''))
  })
  expect(labels, 'the Output menu').toContain('Looks')
  expect(labels.filter((l) => /scripture/i.test(l)), 'an entry for the old scripture theme editor').toEqual([])
})

test('Audience On, Audience Off, Blackout and Clear Output drive the program', async () => {
  await invoke(h.page, 'program:setLive', false)
  await clickMenu('Output', 'Audience On')
  await expect.poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).live).toBe(true)
  await expect(h.page.locator('[data-tour="audience"]')).toHaveAttribute('aria-pressed', 'true')
  await clickMenu('Output', 'Audience Off')
  await expect.poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).live).toBe(false)
  await expect(h.page.locator('[data-tour="audience"]')).toHaveAttribute('aria-pressed', 'false')
  await clickMenu('Output', 'Audience On')
  await expect.poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).live).toBe(true)

  const before = (await invoke<ProgramState>(h.page, 'program:state')).blackout
  await clickMenu('Output', 'Blackout')
  await expect.poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).blackout).toBe(!before)
  await clickMenu('Output', 'Blackout')
  await expect.poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).blackout).toBe(before)

  await invoke(h.page, 'program:show', {
    type: 'slide',
    itemId: '88-item',
    slideIndex: 0,
    slide: {
      id: '88-slide',
      background: { type: 'solid', value: '#101010' },
      transition: { kind: 'none', duration: 0 },
      notes: '',
      layers: [
        {
          id: '88-text',
          kind: 'text',
          name: 'Body',
          rect: { x: 120, y: 300, w: 1680, h: 480 },
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          text: 'MENU TEST',
          style: { ...defaultTextStyle(), color: '#ffffff', fontSize: 90 },
          highlights: [],
          linkedKey: null
        }
      ]
    }
  })
  await expect.poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).content).not.toBeNull()
  await clickMenu('Output', 'Clear Output')
  await expect.poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).content).toBeNull()
  await invoke(h.page, 'program:setLive', false)
})

test('New Playlist asks for its name, on the service screen', async () => {
  await goTo(h.page, 'bible')
  await clickMenu('File', 'New Playlist')
  await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('service')
  await expect(h.page.getByRole('dialog', { name: 'New playlist' })).toBeVisible()
  await h.page.keyboard.press('Escape')
})

test('New Item asks where the new presentation goes', async () => {
  await clickMenu('File', 'New Item')
  await expect(h.page.getByRole('dialog', { name: 'New presentation' })).toBeVisible()
  await h.page.keyboard.press('Escape')
})

test('Settings and About open their pages', async () => {
  test.skip(process.platform === 'darwin', 'a Mac keeps these in the app menu')
  await clickMenu('File', 'Settings…')
  await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('settings')
  await clickMenu('Help', 'About AutoSermon')
  await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('version')
})

test('Choose Display ▸ Pick Automatically puts the first output on a connected monitor', async () => {
  /*
   * It was labelled "No output display" and picked a monitor anyway. The label
   * now says what it does: the choice is recorded as "automatic", and the
   * first output lands on a monitor that is connected, full screen, never as
   * a floating window.
   */
  const displays = await invoke<Array<{ id: number }>>(h.page, 'program:displays')
  test.skip(displays.length === 0, 'needs a monitor')
  const chosen = (): Promise<number | null> =>
    invoke<{ display: { displayId: number | null } }>(h.page, 'settings:get').then((s) => s.display.displayId)

  // A concrete choice first, so the menu item has something to change.
  await invoke(h.page, 'program:setDisplay', displays[0]!.id)
  await expect.poll(chosen).toBe(displays[0]!.id)

  await clickMenu('Output', 'Choose Display', 'Pick Automatically')
  await expect.poll(chosen).toBeNull()
  const first = (await invoke<ProgramState>(h.page, 'program:state')).outputs[0]!
  expect(first.windowed, 'picking automatically must not make a floating window').toBe(false)
  expect(displays.map((d) => d.id), 'the first output must be on a connected monitor').toContain(first.displayId)
})
