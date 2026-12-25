/**
 * Where a text import template's JavaScript runs.
 *
 * A template's script is untrusted code: templates are shared as .astpl files
 * and the assistant can write one. It used to run in node:vm in this process,
 * which is not a sandbox — `[].constructor.constructor('return process')()`
 * reached Node, and with it the disk and everything else.
 *
 * Now it runs in a Web Worker inside a hidden page that has no preload, no
 * Node and no bridge to the app; the page is in a session of its own, kept in
 * memory, that refuses every request and every permission, under a content
 * policy that allows no connections. The worker is stopped after a second,
 * and the page is thrown away if it ever stops answering. What comes back is
 * JSON, so nothing live crosses back either.
 */
import { tr } from '../../shared/i18n'
import { BrowserWindow, app, session, type Session } from 'electron'
import { log } from '../log'

/** How long a template's script may run. */
export const SCRIPT_TIMEOUT_MS = 1000
/** How long the page may take to answer at all, starting it included, before it is discarded. */
const BACKSTOP_MS = 8000
/** The page is closed after this long unused: it is a whole renderer process. */
const IDLE_MS = 30_000
/** The most text a script may hand back. */
const MAX_RESULT_CHARS = 4_000_000

/** No "persist:" prefix: the session lives in memory and holds nothing between launches. */
const PARTITION = 'autosermon-template-sandbox'

const PAGE =
  '<!doctype html><meta charset="utf-8">' +
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-eval' blob:; worker-src blob:">` +
  '<title>Template sandbox</title>'

/**
 * The worker. Every way out of a worker is taken away before the template's
 * code runs, on top of the policy and the session: belt and braces, because a
 * template is a file anyone can hand an operator.
 */
const WORKER_SOURCE = `
'use strict';
const post = self.postMessage.bind(self);
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts',
  'indexedDB', 'caches', 'BroadcastChannel', 'SharedWorker', 'Worker', 'navigator', 'storage']) {
  try { Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false }) } catch (e) {}
}
self.onmessage = async (event) => {
  self.onmessage = null;
  const { source, text } = event.data;
  try {
    let fn = null;
    try { fn = new Function('text', '"use strict"; return (' + source + '\\n);'); } catch (e) { fn = null; }
    let value;
    if (fn) {
      value = fn(text);
      if (typeof value === 'function') value = value(text);
    } else {
      value = new Function('text', '"use strict";\\n' + source)(text);
    }
    value = await value;
    let json;
    try { json = JSON.stringify(value === undefined ? null : value); } catch (e) { throw new Error('The template script returned something that is not text.'); }
    post({ ok: true, json: typeof json === 'string' ? json : 'null' });
  } catch (err) {
    post({ ok: false, error: String(err && err.message ? err.message : err) });
  }
};
`

/** Strips what a script written as a module or for Node would start with. */
export const prepareSource = (source: string): string =>
  (source ?? '')
    .replace(/^\s*export\s+default\s+/m, '')
    .replace(/^\s*module\.exports\s*=\s*/m, '')
    .trim()
    .replace(/;+\s*$/, '')

let sandboxSession: Session | null = null
let page: Promise<BrowserWindow> | null = null
let idleTimer: NodeJS.Timeout | null = null
let quitHooked = false

const lockedSession = (): Session => {
  if (sandboxSession) return sandboxSession
  const ses = session.fromPartition(PARTITION, { cache: false })
  // The page itself is a data: URL and the worker a blob:; nothing else is ever fetched.
  ses.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.url.startsWith('data:') || details.url.startsWith('blob:')
    callback({ cancel: !allowed })
  })
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  sandboxSession = ses
  return ses
}

const discard = (win: BrowserWindow | null): void => {
  page = null
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  if (win && !win.isDestroyed()) win.destroy()
}

const openPage = async (): Promise<BrowserWindow> => {
  if (!quitHooked) {
    quitHooked = true
    // A hidden window left open would keep a quitting app alive.
    app.once('before-quit', closeTemplateSandbox)
  }
  const win = new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      session: lockedSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      images: false,
      spellcheck: false,
      // A hidden page's timers are throttled otherwise, and the time limit is a timer.
      backgroundThrottling: false
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('render-process-gone', () => discard(win))
  win.on('closed', () => {
    if (page) page = null
  })
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
  await win.webContents.executeJavaScript(
    `window.__worker = URL.createObjectURL(new Blob([${JSON.stringify(WORKER_SOURCE)}], { type: 'text/javascript' })); true`
  )
  return win
}

const ready = (): Promise<BrowserWindow> => {
  if (!page) {
    page = openPage().catch((err: unknown) => {
      page = null
      throw err
    })
  }
  return page
}

const touch = (): void => {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    void page?.then((win) => discard(win)).catch(() => undefined)
  }, IDLE_MS)
  idleTimer.unref?.()
}

/** One run, in a worker of its own, stopped at the time limit. */
const runner = (source: string, text: string): string => `(() => new Promise((resolve) => {
  const job = ${JSON.stringify({ source, text, timeout: SCRIPT_TIMEOUT_MS })};
  let worker;
  try { worker = new Worker(window.__worker); } catch (err) { resolve({ ok: false, error: 'The template could not be run.' }); return; }
  let settled = false;
  const done = (outcome) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    worker.terminate();
    resolve(outcome);
  };
  const timer = setTimeout(() => done({ ok: false, error: 'The template script ran longer than 1 second and was stopped.' }), job.timeout);
  worker.onmessage = (event) => {
    const data = event.data;
    done(data && typeof data === 'object' ? { ok: data.ok === true, json: String(data.json ?? 'null'), error: String(data.error ?? '') } : { ok: false, error: 'The template script failed.' });
  };
  worker.onerror = (event) => { event.preventDefault(); done({ ok: false, error: event.message || 'The template script failed.' }); };
  worker.postMessage({ source: job.source, text: job.text });
}))()`

/**
 * Runs a template's script on the text and returns its result, parsed from
 * JSON. Throws with a message for the operator when the script fails, runs
 * too long, or returns too much.
 */
export const runTemplateScript = async (source: string, text: string): Promise<unknown> => {
  const body = prepareSource(source)
  if (!body) throw new Error(tr('The template has no script.'))
  if (!app.isReady()) throw new Error(tr('The template could not be run.'))

  const win = await ready()
  touch()
  let backstop: NodeJS.Timeout | null = null
  const outcome = await Promise.race([
    win.webContents.executeJavaScript(runner(body, text)) as Promise<{ ok: boolean; json?: string; error?: string }>,
    new Promise<never>((_resolve, reject) => {
      backstop = setTimeout(() => {
        // The page itself stopped answering: a new one is made next time.
        log.warn('templates: the script sandbox stopped answering and was closed')
        discard(win)
        reject(new Error(tr('The template script ran longer than 1 second and was stopped.')))
      }, BACKSTOP_MS)
    })
  ]).finally(() => {
    if (backstop) clearTimeout(backstop)
  })

  if (!outcome?.ok) throw new Error(outcome?.error || tr('The template script failed.'))
  const json = outcome.json ?? 'null'
  if (json.length > MAX_RESULT_CHARS) throw new Error(tr('The template script returned too much text.'))
  return JSON.parse(json) as unknown
}

/** Closes the page; for quitting. */
export function closeTemplateSandbox(): void {
  quitHooked = false
  void page?.then((win) => discard(win)).catch(() => undefined)
}
