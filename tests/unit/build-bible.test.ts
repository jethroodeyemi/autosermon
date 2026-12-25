/**
 * The KJV an installer carries is one text, whatever the day's downloads do.
 *
 * scripts/build-bible.mjs fetches it for every build. When GitHub refused half
 * the books, it took another edition in their place: these run the script
 * against a server of their own, with books refused and words changed.
 */
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { KJV_SHA256, textHash } = createRequire(import.meta.url)('../../scripts/kjv-text.cjs') as {
  KJV_SHA256: string
  textHash: (verses: unknown) => string
}

const SCRIPT = resolve('scripts/build-bible.mjs')
/** Git-ignored: `npm run bible` puts it there, and every build runs that. */
const KJV = resolve('resources/bibles/KJV.json')

interface Verse {
  b: number
  c: number
  v: number
  t: string
}

/** The books as github.com/aruljohn/Bible-kjv has them, one file each. */
const bookFiles = (): Map<string, string> => {
  const { books, verses } = JSON.parse(readFileSync(KJV, 'utf8')) as { books: Array<{ index: number; name: string }>; verses: Verse[] }
  return new Map(
    books.map(({ index, name }) => {
      const chapters = new Map<number, Array<{ verse: string; text: string }>>()
      for (const { b, c, v, t } of verses) {
        if (b === index) chapters.set(c, [...(chapters.get(c) ?? []), { verse: String(v), text: t }])
      }
      return [
        `${name.replace(/\s+/g, '')}.json`,
        JSON.stringify({ book: name, chapters: [...chapters].map(([chapter, list]) => ({ chapter: String(chapter), verses: list })) })
      ]
    })
  )
}

describe('the KJV of a build', () => {
  let server: Server
  let base = ''
  let right = new Map<string, string>()
  let files = new Map<string, string>()
  /** How many more times each book is refused. */
  let refused = new Map<string, number>()
  /** Whether every other book waits until Genesis has been given up. */
  let late = false
  let asked: string[] = []
  let dir = ''
  let file = ''

  const timesAsked = (book: string): number => asked.filter((path) => path.endsWith(`/${book}`)).length

  beforeAll(async () => {
    right = bookFiles()
    server = createServer((req, res) => {
      const path = decodeURIComponent(req.url ?? '')
      asked.push(path)
      const name = path.split('/').at(-1) ?? ''
      const left = refused.get(name) ?? 0
      if (left > 0) {
        refused.set(name, left - 1)
        res.writeHead(503).end()
        return
      }
      if (!late) {
        res.end(files.get(name))
        return
      }
      const waiting = setInterval(() => {
        if (timesAsked('Genesis.json') < 10) return
        clearInterval(waiting)
        setTimeout(() => res.end(files.get(name)), 100)
      }, 5)
    })
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise((closed) => server.close(closed)))
  beforeEach(() => {
    files = new Map(right)
    refused = new Map()
    late = false
    asked = []
    dir = mkdtempSync(join(tmpdir(), 'autosermon-build-bible-'))
    file = join(dir, 'KJV.json')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const build = (...args: string[]): Promise<{ code: number; said: string }> =>
    new Promise((done) => {
      execFile(
        process.execPath,
        [SCRIPT, '--hosts', `${base}/one,${base}/two`, '--wait', '1', '--out', dir, ...args],
        (err, stdout, stderr) => done({ code: err ? Number(err.code) : 0, said: stdout + stderr })
      )
    })
  const isRight = (): boolean => textHash(JSON.parse(readFileSync(file, 'utf8')).verses) === KJV_SHA256

  it('is whole when books are refused at first, asked for from the other host too', async () => {
    refused = new Map([['Genesis.json', 5], ['Jude.json', 1], ['SongofSolomon.json', 2]])
    expect((await build()).code).toBe(0)
    expect(isRight()).toBe(true)
    expect(asked.filter((path) => path.endsWith('/Genesis.json'))).toEqual(
      ['one', 'two', 'one', 'two', 'one', 'two'].map((host) => `/${host}/Genesis.json`)
    )
  })

  it('stops the build when one book never comes', async () => {
    refused = new Map([['Jude.json', Infinity]])
    const { code, said } = await build()
    expect(code).toBe(1)
    expect(said).toContain('Jude.json could not be downloaded (HTTP 503')
    expect(existsSync(file)).toBe(false)
  })

  it('asks for no more once a book has failed', async () => {
    refused = new Map([['Genesis.json', Infinity]])
    late = true
    expect((await build()).code).toBe(1)
    // The six asked for together, and none of the sixty after them.
    expect(new Set(asked.map((path) => path.split('/').at(-1))).size).toBe(6)
  })

  it.each([
    ['a word is not the same', (text: string) => text.replace('In the beginning', 'At the beginning')],
    ['a verse is missing', (text: string) => text.replace(/,\{"verse":"31"[^}]*\}/, '')],
    ['a psalm’s title is in its verse', (text: string) => text.replace('In the beginning', 'A Psalm of David. In the beginning')]
  ])('stops the build when %s', async (_name, change) => {
    const changed = change(right.get('Genesis.json') ?? '')
    expect(changed).not.toBe(right.get('Genesis.json'))
    files.set('Genesis.json', changed)
    const { code, said } = await build()
    expect(code).toBe(1)
    expect(said).toContain('the KJV downloaded is not the text the app carries')
    expect(existsSync(file)).toBe(false)
  })

  it('is downloaded again when the file there is another text, and left when it is this one', async () => {
    writeFileSync(file, JSON.stringify({ verses: [{ b: 1, c: 1, v: 1, t: 'At the start' }] }))
    expect((await build('--if-missing')).code).toBe(0)
    expect(isRight()).toBe(true)
    asked = []
    expect((await build('--if-missing')).code).toBe(0)
    expect(asked).toEqual([])
  })
})
