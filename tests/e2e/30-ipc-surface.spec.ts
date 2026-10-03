/**
 * The IPC surface itself.
 *
 * Every other spec drives a feature and happens to cross the bridge on the way.
 * This one treats the bridge as the subject: `src/shared/ipc.ts` declares 138
 * keys, the preload builds `window.autosermon` from that list, and one
 * `ipcMain.handle` routes all of them. Three things have to hold, and nothing
 * else in the suite checks any of them:
 *
 *  1. The bridge is exactly the schema — no key silently missing from the
 *     renderer, no handler-less key that fails only when an operator clicks the
 *     control that calls it, and nothing from Node or Electron alongside it.
 *  2. Keys nothing else calls still work. An untested handler is a handler that
 *     stops working without anyone noticing.
 *  3. No key can be used to take the main process down. The renderer is one
 *     compromised dependency away from calling every key with rubbish, and the
 *     main process owns the library, the recordings and the audience display.
 *     A rejected promise is a fine answer; a dead main process is not.
 *
 * Keys deliberately never called, and why:
 *   app:quit, app:relaunch, window:close — each ends the session under test.
 *   app:openPath, with a real path       — hands the path to the OS shell; there
 *                                          is nothing inside the app to assert,
 *                                          and a path that is not there wedges
 *                                          it (see the openPath test below).
 *   account:signIn                       — starts a device-code flow against the
 *                                          live gateway and leaves a poll timer
 *                                          running. Spec 20 owns it.
 *   account:openWorkspace                — launches the operator's browser
 *                                          whatever it is passed. Spec 20 owns it.
 *   recorder:openFolder                  — opens a file-manager window. Spec 19
 *                                          owns it.
 * A successful account:formSignIn is also not driven: it would mint a device
 * row against the shared Clerk test user and the gateway. Only the form's
 * refusal paths are checked here.
 */
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { API_KEYS, type ApiKey } from '../../src/shared/ipc'
import { hasClerkKey, invoke, launch, type Harness } from './helpers'
import type { ProgramState, RecorderStatus, Settings } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

/** A path under the temp dir that is certain not to exist. */
const absent = (name: string): string => join(tmpdir(), `30-ipc-${name}`)

/** Reaches a key by name without the typed helper, for deliberately wrong calls. */
const raw = (key: string, ...args: unknown[]): Promise<unknown> =>
  h.page.evaluate(
    ([k, a]) =>
      (
        window as unknown as { autosermon: Record<string, (...x: unknown[]) => Promise<unknown>> }
      ).autosermon[k as string](...(a as unknown[])),
    [key, args] as const
  )

test.describe('the bridge', () => {
  test('exposes exactly the keys the schema declares, and nothing else', async () => {
    // The preload builds the bridge from API_KEYS, so a key added to ApiSchema
    // but forgotten in API_KEYS still compiles and is simply unreachable from
    // the renderer. This is the only place that would notice.
    const exposed = await h.page.evaluate(() =>
      Object.keys((window as unknown as { autosermon: object }).autosermon).sort()
    )

    /*
     * Two members are not IPC keys and are named here so a third cannot creep
     * in unnoticed: `on` is the event stream, and `pathForFile` is a
     * synchronous local lookup (Electron removed `File.path`, so a dropped
     * file's location has to come from the preload).
     */
    const LOCAL = ['on', 'pathForFile']

    const missing = API_KEYS.filter((key) => !exposed.includes(key))
    const extra = exposed.filter((key) => !LOCAL.includes(key) && !(API_KEYS as string[]).includes(key))

    expect(missing, 'schema keys the renderer cannot reach').toEqual([])
    expect(extra, 'bridge members the schema does not declare').toEqual([])
    expect(exposed.length).toBe(API_KEYS.length + LOCAL.length)
  })

  test('leaks nothing else from Node or Electron into the renderer', async () => {
    // Context isolation is what stops a compromised renderer dependency from
    // reading the operator's disk. An unlisted key must also simply not exist,
    // so a crafted key name cannot reach the router at all.
    const leaked = await h.page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>
      const names = ['require', 'module', 'exports', 'process', 'ipcRenderer', 'electron', 'Buffer', 'global']
      return {
        globals: names.filter((n) => typeof w[n] !== 'undefined'),
        unlistedKey: typeof (w.autosermon as Record<string, unknown>)['fs:readFile']
      }
    })

    expect(leaked.globals, 'Node/Electron globals reachable from the page').toEqual([])
    expect(leaked.unlistedKey).toBe('undefined')
  })

  test('every declared key has a handler behind it', async () => {
    // main/index.ts logs `missingKeys()` at the end of boot. A key with no
    // handler otherwise fails only when an operator finally clicks the control
    // that calls it, with "No handler registered for IPC key ..." in their face.
    const info = await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')
    // The logger buffers for 200ms before appending.
    await h.page.waitForTimeout(800)
    const log = readFileSync(info.paths.logFile, 'utf8')

    const startup = log.split('\n').find((line) => line.includes('startup complete'))
    expect(startup, 'the boot line that reports unimplemented keys').toBeTruthy()
    expect(startup).toMatch(/0 unimplemented key\(s\)/)
    expect(log, 'a boot warning about keys with no handler').not.toMatch(/API key\(s\) have no handler/)
  })
})

test.describe('keys nothing else calls', () => {
  test('app:openPath refuses when it is given no path', async () => {
    // The sibling key app:showItemInFolder checks existsSync first; openPath
    // only guards the empty case. The missing-path case is not driven here:
    // on Windows the shell answers it with a modal dialog and the invoke never
    // settles, which wedges the run. That is reported as a finding instead.
    let message = ''
    await invoke(h.page, 'app:openPath', '').catch((err: Error) => {
      message = err.message
    })
    // The empty path and a missing one now take the same guard, so the
    // wording is about the location rather than the argument.
    expect(message).toMatch(/nothing to open/i)
  })

  test('checkout cannot be started without an account', async () => {
    // The desktop app must never be on the path of a card, and a plan is bought
    // for the account this machine is signed into — so a signed-out install has
    // no business receiving a Stripe url at all.
    const account = await invoke<{ signedIn: boolean }>(h.page, 'account:state')
    expect(account.signedIn, 'this spec assumes a fresh, signed-out profile').toBe(false)

    let message = ''
    await invoke(h.page, 'account:checkout', 'pro').catch((err: Error) => {
      message = err.message
    })
    expect(message).toMatch(/not signed in/i)
  })

  test('the billing portal cannot be opened without an account', async () => {
    let message = ''
    await invoke(h.page, 'account:billingPortal').catch((err: Error) => {
      message = err.message
    })
    expect(message).toMatch(/not signed in/i)
  })

  test('the sign-in form refuses a code before a sign-in has begun', async () => {
    // formSendCode / formSubmitCode / formSubmitReset all ride the same Clerk
    // conversation. Answering them out of order must produce a sentence the
    // operator can act on, not a null dereference.
    const expected = hasClerkKey() ? /no longer open|start again/i : /in-app sign-in is not available/i

    const outOfOrder: Array<[string, unknown[]]> = [
      ['account:formSendCode', ['first']],
      ['account:formSubmitCode', ['424242', 'first']],
      ['account:formSubmitReset', ['424242', 'Sermon!Test9421']]
    ]

    for (const [key, args] of outOfOrder) {
      let message = ''
      await raw(key, ...args).catch((err: Error) => {
        message = err.message
      })
      expect(message, `${key} answered out of order`).toMatch(expected)
    }
  })

  test('the sign-in form reports a refusal rather than crashing', async () => {
    test.skip(!hasClerkKey(), 'no Clerk publishable key on this machine')
    // A deliberately unregistered address, prefixed for this spec so no other
    // agent's account is touched and nothing needs cleaning up afterwards.
    let message = ''
    await invoke(
      h.page,
      'account:formSignIn',
      'autosermon+clerk_test_30_ipc_nobody@example.com',
      'not-the-password'
    ).catch((err: Error) => {
      message = err.message
    })
    // Clerk's own wording is passed straight through; what matters is that
    // something readable came back and main answered afterwards.
    expect(message.trim().length, 'an empty refusal tells the operator nothing').toBeGreaterThan(0)
    expect(await invoke<{ version: string }>(h.page, 'app:info')).toHaveProperty('version')
  })

  test('recorder:writeChunk refuses a track that does not exist', async () => {
    let rejected = false
    await h.page
      .evaluate(() =>
        (
          window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }
        ).autosermon['recorder:writeChunk']('30-ipc-not-a-track', new Uint8Array([1, 2, 3]).buffer)
      )
      .catch(() => {
        rejected = true
      })
    expect(rejected, 'an unknown track must not be written anywhere').toBe(true)
  })

  test('recorder:writeChunk is dropped when nothing is recording', async () => {
    // The renderer's MediaRecorder can still be flushing when the operator hits
    // stop. Those late chunks must go nowhere — not into a stray file, and not
    // into an exception the renderer has no way to handle.
    const before = await invoke<RecorderStatus>(h.page, 'recorder:status')
    expect(before.audio.state).toBe('idle')

    await h.page.evaluate(() =>
      (
        window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }
      ).autosermon['recorder:writeChunk']('audio', new Uint8Array(4096).buffer)
    )

    const after = await invoke<RecorderStatus>(h.page, 'recorder:status')
    expect(after.audio.state).toBe('idle')
    expect(after.audio.file, 'a dropped chunk must not open a file').toBeNull()
  })

  test('recorder:writeChunk streams the bytes it is given to the real file', async () => {
    // The only key in the schema whose whole job is moving bytes from the
    // renderer to disk, and nothing else in the suite sends it any.
    await invoke(h.page, 'recorder:start', 'audio')
    const started = await invoke<RecorderStatus>(h.page, 'recorder:status')
    expect(started.audio.state).toBe('recording')
    const file = started.audio.file
    expect(file).toBeTruthy()

    // Three chunks of known size; the file must end up exactly that big.
    const sizes = [1024, 2048, 512]
    for (const size of sizes) {
      await h.page.evaluate(
        (n) =>
          (
            window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }
          ).autosermon['recorder:writeChunk']('audio', new Uint8Array(n as number).fill(7).buffer),
        size
      )
    }
    await invoke(h.page, 'recorder:stop', 'audio')

    expect(existsSync(file as string)).toBe(true)
    const bytes = statSync(file as string).size
    expect(bytes, 'every chunk handed over must reach the file, and nothing else').toBe(
      sizes.reduce((a, b) => a + b, 0)
    )

    const ended = await invoke<RecorderStatus>(h.page, 'recorder:status')
    expect(ended.audio.state).toBe('idle')
  })

  test('transcribe:installLocalModel refuses an id it does not ship', async () => {
    // A bad id must be answered, not fetched: this key otherwise pulls hundreds
    // of megabytes down the church's connection.
    const result = await invoke<{ ok: boolean; error?: string }>(
      h.page,
      'transcribe:installLocalModel',
      '30-ipc-not-a-model'
    )
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/unknown speech model/i)

    // And the real catalogue is still readable afterwards.
    const models = await invoke<Array<{ id: string }>>(h.page, 'transcribe:localModels')
    expect(Array.isArray(models)).toBe(true)
    expect(models.some((m) => m.id === '30-ipc-not-a-model')).toBe(false)
  })
})

test.describe('invalid input is refused, not absorbed', () => {
  test('doc:importText keeps the text when the template id is unknown', async () => {
    // A stale template id in a saved workflow must not silently swallow the
    // operator's text — the slides still have to come out.
    const good = await invoke<{ slides: unknown[] }>(
      h.page,
      'doc:importText',
      'First verse line\n\nSecond verse line',
      '30-ipc-no-such-template'
    )
    expect(good.slides.length).toBeGreaterThan(0)
    const text = JSON.stringify(good.slides)
    expect(text).toContain('First verse line')
    expect(text).toContain('Second verse line')

    // Nothing in, nothing out — and no exception.
    const empty = await invoke<{ slides: unknown[] }>(h.page, 'doc:importText', null, null)
    expect(empty.slides).toEqual([])
  })

  test('doc:export writes nothing for ids that are not in the library', async () => {
    const result = await invoke<{ canceled: boolean; path: string | null }>(
      h.page,
      'doc:export',
      '30-ipc-not-a-kind',
      ['30-ipc-not-an-id']
    )
    expect(result.canceled, 'an export of nothing must not produce a file').toBe(true)
    expect(result.path).toBeNull()
  })

  test('doc:readTextFile refuses a file that is not there', async () => {
    let message = ''
    await invoke(h.page, 'doc:readTextFile', absent('nope.txt')).catch((err: Error) => {
      message = err.message
    })
    expect(message).toMatch(/could not read/i)

    let emptyMessage = ''
    await invoke(h.page, 'doc:readTextFile', '').catch((err: Error) => {
      emptyMessage = err.message
    })
    expect(emptyMessage).toMatch(/no file was given/i)
  })

  test('library:saveItem refuses a payload that is not an item at all', async () => {
    const before = await invoke<{ items: unknown[] }>(h.page, 'library:snapshot')

    for (const junk of [null, 'not an item', 42, ['nope']]) {
      let rejected = false
      await invoke(h.page, 'library:saveItem', junk).catch(() => {
        rejected = true
      })
      expect(rejected, `library:saveItem accepted ${JSON.stringify(junk)}`).toBe(true)
    }

    const after = await invoke<{ items: unknown[] }>(h.page, 'library:snapshot')
    expect(after.items.length, 'a refused save must not change the library').toBe(before.items.length)
  })

  test('library:saveItem normalises a half-formed item rather than storing it raw', async () => {
    // coerceItem is deliberately lenient — the same function reads items off
    // disk and out of imported documents, so any object becomes an item. What
    // it must not do is let the caller's shape through: everything downstream
    // (the editor, the exporter, the LAN display) assumes id/name/slides exist.
    const saved = await invoke<Record<string, unknown>>(h.page, 'library:saveItem', {
      name: '30-ipc-half-formed',
      slides: 'not a list',
      tags: 42,
      nope: true
    })

    expect(typeof saved.id, 'a saved item always has an id').toBe('string')
    expect(saved.name).toBe('30-ipc-half-formed')
    expect(Array.isArray(saved.slides), 'slides must be a list whatever was sent').toBe(true)
    expect(Array.isArray(saved.tags)).toBe(true)
    expect(saved, 'unknown fields must not be carried into the library').not.toHaveProperty('nope')

    const snapshot = await invoke<{ items: Array<{ id: string }> }>(h.page, 'library:snapshot')
    expect(snapshot.items.some((item) => item.id === saved.id)).toBe(true)

    // Leave the library as it was found — other specs read the same fixtures.
    await invoke(h.page, 'library:deleteItem', saved.id)
    await invoke(h.page, 'library:purgeDeleted', saved.id)
    const cleaned = await invoke<{ items: Array<{ id: string }> }>(h.page, 'library:snapshot')
    expect(cleaned.items.some((item) => item.id === saved.id)).toBe(false)
  })

  test('settings:setSecret refuses a provider that does not exist', async () => {
    // Otherwise a typo writes a key into secrets.json under a name nothing will
    // ever read, and the operator sees "not configured" forever.
    let message = ''
    await raw('settings:setSecret', '30-ipc-not-a-provider', 'sk-nope').catch((err: Error) => {
      message = err.message
    })
    expect(message).toMatch(/unknown ai provider/i)

    let clearMessage = ''
    await raw('settings:clearSecret', '30-ipc-not-a-provider').catch((err: Error) => {
      clearMessage = err.message
    })
    expect(clearMessage).toMatch(/unknown ai provider/i)
  })

  test('settings:patch keeps every value the right type', async () => {
    // sanitize() exists so that a value "this build no longer accepts ... would
    // otherwise start the app in a state no control can produce" never lands.
    // It clamps numbers and repairs enums; booleans and object shapes are the
    // gap. display.timer.show is not cosmetic — program.ts copies it straight
    // into the state the audience window and the LAN displays read, and
    // doc:restore feeds whatever a backup file holds through the same patch.
    const before = await invoke<Settings>(h.page, 'settings:get')
    expect(typeof before.display.timer.show).toBe('boolean')

    // Collected rather than asserted one by one, so a failure names everything
    // that got through instead of stopping at the first.
    const wrong: string[] = []

    await invoke(h.page, 'settings:patch', { display: { timer: { show: 'yes' } } })
    const patched = await invoke<Settings>(h.page, 'settings:get')
    if (typeof patched.display.timer.show !== 'boolean') {
      wrong.push(`display.timer.show is ${JSON.stringify(patched.display.timer.show)}, not a boolean`)
    }

    // program.ts copies that flag into the state the audience window reads.
    await invoke(h.page, 'program:clear')
    const program = await invoke<ProgramState>(h.page, 'program:state')
    if (typeof program.showTimer !== 'boolean') {
      wrong.push(`program state showTimer is ${JSON.stringify(program.showTimer)}, not a boolean`)
    }

    await invoke(h.page, 'settings:patch', { ui: '30-ipc-not-an-object' })
    const replaced = await invoke<Settings>(h.page, 'settings:get')
    if (typeof replaced.ui !== 'object' || replaced.ui === null) {
      wrong.push(`the whole ui section is ${JSON.stringify(replaced.ui)}, not an object`)
    }

    // Put the profile back before asserting, so a failure here does not change
    // what every later test in this file is running against.
    await invoke(h.page, 'settings:patch', { ui: before.ui, display: { timer: before.display.timer } })

    expect(wrong, 'values settings:patch accepted at the wrong type').toEqual([])
  })

  test('program:show keeps what is on screen when it is handed rubbish', async () => {
    // show() assigns state.content before it validates anything, so a malformed
    // payload clears the audience content inside the main process and then
    // throws before publish() can tell anyone. Every renderer keeps showing the
    // old slide while main believes nothing is live.
    await invoke(h.page, 'program:show', { type: 'message', text: '30-ipc-live-content' })
    const live = await invoke<ProgramState>(h.page, 'program:state')
    expect(JSON.stringify(live.content)).toContain('30-ipc-live-content')

    let rejected = false
    await invoke(h.page, 'program:show', null).catch(() => {
      rejected = true
    })
    expect(rejected, 'a null payload must be refused').toBe(true)

    const after = await invoke<ProgramState>(h.page, 'program:state')
    expect(
      JSON.stringify(after.content),
      'a refused call must not clear what the audience is being shown'
    ).toContain('30-ipc-live-content')

    await invoke(h.page, 'program:clear')
  })
})

/* ------------------------------------------------------------------ sweep */

/**
 * Arguments that are wrong for the key, chosen so the call can do no harm.
 *
 * The default is a single `null`. Anything overridden here is overridden
 * because plain `null` would put an OS dialog on screen (every `paths`
 * argument falls back to a picker when it is empty) or reach a real service.
 */
const HOSTILE: Partial<Record<ApiKey, unknown[]>> = {
  'app:openExternal': ['30-ipc not a url'],
  'app:showItemInFolder': [absent('nope')],
  'settings:import': [absent('not-a-settings-file.json')],
  'settings:setSecret': ['30-ipc-not-a-provider', 'x'],
  'settings:clearSecret': ['30-ipc-not-a-provider'],
  'doc:export': ['30-ipc-not-a-kind', ['30-ipc-nope']],
  'doc:readTextFile': [absent('nope.txt')],
  'media:import': [[absent('nope.png')]],
  'bible:importFile': [[absent('nope.zip')]],
  'bible:install': ['30-ipc-not-a-translation'],
  // A closed port, so the catalog fetch fails fast instead of hitting the real one.
  'bible:catalog': ['http://127.0.0.1:9/30-ipc-no-catalog'],
  'transcribe:start': ['30-ipc-not-a-mode'],
  'transcribe:installLocalModel': ['30-ipc-not-a-model'],
  'transcribe:exportSession': ['30-ipc-nope', '30-ipc-not-a-format'],
  'recorder:writeChunk': ['30-ipc-not-a-track', null],
  'timer:sessionFromPlaylist': ['30-ipc-nope'],
  'ai:models': ['30-ipc-not-a-provider'],
  'ai:testProvider': ['30-ipc-not-a-provider'],
  'ai:cancel': ['30-ipc-not-a-signal']
}

/** Keys the sweep never calls, with the reason it would be irresponsible to. */
const NEVER_CALLED: Partial<Record<ApiKey, string>> = {
  'app:quit': 'ends the session under test',
  'app:relaunch': 'ends the session under test',
  'window:close': 'closes the operator window, ending the session',
  'app:openPath': 'a path that is not there leaves an OS modal up and the invoke pending — see the finding',
  'account:signIn': 'starts a device-code flow against the live gateway and leaves a poll timer running',
  'account:openWorkspace': "launches the operator's browser whatever it is passed",
  'recorder:openFolder': 'opens a file-manager window on the operator desktop',
  'transcribe:chooseLocalEngine':
    'opens a modal file picker for the whisper.cpp program and waits for the operator to answer it',
  'propresenter:pickWorkspace':
    'opens a modal folder picker for the ProPresenter workspace and waits for the operator to answer it',
  'transcribe:installLocalEngine':
    'downloads the whisper.cpp release archive from GitHub — a sweep is not a reason to pull megabytes',
  'transcribe:setupModel':
    'downloads the speech model Local mode would run, over a gigabyte for NVIDIA’s pair — spec 86 drives the automatic install',
  'stream:installEncoder': 'downloads the stream encoder (about 30 MB) from GitHub — specs 109 and 112 drive it',
  'stream:visionFiles': 'downloads the person detector (4.6 MB) the first time — spec 112 drives it'
}

interface Outcome {
  state: 'resolved' | 'rejected' | 'pending'
  message: string
}

/** Call `key` with rubbish, bounded inside the page so nothing here can hang. */
async function hostile(key: ApiKey, ms: number): Promise<Outcome> {
  const args = HOSTILE[key] ?? [null]
  return h.page.evaluate(
    async ([k, a, limit]) => {
      const api = (
        window as unknown as { autosermon: Record<string, (...x: unknown[]) => Promise<unknown>> }
      ).autosermon
      const call = api[k as string](...(a as unknown[])).then(
        () => ({ state: 'resolved', message: '' }),
        (err: unknown) => ({
          state: 'rejected',
          message: String((err as { message?: string })?.message ?? err ?? '')
        })
      )
      const late = new Promise<{ state: string; message: string }>((resolve) =>
        setTimeout(() => resolve({ state: 'pending', message: '' }), limit as number)
      )
      return Promise.race([call, late])
    },
    [key, args, ms] as const
  ) as Promise<Outcome>
}

const domainOf = (key: ApiKey): string => key.slice(0, key.indexOf(':'))
const DOMAINS = [...new Set(API_KEYS.map(domainOf))]
/** Domains whose keys legitimately reach the network before they can answer. */
const SLOW = new Set(['bible', 'ai', 'server', 'account'])

test.describe('no key can take the main process down', () => {
  for (const domain of DOMAINS) {
    test(`${domain}: every key answers a hostile call and leaves main alive`, async () => {
      const keys = API_KEYS.filter((key) => domainOf(key) === domain && !NEVER_CALLED[key])
      const budget = SLOW.has(domain) ? 25_000 : 12_000
      const problems: string[] = []

      for (const key of keys) {
        let outcome: Outcome
        try {
          outcome = await hostile(key, budget)
        } catch (err) {
          // The page itself stopped answering, which is the worst outcome there is.
          problems.push(`${key}: the renderer died — ${(err as Error).message}`)
          break
        }

        if (outcome.state === 'pending') {
          problems.push(`${key}: never settled within ${budget}ms`)
          continue
        }
        if (outcome.state !== 'rejected') continue

        // A refusal is a fine answer; a refusal the operator cannot read is not.
        if (outcome.message.trim().length === 0) {
          problems.push(`${key}: rejected with an empty message`)
        }
        if (/No handler registered/i.test(outcome.message)) {
          problems.push(`${key}: no handler is registered for it`)
        }
      }

      expect(problems, `${domain} keys that misbehaved`).toEqual([])

      // Whatever the domain did to itself, the process still has to answer.
      const info = await invoke<{ version: string }>(h.page, 'app:info')
      expect(info.version, `main stopped answering after the ${domain} sweep`).toBeTruthy()
    })
  }

  test('the sweep left no crash in the main log', async () => {
    // main/index.ts logs uncaughtException / unhandledRejection. Anything the
    // router let escape lands there even when the process survives it.
    const info = await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')
    await h.page.waitForTimeout(800)
    const log = readFileSync(info.paths.logFile, 'utf8')
    const crashes = log.split('\n').filter((line) => line.includes('uncaughtException'))
    expect(crashes, 'the IPC surface must not throw outside the router').toEqual([])
  })
})
