/**
 * The default translation follows the language of the sermon (bible/index.ts
 * followLanguage): to one that is here, else to the free one, downloaded, and
 * never over one the church picked itself.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getAppPath: () => tmpdir(), isPackaged: false }, dialog: {}, shell: {}, safeStorage: {} }))

import bible from '../../src/main/services/bible'
import { setHeardLanguage } from '../../src/main/services/bible/spoken'
import { defaultSettings } from '../../src/shared/defaults'
import type { ServiceContext } from '../../src/main/context'
import type { Settings } from '../../src/shared/types'

type Patch = { bible?: Partial<Settings['bible']>; transcription?: Partial<Settings['transcription']>; ui?: Partial<Settings['ui']> }

let root = ''
let settings: Settings
let listeners: Array<(s: Settings) => void>
let toasts: string[]
let asked: string[]
/** What the internet answers: a Bible of a thousand verses, or nothing. */
let online = true
let answered: Promise<void> = Promise.resolve()

const thousandVerses = (word: string): string =>
  JSON.stringify({ books: [{ name: 'Psalms', chapters: Array.from({ length: 50 }, (_, c) => ({ chapter: c + 1, verses: Array.from({ length: 21 }, (_v, v) => ({ verse: v + 1, text: `${word} ${c + 1} ${v + 1}` })) })) }] })

const patch = async (p: Patch): Promise<void> => {
  settings = { ...settings, bible: { ...settings.bible, ...p.bible }, transcription: { ...settings.transcription, ...p.transcription }, ui: { ...settings.ui, ...p.ui } }
  for (const l of [...listeners]) l(settings)
}
const say = (language: string): Promise<void> => patch({ transcription: { language } })
const pick = (defaultTranslation: string): Promise<void> => patch({ bible: { defaultTranslation } })
/** Past the moment a language is left to settle, and whatever that begins. */
const settled = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(2_100)
}
const now = (): string => `${settings.bible.defaultTranslation} ${settings.bible.language}`
const installed = (): string[] => bibles().map((t) => t.id).sort()
const bibles = (): Array<{ id: string; language: string }> => ctx.services.bible!.installed()

let ctx: ServiceContext

const start = async (): Promise<void> => {
  listeners = []
  ctx = {
    paths: { bibles: join(root, 'bibles'), userData: root, resources: root, root },
    settings: () => settings,
    patchSettings: patch,
    onSettingsChanged: (l: (s: Settings) => void) => {
      listeners.push(l)
      return () => void (listeners = listeners.filter((x) => x !== l))
    },
    handle: () => undefined,
    emit: () => undefined,
    toast: (_level: string, message: string) => void toasts.push(message),
    services: {}
  } as unknown as ServiceContext
  await bible.register(ctx)
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  root = mkdtempSync(join(tmpdir(), 'follows-'))
  mkdirSync(join(root, 'bibles'))
  settings = defaultSettings()
  settings.bible = { ...settings.bible, defaultTranslation: 'KJV', language: 'en', paraphrase: { ...settings.bible.paraphrase, enabled: false } }
  settings.transcription = { ...settings.transcription, language: 'en' }
  toasts = []
  asked = []
  online = true
  answered = Promise.resolve()
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(String(url).split('/').pop()!)
    await answered
    if (!online) throw new Error('offline')
    return new Response(thousandVerses('verso'))
  })
  await start()
})
afterEach(async () => {
  bible.dispose?.()
  setHeardLanguage('en')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  rmSync(root, { recursive: true, force: true })
})

describe('the default translation, as the sermon is put in another language', () => {
  it('becomes the free one in it, downloaded', async () => {
    expect(now()).toBe('KJV en')
    await say('es')
    // A list gone through with the arrow keys downloads nothing on the way.
    expect(asked).toEqual([])
    await settled()
    await vi.waitFor(() => expect(now()).toBe('RV1909 es'))
    expect(asked).toEqual(['SpaRV.json'])
    expect(installed()).toEqual(['KJV', 'RV1909'])
  })

  it('becomes one that is here, and nothing is downloaded', async () => {
    await say('es')
    await settled()
    await vi.waitFor(() => expect(now()).toBe('RV1909 es'))
    await say('en')
    await settled()
    await vi.waitFor(() => expect(now()).toBe('KJV en'))
    asked = []
    await say('es')
    await settled()
    await vi.waitFor(() => expect(now()).toBe('RV1909 es'))
    expect(asked).toEqual([])
  })

  it('stays what the church picks after', async () => {
    await say('es')
    await settled()
    await vi.waitFor(() => expect(now()).toBe('RV1909 es'))
    await pick('KJV')
    await settled()
    ctx.services.bible!.warmParaphrase()
    await settled()
    expect(now()).toBe('KJV es')
  })

  it('stays what the church picks before the language has settled', async () => {
    await say('es')
    await pick('OTHER')
    await settled()
    expect(now()).toBe('OTHER es')
    expect(asked).toEqual([])
  })

  it('is the last language’s, chosen while another’s was downloading', async () => {
    let answer = (): void => undefined
    answered = new Promise((done) => (answer = done))
    await say('es')
    await settled()
    await vi.waitFor(() => expect(asked).toEqual(['SpaRV.json']))
    await say('fr')
    await settled()
    answer()
    await vi.waitFor(() => expect(now()).toBe('LSG fr'))
    expect(installed()).toEqual(['KJV', 'LSG', 'RV1909'])
  })

  it('stays what it was where no download comes, and is tried again at the next Start', async () => {
    online = false
    await say('es')
    await settled()
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    await settled()
    expect(now()).toBe('KJV en')
    online = true
    ctx.services.bible!.warmParaphrase()
    await vi.waitFor(() => expect(now()).toBe('RV1909 es'))
  })

  it('stays what it was in a language with no free Bible, and is not looked for again', async () => {
    await say('id')
    await settled()
    await vi.waitFor(() => expect(now()).toBe('KJV id'))
    expect(asked).toEqual([])
  })
})
