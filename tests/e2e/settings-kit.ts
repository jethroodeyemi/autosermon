/**
 * Shared helpers for the Settings page specs (123, 124).
 *
 * Settings controls are built from one row kit (SettingsScreen.tsx), so they
 * are found the way a person finds them: by the label on the row. These
 * helpers name that, plus the few things a spec has to reach into the main
 * process for — the open dialog, the shell, the clipboard.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { invoke, type Harness } from './helpers'
import type { Settings } from '../../src/shared/types'

/** Opens a Settings page (and a tab) the way the store does when a button asks for it. */
export async function openPage(h: Harness, id: string, tab?: string): Promise<void> {
  await h.page.evaluate(
    ([p, t]) => {
      const store = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, t?: string) => void } } }).__STORE__
      store.getState().setSettingsPage(p as string, (t as string | undefined) ?? undefined)
    },
    [id, tab] as const
  )
  await expect(h.page.locator('section h1').first()).toBeVisible()
}

/** Opens a page by clicking its entry in the Settings navigation. */
export async function clickNav(h: Harness, label: string): Promise<void> {
  await h.page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: label, exact: true }).click()
}

/** The settings as main holds them, which is what the next launch reads. */
export const settings = (h: Harness): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')

/** One settings value by dotted path, read from main. */
export async function setting<T = unknown>(h: Harness, path: string): Promise<T> {
  const all = await settings(h)
  return path.split('.').reduce<unknown>((acc, key) => (acc as Record<string, unknown> | undefined)?.[key], all) as T
}

/** A switch row, by its label. The row is the button; its title says which way it is. */
export const switchRow = (page: Page, label: string): Locator => page.locator(`button[title^="${label} — currently"]`)

/** Clicks a switch and waits for the row to say it is now the other way. */
export async function flip(page: Page, label: string): Promise<void> {
  const row = switchRow(page, label)
  const was = ((await row.getAttribute('title')) ?? '').endsWith('on')
  await row.click()
  await expect(row).toHaveAttribute('title', `${label} — currently ${was ? 'off' : 'on'}`)
}

/** A select row, by its label. */
export const selectRow = (page: Page, label: string): Locator => page.locator(`select[title="${label}"]`)

/** A text row's field, by its label. */
export const textRow = (page: Page, label: string): Locator => page.locator(`input[title="${label}"]`)

/** A number row's field, by its label and the range it shows. */
export const numberRow = (page: Page, label: string, min: number, max: number): Locator =>
  page.locator(`input[title="${label} (${min}–${max})"]`)

/** Types into a text or number row and commits it with Enter, as a person does. */
export async function enter(field: Locator, value: string): Promise<void> {
  await field.fill(value)
  await field.press('Enter')
}

/** A button on the page, by its text. */
export const button = (page: Page, name: string | RegExp): Locator => page.getByRole('button', { name, exact: typeof name === 'string' })

/** A card on a settings page, by its title. */
export const card = (page: Page, title: string): Locator =>
  page.locator('section:not(:has(section))').filter({ has: page.getByText(title, { exact: true }) })

/** The row inside a card (or a page) that carries `label`, to reach the buttons and values beside it. */
export const rowOf = (scope: Locator | Page, label: string): Locator =>
  scope.locator(`xpath=.//span[normalize-space(text())="${label}"]/ancestor::div[1]`)

/** A toast that is on screen. */
export const toast = (page: Page, text: string | RegExp): Locator => page.locator('[role="status"]').filter({ hasText: text })

/* ------------------------------------------------------------ main process */

/** What the OS open dialog would be asked, and what it should answer; none means Cancel. */
export async function stubOpenDialog(h: Harness, paths: string[]): Promise<void> {
  await h.app.evaluate((_, p) => {
    process.env.AUTOSERMON_E2E_OPEN_PATHS = JSON.stringify(p)
    delete process.env.AUTOSERMON_E2E_OPEN_ASKED
  }, paths)
}

export interface DialogAsk {
  properties: string[]
  title: string
  directory?: boolean
}

/** The request the last dialog was shown with, or null when none was. */
export async function dialogAsked(h: Harness): Promise<DialogAsk | null> {
  const raw = await h.app.evaluate(() => process.env.AUTOSERMON_E2E_OPEN_ASKED ?? '')
  return raw ? (JSON.parse(raw) as DialogAsk) : null
}

/**
 * Replaces the shell's external-link and open-path calls with recorders.
 *
 * Done in the main process: `window.autosermon` is frozen by contextBridge, so
 * a stub in the page does nothing, and `shell` is the real decision point.
 */
export async function recordShell(h: Harness): Promise<void> {
  await h.app.evaluate(({ shell }) => {
    const box = globalThis as unknown as { __SHELL__?: { external: string[]; paths: string[] } }
    box.__SHELL__ = { external: [], paths: [] }
    shell.openExternal = async (url: string): Promise<void> => {
      box.__SHELL__!.external.push(url)
    }
    shell.openPath = async (path: string): Promise<string> => {
      box.__SHELL__!.paths.push(path)
      return ''
    }
  })
}

/** What the shell was asked to open since `recordShell`. */
export const shellCalls = (h: Harness): Promise<{ external: string[]; paths: string[] }> =>
  h.app.evaluate(() => (globalThis as unknown as { __SHELL__?: { external: string[]; paths: string[] } }).__SHELL__ ?? { external: [], paths: [] })

/** The system clipboard, read in main. */
export const clipboardText = (h: Harness): Promise<string> => h.app.evaluate(({ clipboard }) => clipboard.readText())

/** Empties the clipboard so a copy that does nothing cannot pass on what was there before. */
export const clearClipboard = (h: Harness): Promise<void> => h.app.evaluate(({ clipboard }) => clipboard.clear())

/** Pushes an account snapshot into the renderer store, as main would; the plan gates read it. */
export async function setAccount(h: Harness, account: Record<string, unknown>): Promise<void> {
  await h.page.evaluate((a) => {
    const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void; getState: () => { account: object } } }).__STORE__
    store.setState({ account: { ...store.getState().account, ...(a as object) } })
  }, account)
}

/* ---------------------------------------------------------------- IPC spy */

interface IpcBox {
  __IPC__?: Record<string, unknown[][]>
  __IPC_FAIL__?: Record<string, number>
}

/**
 * Records every call the renderer makes to the named IPC keys, in main.
 *
 * The page cannot be spied on (contextBridge freezes `window.autosermon`), so
 * the one handler main routes every key through is wrapped. That is the place
 * a control's click ends up, which is what a spec of a button that only "asks
 * main to do X" wants to see. Calling it again for more keys adds them.
 */
export async function spyIpc(h: Harness, keys: string[]): Promise<void> {
  await h.app.evaluate(({ ipcMain }, names) => {
    const box = globalThis as unknown as IpcBox & { __IPC_SPIED__?: boolean }
    box.__IPC__ = box.__IPC__ ?? {}
    box.__IPC_FAIL__ = box.__IPC_FAIL__ ?? {}
    for (const name of names) box.__IPC__[name] = []
    if (box.__IPC_SPIED__) return
    box.__IPC_SPIED__ = true
    const channel = 'autosermon:invoke'
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
    const original = handlers.get(channel)
    if (!original) throw new Error('the IPC router is not installed')
    handlers.set(channel, (event: unknown, key: string, ...args: unknown[]) => {
      if (box.__IPC__![key]) box.__IPC__![key].push(args)
      if ((box.__IPC_FAIL__![key] ?? 0) > 0) {
        box.__IPC_FAIL__![key] -= 1
        return Promise.reject(new Error('Simulated failure'))
      }
      return original(event, key, ...args)
    })
  }, keys)
}

/** The arguments of each call to a channel since `spyIpc` (or the last reset). */
export const ipcCalls = (h: Harness, channel: string): Promise<unknown[][]> =>
  h.app.evaluate((_, name) => (globalThis as unknown as IpcBox).__IPC__?.[name] ?? [], channel)

/** Makes the next `times` calls to a spied channel fail, as a real fault would. */
export const failIpc = (h: Harness, channel: string, times = 1): Promise<void> =>
  h.app.evaluate((_, [name, n]) => {
    const box = globalThis as unknown as IpcBox
    box.__IPC_FAIL__ = { ...(box.__IPC_FAIL__ ?? {}), [name as string]: n as number }
  }, [channel, times] as const)

/** Moves the main process's clock forward, to age things that expire in days; returns the undo. */
export async function advanceClock(h: Harness, ms: number): Promise<() => Promise<void>> {
  await h.app.evaluate((_, by) => {
    const box = globalThis as unknown as { __REAL_NOW__?: () => number }
    if (!box.__REAL_NOW__) box.__REAL_NOW__ = Date.now
    const real = box.__REAL_NOW__
    Date.now = () => real() + (by as number)
  }, ms)
  return () =>
    h.app.evaluate(() => {
      const box = globalThis as unknown as { __REAL_NOW__?: () => number }
      if (box.__REAL_NOW__) Date.now = box.__REAL_NOW__
    })
}

/** Makes the computer look online or offline to the app. */
export const setOnline = (h: Harness, online: boolean): Promise<void> =>
  h.app.evaluate(({ net }, on) => {
    ;(net as unknown as { isOnline: () => boolean }).isOnline = () => on
  }, online)

/** The dialog on screen (a confirm, a prompt). */
export const dialog = (page: Page): Locator => page.getByRole('dialog')
