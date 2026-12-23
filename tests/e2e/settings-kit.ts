/**
 * Shared helpers for the Settings page specs (123, 124).
 *
 * Settings controls are built from one row kit (SettingsScreen.tsx), so they
 * are found the way a person finds them: by the label on the row. These
 * helpers name that, plus the few things a spec has to reach into the main
 * process for — the open dialog, the shell, the clipboard.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, type Harness } from './helpers'
import type { Settings } from '../../src/shared/types'

/**
 * A profile signed in on Standard, as the main process reads it at start.
 *
 * `setAccount` changes only what the window shows; what main enforces itself
 * (ProPresenter output, the web display's route) needs the account in main.
 */
export function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-standard-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'media@church.org',
        plan: 'standard',
        active: true,
        usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
      },
      unreported: { credits: 0, minutes: 0 }
    }),
    'utf8'
  )
  return dir
}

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
export const button = (page: Page | Locator, name: string | RegExp): Locator => page.getByRole('button', { name, exact: typeof name === 'string' })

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

/**
 * Answers the app's file pickers with `paths` under test, as main reads them
 * (`AUTOSERMON_E2E_OPEN_PATHS`); an empty list is a cancel. It stays until
 * changed, so a spec clears it once its import is done.
 */
export async function answerOpenPicker(h: Harness, paths: string[]): Promise<void> {
  await h.app.evaluate((_, p) => {
    if (p) process.env.AUTOSERMON_E2E_OPEN_PATHS = p
    else delete process.env.AUTOSERMON_E2E_OPEN_PATHS
  }, paths.length ? JSON.stringify(paths) : '')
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

/**
 * What the system says about microphone and camera access, as main asks it.
 * The rows that ask for access are drawn only while it is not given, and a
 * test computer has usually given it.
 */
export const mediaAccess = (h: Harness, answer: 'granted' | 'denied'): Promise<void> =>
  h.app.evaluate(({ systemPreferences }, status) => {
    ;(systemPreferences as unknown as { getMediaAccessStatus: () => string }).getMediaAccessStatus = () => status
  }, answer)

/** Why a spec about being asked for access does not run on Linux (main services/system.ts). */
export const NO_ACCESS_ON_LINUX = 'Linux gives no program its own say over the microphone or camera, so nothing is asked for'

/** The dialog on screen (a confirm, a prompt). */
export const dialog = (page: Page): Locator => page.getByRole('dialog')

/* ------------------------------------------------------------ the network */

/** How the main process answers a request to a URL that matches `match` (a regular expression's source). */
export interface FetchRule {
  match: string
  /** Status of an empty answer; 503 when nothing else is given. */
  status?: number
  /** A JSON body. */
  json?: unknown
  /** A body of these bytes, given as base64. */
  base64?: string
  /** Wait this long before answering at all, so a button can be seen busy. */
  waitMs?: number
  /** A body of this many bytes, sent in 1 MiB pieces. */
  bytes?: number
  /** Wait between pieces, so a download can be seen while it runs. */
  delayMs?: number
}

/**
 * Takes the internet away from the main process, except for what `rules` serve.
 *
 * Every request to a host other than this computer is answered by a rule or with
 * a 503, so a spec that presses Install can never start a real download. It is
 * the global `fetch` that is replaced, which is what the model and engine
 * installers call. Undone by `restoreFetch`.
 */
export async function stubFetch(h: Harness, rules: FetchRule[] = []): Promise<void> {
  await h.app.evaluate((_, list) => {
    const box = globalThis as unknown as {
      fetch: (input: unknown, init?: unknown) => Promise<unknown>
      __REAL_FETCH__?: (input: unknown, init?: unknown) => Promise<unknown>
      __FETCHED__?: string[]
    }
    box.__REAL_FETCH__ = box.__REAL_FETCH__ ?? box.fetch
    box.__FETCHED__ = []
    box.fetch = async (input: unknown, init?: unknown) => {
      const url = typeof input === 'string' ? input : ((input as { url?: string }).url ?? String(input))
      if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url)) return box.__REAL_FETCH__!(input, init)
      box.__FETCHED__!.push(url)
      const rule = (list as FetchRule[]).find((r) => new RegExp(r.match).test(url))
      if (!rule) return new Response('', { status: 503 })
      if (rule.waitMs) await new Promise((resolve) => setTimeout(resolve, rule.waitMs))
      if (rule.base64 !== undefined) {
        return new Response(Buffer.from(rule.base64, 'base64'), { status: rule.status ?? 200 })
      }
      if (rule.json !== undefined) {
        return new Response(JSON.stringify(rule.json), { status: rule.status ?? 200, headers: { 'content-type': 'application/json' } })
      }
      if (rule.bytes) {
        const total = rule.bytes
        let sent = 0
        const body = new ReadableStream({
          async pull(controller) {
            if (sent >= total) {
              controller.close()
              return
            }
            if (rule.delayMs) await new Promise((resolve) => setTimeout(resolve, rule.delayMs))
            const size = Math.min(1024 * 1024, total - sent)
            controller.enqueue(new Uint8Array(size))
            sent += size
          }
        })
        return new Response(body, { status: rule.status ?? 200, headers: { 'content-length': String(total) } })
      }
      return new Response('', { status: rule.status ?? 503 })
    }
  }, rules)
}

/** The URLs the main process asked for since `stubFetch`. */
export const fetched = (h: Harness): Promise<string[]> =>
  h.app.evaluate(() => (globalThis as unknown as { __FETCHED__?: string[] }).__FETCHED__ ?? [])

/** Gives the main process its network back. */
export const restoreFetch = (h: Harness): Promise<void> =>
  h.app.evaluate(() => {
    const box = globalThis as unknown as { fetch: unknown; __REAL_FETCH__?: unknown }
    if (box.__REAL_FETCH__) box.fetch = box.__REAL_FETCH__
  })
