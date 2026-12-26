/**
 * A service in another language: its Bible's own book names in the chapter
 * browser, the browse list, the detected verses and on the screen, whichever
 * way the verse is asked for.
 *
 * And, with recordings to hand, the same from sound through the multilingual
 * speech pair, in real time (a measurement, skipped without them):
 *
 *   SPEECH="es=<16 kHz mono f32 file>=<Bible .json>,pt=…"  SECONDS=60
 */
import { expect, test } from '@playwright/test'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { devModels, invoke, launch, type Harness } from './helpers'
import type { Detection, ProgramState, SearchResult } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const bible = (id: string, verses: Array<{ b: number; c: number; v: number; t: string }>): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'spec190-')), `${id}.json`)
  // No language in the file: its words say what it is.
  writeFileSync(file, JSON.stringify({ translation: { id, name: id }, verses }))
  return file
}

const SPANISH = [
  { b: 43, c: 3, v: 16, t: 'Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.' },
  { b: 43, c: 3, v: 17, t: 'Porque no envió Dios a su Hijo al mundo para que condene al mundo, mas para que el mundo sea salvo por él.' },
  { b: 45, c: 8, v: 28, t: 'Y sabemos que a los que a Dios aman, todas las cosas les ayudan a bien, es a saber, a los que conforme al propósito son llamados.' }
]
const KOREAN = [
  { b: 43, c: 3, v: 16, t: '하나님이 세상을 이처럼 사랑하사 독생자를 주셨으니 이는 저를 믿는 자마다 멸망치 않고 영생을 얻게 하려 하심이니라' },
  { b: 43, c: 3, v: 17, t: '하나님이 그 아들을 세상에 보내신 것은 세상을 심판하려 하심이 아니요 저로 말미암아 세상이 구원을 받게 하려 하심이라' }
]

let h: Harness

test.beforeAll(async () => {
  test.setTimeout(120_000)
  h = await launch()
  await invoke(h.page, 'bible:importFile', [bible('RVX', SPANISH)])
  await invoke(h.page, 'bible:importFile', [bible('KRX', KOREAN)])
})
test.afterAll(async () => h?.close())

const use = async (translation: string, language: string): Promise<void> => {
  await invoke(h.page, 'settings:patch', { transcription: { language } })
  await h.page.evaluate(
    (id) => (window as unknown as { __STORE__: { getState: () => { setTranslation: (t: string) => Promise<void> } } }).__STORE__.getState().setTranslation(id),
    translation
  )
}

test('a Spanish Bible names its books in Spanish, typed and browsed', async () => {
  await use('RVX', 'es')
  const { page } = h
  await page.evaluate(() => {
    const st = (window as unknown as { __STORE__: { getState: () => { setScreen: (s: string) => void; setVerseTab: (t: string) => void } } }).__STORE__.getState()
    st.setScreen('verses')
    st.setVerseTab('bible')
  })
  const box = page.getByLabel('Bible reference').first()
  await box.fill('Juan 3:16')
  await box.press('Enter')
  await expect(page.locator('article').filter({ hasText: 'Porque de tal manera' })).toContainText('Juan 3:16')
  await expect(box).toHaveValue(/^Juan 3/)
  await page.getByRole('button', { name: /Browse Bible/ }).click()
  await expect(page.getByRole('button', { name: /^Romanos/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // And up it goes, named in Spanish.
  await page.locator('article').filter({ hasText: 'Porque de tal manera' }).click()
  await expect.poll(async () => (await invoke<ProgramState>(page, 'program:state')).content?.type).toBe('scripture')
  const words = await h.page.evaluate(() => document.body.innerText)
  expect(words).toContain('Juan 3:16')
  expect(words).not.toContain('John 3:16')
})

test('Spanish preaching finds its verses, said and quoted', async () => {
  const cited = await invoke<Detection[]>(h.page, 'transcribe:detect', 'Abran sus Biblias en Juan capítulo tres, versículo dieciséis.')
  expect(cited.map((d) => `${d.ref} ${d.verses[0]?.localBook}`)).toEqual(['John 3:16 Juan'])
  expect(cited[0]!.sourceText).not.toMatch(/John/)
  const quoted = await invoke<Detection[]>(h.page, 'transcribe:detect', 'sabemos que a los que a Dios aman todas las cosas les ayudan a bien')
  expect(quoted.map((d) => d.ref)).toContain('Romans 8:28')
  const found = await invoke<SearchResult[]>(h.page, 'bible:search', { text: 'hijo unigenito', mode: 'offline', translation: 'RVX', threshold: 50, limit: 5 })
  expect(found[0]?.verse.ref).toBe('John 3:16')
})

test('and so does Korean', async () => {
  await use('KRX', 'ko')
  const cited = await invoke<Detection[]>(h.page, 'transcribe:detect', '요한복음 3장 16절 말씀을 보겠습니다')
  expect(cited.map((d) => `${d.ref} ${d.verses[0]?.localBook}`)).toEqual(['John 3:16 요한복음'])
  const box = h.page.getByLabel('Bible reference').first()
  await box.fill('요한복음 3:17')
  await box.press('Enter')
  await expect(h.page.locator('article').filter({ hasText: '심판하려' })).toContainText('요한복음 3:17')
  await use('KJV', 'en')
})

const SPEECH = (process.env.SPEECH ?? '').split(',').filter(Boolean).map((s) => s.split('=') as [string, string, string?])
const SECONDS = Number(process.env.SECONDS ?? '60')
/** A verse put up by hand before the recording plays, for one whose reader never says the chapter: "John 3:1". */
const OPENED = process.env.OPENED ?? ''

for (const [language, sound, file] of SPEECH) {
  test(`${language}, from ${basename(sound)}, in real time`, async () => {
    test.setTimeout((SECONDS + 200) * 1000)
    test.skip(!existsSync(sound), 'no such recording')
    const models = join(h.userData, 'models')
    mkdirSync(models, { recursive: true })
    // The folder NVIDIA's models are in and, for a language neither hears, Whisper's engine and its model.
    const folders = ['nvidia', 'bin'].filter((name) => existsSync(join(devModels(), name)))
    for (const name of folders) if (!existsSync(join(models, name))) symlinkSync(join(devModels(), name), join(models, name), 'junction')
    const whisper = 'ggml-small.bin'
    if (existsSync(join(devModels(), whisper)) && !existsSync(join(models, whisper))) linkSync(join(devModels(), whisper), join(models, whisper))
    try {
      // English is there to compare with, over the King James the app comes with.
      const id = file ? `B${language.toUpperCase().replace('-', '')}` : 'KJV'
      if (file) {
        const raw = JSON.parse(readFileSync(file, 'utf8')) as { books: Array<{ nr: number; chapters: Array<{ chapter: number; verses: Array<{ verse: number; text: string }> }> }> }
        await invoke(h.page, 'bible:importFile', [bible(id, raw.books.flatMap((b) => b.chapters.flatMap((c) => c.verses.map((v) => ({ b: b.nr, c: c.chapter, v: v.verse, t: v.text.trim() })))))])
      }
      await use(id, language)
      await invoke(h.page, 'settings:patch', { transcription: { mode: 'local', localModel: 'nvidia-nemotron-parakeet', microphoneId: 'none' } })
      // The app's own New session: what went up in the last language is forgotten, so the same chapter can go up again.
      await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } } }).__STORE__.getState().newTranscriptSession())
      await invoke(h.page, 'program:clear', { which: 'content' }).catch(() => undefined)
      if (OPENED) {
        await h.page.evaluate(() => {
          const st = (window as unknown as { __STORE__: { getState: () => { setScreen: (s: string) => void; setVerseTab: (t: string) => void } } }).__STORE__.getState()
          st.setScreen('verses')
          st.setVerseTab('bible')
        })
        const box = h.page.getByLabel('Bible reference').first()
        await box.fill(OPENED)
        await box.press('Enter')
        await h.page.waitForTimeout(800)
        await h.page.locator('article').first().click()
        await expect.poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).content?.type).toBe('scripture')
      }
      await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } }).__STORE__.getState().setAutoLive(true))
      await invoke(h.page, 'transcribe:start', 'local')
      const f32 = readFileSync(sound)
      const samples = new Float32Array(f32.buffer.slice(f32.byteOffset, f32.byteOffset + f32.length - (f32.length % 4))).subarray(0, SECONDS * 16_000)
      const pcm = Int16Array.from(samples, (x) => Math.max(-32768, Math.min(32767, x * 32767)))
      await h.page.evaluate(
        async ({ samples: all, rate }) => {
          const api = (window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }).autosermon
          const w = window as unknown as { __UP__: string[]; __OFF__?: () => void; __STORE__: { subscribe: (f: (s: { program: { content: { type: string; ref: string } | null } }) => void) => () => void } }
          const t0 = performance.now()
          w.__UP__ = []
          let was = ''
          w.__OFF__?.()
          w.__OFF__ = w.__STORE__.subscribe((s) => {
            const c = s.program.content
            const now = c?.type === 'scripture' ? c.ref : ''
            if (now !== was) w.__UP__.push(`${((performance.now() - t0) / 1000).toFixed(1)}s ${now || '-'}`)
            was = now
          })
          const step = rate / 4
          for (let at = 0; at < all.length; at += step) {
            await api['transcribe:pushAudio'](Int16Array.from(all.slice(at, at + step)).buffer, false)
            const wait = t0 + ((at + step) / rate) * 1000 - performance.now()
            if (wait > 0) await new Promise((r) => setTimeout(r, wait))
          }
        },
        { samples: Array.from(pcm), rate: 16_000 }
      )
      await h.page.waitForTimeout(4000)
      await invoke(h.page, 'transcribe:stop')
      const said = await h.page.evaluate(() => {
        const w = window as unknown as { __UP__: string[]; __STORE__: { getState: () => { transcript: Array<{ text: string }>; detections: Array<{ ref: string; confidence: number; kind: string; sourceText: string }> } } }
        const st = w.__STORE__.getState()
        return { lines: st.transcript.map((l) => l.text), found: st.detections.map((d) => `${d.ref} ${d.kind} ${Math.round(d.confidence)} “${d.sourceText.slice(0, 60)}”`).reverse(), up: w.__UP__ }
      })
      console.log(`\n=== ${language} ===\n${said.lines.join('\n')}\n-- found\n${said.found.join('\n')}\n-- on the screens\n${said.up.join(' | ')}`)
      expect(said.lines.join('').length).toBeGreaterThan(20)
    } finally {
      // The links, before the profile they are in is deleted.
      await h.page.waitForTimeout(1500)
      for (const name of folders) unlinkSync(join(models, name))
    }
  })
}
