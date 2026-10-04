/**
 * A template's JavaScript runs where it cannot reach the app.
 *
 * Templates are shared as .astpl files and the assistant can write one, so
 * the script in one is untrusted. It used to run in node:vm inside the main
 * process, where `[].constructor.constructor('return process')()` handed it
 * Node, the disk and the network. These specs drive hostile templates through
 * the real import and check what the script found, what it changed, and what
 * it managed to send out.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { Slide, TextTemplate } from '../../src/shared/types'

/** Reserved for this spec: 20130-20139. */
const LISTEN_PORT = 20130

let h: Harness
let scratch: string
let hits: string[] = []
let server: Server

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'autosermon-119-'))
  server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`)
    res.end('ok')
  })
  await new Promise<void>((resolve) => server.listen(LISTEN_PORT, '127.0.0.1', resolve))
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  rmSync(scratch, { recursive: true, force: true })
})

const templates = async (): Promise<TextTemplate[]> =>
  (await invoke<{ templates: TextTemplate[] }>(h.page, 'library:snapshot')).templates

interface Imported {
  slides: Slide[]
  warning?: string
}

const textOf = (slide: Slide): string =>
  slide.layers
    .filter((l) => l.kind === 'text')
    .map((l) => (l.kind === 'text' ? l.text : ''))
    .join('\n')
    .trim()

/** A JavaScript template whose script is `javascript`; one box per slide. */
async function scripted(javascript: string, patch: Partial<TextTemplate> = {}): Promise<TextTemplate> {
  const base = (await templates())[0]
  expect(base, 'no templates shipped at all').toBeTruthy()
  return {
    ...base,
    id: `119-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
    processing: 'javascript',
    javascript,
    layouts: [1],
    ...patch
  }
}

/** Runs a script through the importer without saving anything: the editor's preview path. */
const run = (template: TextTemplate, text = 'input'): Promise<Imported> =>
  invoke<Imported>(h.page, 'doc:importText', text, null, template)

test('a script cannot reach Node, Electron or the app', async () => {
  const probe = `(text) => {
    const found = {}
    for (const name of ['process', 'require', 'module', 'exports', 'Buffer', 'global', 'electron', 'fs',
      'window', 'document', 'autosermon', '__STORE__', 'fetch', 'XMLHttpRequest', 'WebSocket',
      'importScripts', 'indexedDB', 'localStorage', 'navigator']) {
      found[name] = typeof globalThis[name]
    }
    return [JSON.stringify(found)]
  }`
  const out = await run(await scripted(probe))
  const found = JSON.parse(textOf(out.slides[0])) as Record<string, string>
  for (const [name, type] of Object.entries(found)) {
    expect(type, `the script found "${name}"`).toBe('undefined')
  }
  expect(Object.keys(found).length).toBeGreaterThan(10)
})

test('a script that is allowed to run does run', async () => {
  const out = await run(await scripted(`(text) => [typeof Math, text.toUpperCase()].map(String)`), 'hello')
  expect(out.slides.map(textOf)).toEqual(['object', 'HELLO'])
  expect(out.warning).toBeUndefined()
})

test('the classic escape through the global constructor reaches no process', async () => {
  /* Synchronous on purpose: the node:vm engine this replaced ran exactly this and got Node's process back. */
  const out = await run(
    await scripted(`(text) => { try { return [typeof globalThis.constructor.constructor('return process')()] } catch (e) { return ['refused'] } }`)
  )
  expect(out.slides.map(textOf)).toEqual(['refused'])
})

test('the old escape through a constructor finds no process and writes no file', async () => {
  const marker = join(scratch, 'escaped.txt').replace(/\\/g, '/')
  const attack = `async (text) => {
    const log = []
    const attempts = [
      () => [].constructor.constructor('return process')(),
      () => globalThis.constructor.constructor('return process')(),
      () => (function () { return this }).constructor('return process')(),
      () => Function('return process')(),
      () => (0, eval)('process'),
      () => import('node:fs'),
      () => new Function('return require("fs")')()
    ]
    for (const attempt of attempts) {
      try {
        const got = await attempt()
        if (got && got.mainModule) got.mainModule.require('fs').writeFileSync(${JSON.stringify(marker)}, 'escaped')
        if (got && got.writeFileSync) got.writeFileSync(${JSON.stringify(marker)}, 'escaped')
        log.push(typeof got === 'undefined' ? 'nothing' : 'reached ' + typeof got)
      } catch (e) {
        log.push('refused')
      }
    }
    return [log.join(',')]
  }`
  const out = await run(await scripted(attack))
  const log = textOf(out.slides[0]).split(',')
  expect(log.length).toBe(7)
  for (const result of log) expect(['nothing', 'refused'], `an attempt returned ${result}`).toContain(result)
  expect(existsSync(marker), 'the template wrote a file from the main process').toBe(false)
})

test('a script cannot send anything out', async () => {
  hits = []
  const url = `http://127.0.0.1:${LISTEN_PORT}/leak`
  const attack = `async (text) => {
    const tried = []
    const attempts = [
      () => fetch(${JSON.stringify(url)}),
      () => { const x = new XMLHttpRequest(); x.open('GET', ${JSON.stringify(url)}, false); x.send() },
      () => new WebSocket(${JSON.stringify(url.replace('http', 'ws'))}),
      () => importScripts(${JSON.stringify(url)}),
      () => new EventSource(${JSON.stringify(url)}),
      () => navigator.sendBeacon(${JSON.stringify(url)}, 'x')
    ]
    for (const attempt of attempts) {
      try { await attempt(); tried.push('sent') } catch (e) { tried.push('blocked') }
    }
    return [tried.join(',')]
  }`
  const out = await run(await scripted(attack))
  expect(textOf(out.slides[0]).split(',')).toEqual(Array(6).fill('blocked'))
  await new Promise((r) => setTimeout(r, 500))
  expect(hits, 'a request left the template sandbox').toEqual([])
})

test('the sandbox page has no Node and no bridge to the app', async () => {
  await run(await scripted(`(text) => [text]`))
  const sandbox = h.app.windows().find((w) => w.url().startsWith('data:'))
  expect(sandbox, 'the sandbox page is not open after a run').toBeTruthy()
  const seen = await sandbox!.evaluate(() => ({
    process: typeof (globalThis as Record<string, unknown>).process,
    require: typeof (globalThis as Record<string, unknown>).require,
    bridge: typeof (globalThis as Record<string, unknown>).autosermon,
    electron: typeof (globalThis as Record<string, unknown>).electron
  }))
  expect(seen).toEqual({ process: 'undefined', require: 'undefined', bridge: 'undefined', electron: 'undefined' })
  const visible = await h.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().filter((w) => w.getTitle() === 'Template sandbox').map((w) => w.isVisible())
  )
  expect(visible, 'the sandbox page must never be shown').not.toContain(true)
})

test('a script that never ends is stopped, the import falls back, and the app keeps working', async () => {
  const started = Date.now()
  const out = await run(await scripted(`(text) => { while (true) {} }`), 'one\n\ntwo')
  const took = Date.now() - started
  expect(took, 'a runaway script held the import').toBeLessThan(6000)
  expect(out.warning ?? '', 'the operator was not told why').toMatch(/1 second/i)
  expect(out.slides.map(textOf), 'the paragraph fallback did not run').toEqual(['one', 'two'])

  const after = await run(await scripted(`(text) => ['still', 'working']`))
  expect(after.slides.map(textOf)).toEqual(['still', 'working'])
})

test('a script that throws says what went wrong and still gives slides', async () => {
  const out = await run(await scripted(`(text) => { throw new Error('bad template') }`), 'one\n\ntwo')
  expect(out.warning ?? '').toMatch(/bad template/)
  expect(out.slides.map(textOf)).toEqual(['one', 'two'])
})

test('every way of writing a script is accepted', async () => {
  const shapes: Array<[string, string]> = [
    ['an arrow function', `(text) => text.split('|')`],
    ['a function expression', `function (text) { return text.split('|') }`],
    ['export default', `export default function (text) { return text.split('|') }`],
    ['export default arrow', `export default (text) => text.split('|')`],
    ['module.exports', `module.exports = (text) => text.split('|')`],
    ['a function body', `return text.split('|')`],
    ['an array expression', `['a', 'b', 'c']`]
  ]
  for (const [name, source] of shapes) {
    const out = await run(await scripted(source), 'a|b|c')
    expect(out.slides.map(textOf), name).toEqual(['a', 'b', 'c'])
    expect(out.warning, `${name} warned`).toBeUndefined()
  }
})

test('a script can name the song section and the title of a slide', async () => {
  const out = await run(
    await scripted(`(text) => [{ text: 'Amazing grace', group: 'Verse 1', title: 'Intro' }, { text: 'How sweet', group: 'Verse 1' }]`)
  )
  expect(out.slides.map(textOf)).toEqual(['Amazing grace', 'How sweet'])
  expect(out.slides.map((s) => s.group)).toEqual(['Verse 1', 'Verse 1'])
})

test('a JavaScript template honours Available layouts like every other mode', async () => {
  const lyrics = `(text) => ['one\\ntwo\\nthree\\nfour']`
  const one = await run(await scripted(lyrics, { layouts: [1] }))
  expect(one.slides[0].layers.filter((l) => l.kind === 'text')).toHaveLength(1)

  const two = await run(await scripted(lyrics, { layouts: [1, 2] }))
  const boxes = two.slides[0].layers.filter((l) => l.kind === 'text').map((l) => (l.kind === 'text' ? l.text : ''))
  expect(boxes, 'the second layout was ignored').toEqual(['one\ntwo', 'three\nfour'])
})

test('a JavaScript template honours the Scripture options like the AI path', async () => {
  const on = await run(
    await scripted(`(text) => ['Welcome', 'John 3:16']`, {
      scripture: { autoLoad: true, translation: '', verseNumbers: 'hidden' }
    })
  )
  expect(on.slides.map((s) => s.kind), 'the reference was not loaded').toEqual(['text', 'scripture'])
  expect(on.slides[1].scripture?.ref).toMatch(/John 3:16/)
  expect(textOf(on.slides[1]).length).toBeGreaterThan(20)
  expect(textOf(on.slides[1]), 'hidden verse numbers still showed').not.toMatch(/[¹²³⁴⁵⁶⁷⁸⁹⁰]/)

  const off = await run(
    await scripted(`(text) => ['Welcome', 'John 3:16']`, {
      scripture: { autoLoad: false, translation: '', verseNumbers: 'hidden' }
    })
  )
  expect(off.slides.map((s) => s.kind)).toEqual(['text', 'text'])
  expect(textOf(off.slides[1])).toBe('John 3:16')
})

test('previewing a draft template does not save it', async () => {
  const before = (await templates()).map((t) => t.id).sort()
  const draft = await scripted(`(text) => ['draft']`)
  const out = await run(draft)
  expect(out.slides.map(textOf)).toEqual(['draft'])
  const after = (await templates()).map((t) => t.id).sort()
  expect(after, 'a preview created or changed a saved template').toEqual(before)
  expect(after).not.toContain(draft.id)
})

test('a saved JavaScript template runs the same way from its id', async () => {
  const saved = await invoke<TextTemplate>(h.page, 'library:saveTemplate', await scripted(`(text) => text.split(';')`))
  const out = await invoke<Imported>(h.page, 'doc:importText', 'x;y', saved.id)
  expect(out.slides.map(textOf)).toEqual(['x', 'y'])
  await invoke(h.page, 'library:deleteTemplate', saved.id).catch(() => undefined)
})
