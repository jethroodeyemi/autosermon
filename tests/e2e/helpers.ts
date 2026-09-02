/**
 * Playwright + Electron harness.
 *
 * Every spec launches the packaged-shape build (out/) against a throwaway
 * userData directory, so tests exercise the real main process, the real IPC
 * layer and the real on-disk library — not a mocked renderer.
 */
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export interface Harness {
  app: ElectronApplication
  page: Page
  userData: string
  close: () => Promise<void>
}

/**
 * Playwright transpiles these specs to CommonJS, so `import.meta` is not
 * available here. The runner always starts at the repository root, which is
 * the only path this harness needs.
 */
const ROOT = process.cwd()

/**
 * Some shells export ELECTRON_RUN_AS_NODE, which makes the Electron binary
 * behave like plain Node: `require('electron')` returns a path string and
 * there is no `app`, so the main process dies before it opens a window.
 * Strip it, and anything else that would redirect the runtime.
 */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_OVERRIDE_DIST_PATH
  return env
}

export async function launch(options: { seed?: boolean } = {}): Promise<Harness> {
  const userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-'))

  const app = await electron.launch({
    args: [
      join(ROOT, 'out/main/index.js'),
      // Keep CI runners honest: no GPU, no sandbox, deterministic window size.
      '--disable-gpu',
      '--no-sandbox',
      `--user-data-dir=${userData}`
    ],
    env: {
      ...cleanEnv(),
      NODE_ENV: 'test',
      AUTOSERMON_E2E: '1',
      AUTOSERMON_USER_DATA: userData,
      // Skip the first-run walkthrough unless a spec asks for it.
      AUTOSERMON_SKIP_ONBOARDING: options.seed === false ? '0' : '1'
    },
    timeout: 60_000
  })

  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  // The shell renders a boot spinner until the library snapshot resolves.
  await page.waitForSelector('header', { timeout: 30_000 })

  return {
    app,
    page,
    userData,
    async close() {
      await app.close().catch(() => undefined)
      rmSync(userData, { recursive: true, force: true })
    }
  }
}

/** Calls an IPC handler exactly as the renderer would. */
export async function invoke<T = unknown>(page: Page, key: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    ([k, a]) =>
      (window as unknown as { autosermon: Record<string, (...x: unknown[]) => Promise<unknown>> }).autosermon[
        k as string
      ](...(a as unknown[])),
    [key, args] as const
  ) as Promise<T>
}

/** Reads a slice of the Zustand store from the page. */
export async function storeState<T = unknown>(page: Page, path: string): Promise<T> {
  return page.evaluate((p) => {
    const s = (window as unknown as { __STORE__?: { getState: () => Record<string, unknown> } }).__STORE__
    if (!s) throw new Error('store not exposed — did the app finish booting?')
    return p.split('.').reduce<unknown>((acc, key) => (acc as Record<string, unknown>)?.[key], s.getState())
  }, path) as Promise<T>
}

export const nav = {
  service: 'header nav button:has-text("Service")',
  bible: 'header nav button:has-text("Bible")',
  timer: 'header nav button:has-text("Timer")',
  recorder: 'header nav button:has-text("Recorder")',
  assistant: 'header nav button:has-text("Assistant")'
}

export async function goTo(page: Page, screen: keyof typeof nav): Promise<void> {
  await page.click(nav[screen])
  await page.waitForTimeout(150)
}
