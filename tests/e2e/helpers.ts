/**
 * Playwright + Electron harness.
 *
 * Every spec launches the packaged-shape build (out/) against a throwaway
 * userData directory, so tests exercise the real main process, the real IPC
 * layer and the real on-disk library — not a mocked renderer.
 */
import { _electron as electron, expect, type CDPSession, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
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
  // A packaged build under test (E2E_EXECUTABLE) must not count itself as a church's copy.
  return { ...localSecrets(), ...env, AUTOSERMON_NO_CHECKIN: '1' }
}

/**
 * Local-only keys from `.secrets/test.env`, gitignored.
 *
 * Specs that need a real service (the Clerk sign-in form, the live AI tests)
 * read them from here and skip themselves when they are absent, so a fresh
 * clone still runs the rest of the suite. Anything already in the environment
 * wins, so CI can override.
 */
function localSecrets(): Record<string, string> {
  try {
    const text = readFileSync(join(ROOT, '.secrets/test.env'), 'utf8')
    const out: Record<string, string> = {}
    for (const line of text.split(String.fromCharCode(10))) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const at = trimmed.indexOf('=')
      if (at <= 0) continue
      out[trimmed.slice(0, at).trim()] = trimmed.slice(at + 1).trim().replace(/^["']|["']$/g, '')
    }
    return out
  } catch {
    return {}
  }
}

/**
 * Whether a named key is available to the app on this machine.
 *
 * The app reads its keys out of its own environment, which `launch` builds
 * from `.secrets/test.env` — so a spec that checks `process.env` alone is
 * asking the wrong process and skips itself on a machine that has the key.
 */
export const hasSecret = (name: string): boolean =>
  Boolean((process.env[name] ?? localSecrets()[name] ?? '').trim())

/**
 * Blank AI keys, for a spec about the app with no AI provider connected.
 *
 * `launch` passes the machine's own test keys through, so without these a
 * spec asserting "needs an AI provider" passes on CI and fails here.
 */
export const NO_AI_KEYS: Record<string, string> = {
  OPENAI_API_KEY: '',
  ANTHROPIC_API_KEY: '',
  GEMINI_API_KEY: '',
  GOOGLE_API_KEY: '',
  GROQ_API_KEY: ''
}

/**
 * The speech engines and models the specs borrow rather than download.
 *
 * AUTOSERMON_TEST_MODELS, else the dev profile's (scripts/dev.mjs keeps it in
 * .cache/profiles/dev), else the app's own profile. On a machine with the
 * Microsoft Store copy installed, that last one is the church's, and the
 * specs no longer look there first.
 */
export const devModels = (): string => {
  if (process.env.AUTOSERMON_TEST_MODELS) return process.env.AUTOSERMON_TEST_MODELS
  const dev = join(ROOT, '.cache', 'profiles', 'dev', 'models')
  if (existsSync(dev)) return dev
  return process.platform === 'win32'
    ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'autosermon', 'models')
    : join(homedir(), '.config', 'autosermon', 'models')
}

/**
 * Picks a font in a Font family list, by typing its name: the list holds every
 * font on the computer and draws only its first rows.
 */
export async function pickFont(scope: Locator, name: string): Promise<void> {
  const list = scope.getByRole('combobox', { name: 'Font family' })
  await list.click()
  const page = scope.page()
  await page.getByLabel('Search font family').fill(name)
  await page.locator(`[role="listbox"][aria-label="Font family"] [role="option"][data-value="${name}"]`).click()
  await expect(list).toHaveAttribute('data-value', name)
}

/** Whether the in-app Clerk sign-in form can be exercised on this machine. */
export const hasClerkKey = (): boolean => hasSecret('AUTOSERMON_CLERK_PUBLISHABLE_KEY')

/**
 * An evaluate in the main process answered once more when its result was
 * "garbage collected" before it came back. Electron's inspector does that now
 * and then (electron-playwright-helpers retries for the same reason): 0 in
 * 1.0.10's Linux full run, 2 a run in 1.0.11, each on a plain read such as
 * the open windows, and each passing on its own. Only that error is tried
 * again, once, and it says so.
 */
const COLLECTED = /Resulting promise was garbage collected|Promise was collected/
function retryCollectedEvaluate(app: ElectronApplication): void {
  const evaluate = app.evaluate.bind(app) as (fn: unknown, arg?: unknown) => Promise<unknown>
  ;(app as unknown as { evaluate: (fn: unknown, arg?: unknown) => Promise<unknown> }).evaluate = async (fn, arg) => {
    try {
      return await evaluate(fn, arg)
    } catch (err) {
      if (!COLLECTED.test(String(err))) throw err
      console.warn(`[e2e] app.evaluate was collected before it answered; asked once more: ${String(fn).slice(0, 80)}`)
      return evaluate(fn, arg)
    }
  }
}

export async function launch(
  options: { seed?: boolean; env?: Record<string, string>; userData?: string; fakeAudio?: boolean; args?: string[]; gpu?: boolean } = {}
): Promise<Harness> {
  /*
   * A caller may hand back a profile from an earlier launch, which is how a
   * spec proves something survives a restart rather than merely reaching the
   * settings file. `close()` still removes whatever directory is in use, so a
   * reused profile is cleaned up by whichever harness closes last.
   */
  const userData = options.userData ?? mkdtempSync(join(tmpdir(), 'autosermon-e2e-'))

  /*
   * E2E_EXECUTABLE runs a spec against a packaged build instead of out/: the
   * installed program, started the way an operator starts it. Its sandbox
   * stays on, because a Linux that will not start Chromium's sandbox (Ubuntu
   * 24.04 restricts what it needs) is a failure to see, not to switch off.
   */
  const packaged = process.env.E2E_EXECUTABLE

  const app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: [
      // Where the machine has a keyring, the app uses it, as it would outside the harness (keyring-preload.cjs).
      ...(!packaged && process.env.AUTOSERMON_E2E_KEYRING === '1' ? ['-r', join(ROOT, 'tests/e2e/keyring-preload.cjs')] : []),
      // A build kept somewhere else (electron-vite build --outDir), while an app is open on the usual one.
      ...(packaged ? [] : [join(ROOT, process.env.AUTOSERMON_E2E_OUT || 'out', 'main/index.js'), '--no-sandbox']),
      // Keep CI runners honest: no GPU, deterministic window size.
      ...(options.gpu ? [] : ['--disable-gpu']),
      /*
       * No --disable-features=CalculateNativeWinOcclusion or
       * --disable-backgrounding-occluded-windows. They were added to keep a
       * covered window drawn and did the opposite: a window then drew no
       * frame at all for some launches, and a click waited out its 30 s for
       * an element to hold still. Measured 12 Oct: 4 stalls in 72 launches
       * with them, on this build and on 1.0.6; none in 60 without.
       */
      `--user-data-dir=${userData}`,
      /*
       * A microphone that is always there and always making a sound.
       *
       * Chromium's fake capture device emits a steady tone, which is what
       * lets a spec assert that the input-level meter actually moves rather
       * than merely that a button changed its label. The permission prompt is
       * auto-accepted for the same reason: a modal nobody can click would
       * hang every run.
       */
      ...(options.fakeAudio
        ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']
        : []),
      ...(options.args ?? []),
      `--user-data-dir=${userData}`
    ].filter((arg, i, all) => all.indexOf(arg) === i),
    env: {
      ...cleanEnv(),
      NODE_ENV: 'test',
      AUTOSERMON_E2E: '1',
      AUTOSERMON_USER_DATA: userData,
      /*
       * Never the real site. Without this a test build talked to
       * https://autosermon.app — which went unnoticed while the domain was
       * not live, and once it was, a spec that expects no gateway began
       * starting real sign-ins. Specs that want one pass their own.
       */
      AUTOSERMON_GATEWAY: process.env.AUTOSERMON_GATEWAY ?? 'http://127.0.0.1:9',
      // Skip the first-run walkthrough unless a spec asks for it.
      AUTOSERMON_SKIP_ONBOARDING: options.seed === false ? '0' : '1',
      /*
       * Videos get lighter playback copies made with ffmpeg, fetched the first
       * time one is needed (main/services/media-playback.ts). A test profile
       * is new every launch, so every spec that imports a video would fetch it
       * again: never here. The copy specs pass AUTOSERMON_FFMPEG themselves.
       * (Lending every launch the one this machine has would tell the Stream
       * settings an encoder is installed, which their specs say is not.)
       */
      AUTOSERMON_FETCH_FFMPEG: '0',
      ...(process.env.COVERAGE_DIR ? { NODE_V8_COVERAGE: process.env.COVERAGE_DIR } : {}),
      ...options.env
    },
    timeout: 60_000
  })

  retryCollectedEvaluate(app)
  const page = await app.firstWindow()
  // Taken now: once the app has gone, Playwright no longer hands it out, and close() reads how it went.
  const child = app.process()
  // As early as there is a window, so the boot is counted too.
  const coverage = await startRendererCoverage(app, page)
  await page.waitForLoadState('domcontentloaded')
  // The shell renders a boot spinner until the settings and the small parts of the library are in.
  await page.waitForSelector('header', { timeout: 30_000 })
  // The songs and the media follow the header; a spec starts with them in.
  await libraryReady(page)
  await keepDrawing(app, page)

  return {
    app,
    page,
    userData,
    async close() {
      await coverage?.save().catch(() => undefined)
      /*
       * How the app went, as well as that it went. A crash on the way out
       * used to pass every spec: spec 74 passed while its app died at the
       * end of the service with 0xc0000409.
       */
      const exited = new Promise<number | null>((resolve) => {
        if (child.exitCode !== null) resolve(child.exitCode)
        else child.once('exit', (code) => resolve(code))
      })
      await app.close().catch(() => undefined)
      const code = await Promise.race([exited, new Promise<null>((resolve) => setTimeout(() => resolve(null), 30_000))])
      /*
       * On Windows the process the harness waits on is cmd.exe, and Chromium's
       * network service can still hold a file of the profile a moment after:
       * EBUSY. Waited out, and a profile folder left in temp is no failure of the app.
       */
      try {
        rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
      } catch (e) {
        console.warn(`[harness] left ${userData}: ${(e as Error).message}`)
      }
      // Windows reports a crash as its exception code: 0xc0000005, 0xc0000409 and the like.
      if (code !== null && code >>> 0 >= 0xc0000000) throw new Error(`the app crashed on its way out (0x${(code >>> 0).toString(16)})`)
    }
  }
}

/*
 * A window that draws, before a spec clicks in it.
 *
 * Now and then on Windows a launched window drew no frame at all: the page
 * said it was visible, and a click waited out its 30 s for an element to
 * hold still through two frames that never came (12 Oct, about 1 launch in
 * 50; more with the occlusion switches, which are no longer passed). Until
 * two frames come the window is nudged: resized and back (a repaint did not
 * wake it), then hidden and shown. Said when it happens, so a spec that
 * still stalls can be told apart from one this saved.
 */
async function keepDrawing(app: ElectronApplication, page: Page): Promise<void> {
  const draws = (): Promise<boolean> =>
    page
      .evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
            setTimeout(() => resolve(false), 1500)
          })
      )
      .catch(() => true)
  if (await draws()) return
  const nudges: Array<[string, (electron: typeof import('electron')) => void]> = [
    [
      'resize',
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().forEach((w) => {
          const b = w.getBounds()
          w.setBounds({ ...b, width: b.width - 1 })
          w.setBounds(b)
        })
    ],
    [
      'hide and show',
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().forEach((w) => {
          if (!w.isVisible()) return
          w.hide()
          w.show()
        })
    ]
  ]
  for (const [name, nudge] of nudges) {
    await app.evaluate(nudge).catch(() => undefined)
    if (await draws()) {
      console.warn(`[e2e] the window drew no frame after launch; drawn again after a ${name}`)
      return
    }
  }
  console.warn('[e2e] the window drew no frame after launch, and nothing woke it')
}

/*
 * Coverage, when COVERAGE_DIR is set (reported by scripts/e2e-coverage-report.mjs).
 *
 * The main process writes its own V8 coverage through NODE_V8_COVERAGE when it
 * exits; the renderer has no such switch, so its precise coverage is taken over
 * the DevTools protocol from the first window until the spec closes
 * the app. Both land as V8 JSON in one directory, mapped onto src afterwards.
 */
const COVERAGE_DIR = process.env.COVERAGE_DIR

/*
 * Every window, not only the first: the audience outputs and the web display
 * are renderers of their own. And saved however the app is closed — a spec
 * that restarts the app calls `h.app.close()` itself, and those runs used to
 * leave no renderer coverage at all (the MIDI page read 4.5% after a spec
 * that drives it end to end).
 */
async function startRendererCoverage(
  app: ElectronApplication,
  first: Page
): Promise<{ save: () => Promise<void> } | null> {
  if (!COVERAGE_DIR) return null
  const dir = COVERAGE_DIR
  const sessions: CDPSession[] = []
  const attach = async (page: Page): Promise<void> => {
    try {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Profiler.enable')
      await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
      sessions.push(cdp)
    } catch {
      // A window that closed as it opened has nothing to give.
    }
  }
  await attach(first)
  app.on('window', (page) => void attach(page))

  let saved = false
  const save = async (): Promise<void> => {
    if (saved) return
    saved = true
    mkdirSync(dir, { recursive: true })
    for (const cdp of sessions) {
      try {
        const taken = (await cdp.send('Profiler.takePreciseCoverage')) as { result: Array<{ url: string }> }
        const ours = taken.result.filter((s) => s.url.startsWith('file://') && /\/out\/(renderer|preload)\//.test(s.url))
        writeFileSync(
          join(dir, `coverage-renderer-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`),
          JSON.stringify({ result: ours })
        )
      } catch {
        // That window has already gone.
      }
    }
  }
  const close = app.close.bind(app)
  app.close = async () => {
    await save()
    return close()
  }
  return { save }
}

/**
 * Waits for the store's `ready`: the songs and the media in, which follow the
 * header. After a reload too, or Presentation is still its loading spinner.
 */
export async function libraryReady(page: Page, timeout = 30_000): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __STORE__?: { getState: () => { ready: boolean } } }).__STORE__?.getState().ready === true, undefined, {
    timeout,
    // On a timer, not on frames: a window that has not drawn yet is still polled.
    polling: 100
  })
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
  service: 'header nav button:has-text("Presentation")',
  stream: 'header nav button:has-text("Stream")',
  bible: 'header nav button:has-text("Bible")',
  timer: 'header nav button:has-text("Schedule")',
  recorder: 'header nav button:has-text("Recorder")',
  assistant: 'header nav button:has-text("Assistant")'
}

export async function goTo(page: Page, screen: keyof typeof nav): Promise<void> {
  await page.click(nav[screen])
  await page.waitForTimeout(150)
}

/* ---------------------------------------------------------- theme menus */

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * An entry of an open menu by its words, exactly: a category's entry ends in
 * a › and, when it holds the theme chosen, a ✓ (components/ui Menu).
 */
export const menuEntry = (page: Page, name: string, within?: Locator): Locator =>
  (within ?? page.locator('[role="menu"]')).locator('button[role^="menuitem"]', {
    hasText: new RegExp(`^\\s*${escapeRe(name)}[\\s✓›]*$`)
  })

/**
 * Chooses a theme from a theme menu (components/ThemePicker.tsx) the way an
 * operator does: the category, then the theme in it. `opener` is clicked
 * first (a theme field, the header's Themes button); null for a menu that is
 * already open.
 */
export async function pickTheme(page: Page, opener: Locator | null, category: string, theme: string): Promise<void> {
  if (opener) await opener.click()
  await menuEntry(page, category).first().hover()
  await menuEntry(page, theme, page.locator(`[role="menu"][aria-label="${category}"]`)).click()
}

/** The themes a theme menu's category offers, by name, with the category hovered open. */
export async function themesIn(page: Page, category: string): Promise<string[]> {
  await menuEntry(page, category).first().hover()
  const sub = page.locator(`[role="menu"][aria-label="${category}"]`)
  await sub.waitFor()
  return (await sub.locator('button[role^="menuitem"]').allTextContents()).map((t) => t.replace(/[\s✓›]+$/, '').trim())
}

/** The categories an open theme menu lists, in order (no None, no separators). */
export async function categoriesIn(page: Page): Promise<string[]> {
  const top = page.locator('[role="menu"]').first()
  const names = await top.locator(':scope > div > button[role^="menuitem"]').allTextContents()
  return names.filter((t) => /›\s*$/.test(t)).map((t) => t.replace(/[\s✓›]+$/, '').trim())
}

/**
 * Chooses one of a theme's text boxes from a look's Verse, Reference, Note or
 * Label field (ThemePicker's BoxSelect): by the box's id, or None.
 */
export async function pickBox(page: Page, opener: Locator, box: string | null): Promise<void> {
  await opener.click()
  if (box === null) await menuEntry(page, 'None').click()
  else await page.locator(`[role="menu"] button[role^="menuitem"]:has([data-box="${box}"])`).click()
}

/* ------------------------------------------------------ fake ASR server */

export interface FakeAsr {
  /** Value for settings.transcription.remoteUrl: an address as an operator types it. */
  url: string
  /** Sends a recognised result to the app, as another AutoSermon's hub would. */
  say: (text: string, final?: boolean) => void
  /** Resolves once the app's driver has subscribed to the transcript. */
  connected: () => Promise<void>
  close: () => Promise<void>
}

/**
 * Another AutoSermon, as far as Remote mode can tell: words the specs put in.
 *
 * The pipeline tests used to start the old 'browser' mode, whose driver did
 * nothing but accept pushed text — so they exercised no driver at all. That
 * mode is gone (Electron ships no Google API keys, so it could never work),
 * and this replaces it with the real thing: the remote driver, connected to a
 * server that speaks the protocol it expects.
 *
 * It speaks what an AutoSermon with its server on speaks (server/sockets.ts):
 * the /ws path, a hello, one frame answering the subscription before anything
 * live, and each result as `{ ch: 'transcript', data: { state: { text, final } } }`.
 * It used to serve /transcribe, which no AutoSermon serves, so every spec
 * passed while Remote mode could not reach a real one.
 */
export async function startFakeAsr(): Promise<FakeAsr> {
  const { WebSocketServer } = await import('ws')
  const { createServer } = await import('node:http')

  const http = createServer()
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const { port } = http.address() as { port: number }

  const wss = new WebSocketServer({ server: http, path: '/ws' })
  const subscribed = new Set<import('ws').WebSocket>()
  const waiters: Array<() => void> = []
  const frame = (ch: string, data: unknown): string =>
    JSON.stringify({ ch, at: Date.now(), origin: 'fake-desk', data })

  wss.on('connection', (socket) => {
    socket.send(frame('hello', { app: 'AutoSermon' }))
    socket.on('message', (raw) => {
      let msg: { sub?: unknown }
      try {
        msg = JSON.parse(raw.toString()) as { sub?: unknown }
      } catch {
        return
      }
      if (!Array.isArray(msg.sub) || !msg.sub.includes('transcript') || subscribed.has(socket)) return
      // The hub answers a subscription with what it holds, which is history.
      socket.send(frame('transcript', { session: null, lines: [] }))
      subscribed.add(socket)
      while (waiters.length) waiters.pop()!()
    })
    socket.on('close', () => subscribed.delete(socket))
  })

  return {
    url: `127.0.0.1:${port}`,
    say(text, final = true) {
      for (const c of subscribed) c.send(frame('transcript', { state: { text, final, ahead: false } }))
    },
    connected() {
      if (subscribed.size > 0) return Promise.resolve()
      return new Promise<void>((resolve) => waiters.push(resolve))
    },
    async close() {
      for (const c of wss.clients) c.terminate()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      // The app's driver reconnects, and a socket it opened meanwhile would hold close() open for as long as the app runs.
      const closed = new Promise<void>((resolve) => http.close(() => resolve()))
      http.closeAllConnections()
      await closed
    }
  }
}
