/**
 * Stage screens in the main process: who a screen faces, the stage message,
 * the layout each stage screen is on, the slide that comes next, and the
 * stage layouts the library keeps.
 *
 * Settings are a file an operator can edit and the IPC is reachable from the
 * LAN, so every way in is fed junk as well as the real thing.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings, defaultStageLayouts, defaultTextStyle } from '@shared/defaults'
import type { Output, ProgramState, ServiceItem, Slide, StageLayout, Verse } from '@shared/types'

vi.mock('electron', () => {
  const display = {
    id: 1,
    label: 'Screen',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    internal: true
  }
  return {
    app: { getPath: () => '', getVersion: () => '0.0.0' },
    dialog: {},
    shell: {},
    nativeImage: {},
    BrowserWindow: class {},
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const { default: program } = await import('../../src/main/services/program')
const { default: library } = await import('../../src/main/services/library')

type Screens = NonNullable<ServiceContext['services']['program']>
type Handler = (...args: unknown[]) => unknown

const slide = (id: string): Slide => ({
  id,
  kind: 'text',
  background: { type: 'none', value: '' },
  layers: [
    {
      id: `${id}-t`,
      kind: 'text',
      name: 'Body',
      rect: { x: 0, y: 0, w: 1920, h: 1080 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      text: id,
      style: defaultTextStyle(),
      highlights: [],
      linkedKey: null
    }
  ],
  transition: { kind: 'none', duration: 0 }
})

const song: ServiceItem = {
  id: 'song',
  name: 'Amazing Grace',
  kind: 'song',
  color: '#fff',
  themeId: null,
  arrangement: null,
  folderId: null,
  tags: [],
  slides: [slide('v1'), slide('v2'), slide('v3')],
  createdAt: 0,
  updatedAt: 0
}

/** The program service on settings holding these outputs, with a library that knows the song. */
const startProgram = (
  outputs: unknown[],
  extra: Record<string, unknown> = {},
  tweak?: (settings: ReturnType<typeof defaultSettings>) => void
): { screens: Screens; call: (key: string, ...args: unknown[]) => unknown; patches: unknown[] } => {
  const handlers = new Map<string, Handler>()
  const settings = defaultSettings()
  settings.display.outputs = outputs as Output[]
  tweak?.(settings)
  const patches: unknown[] = []
  const services: Record<string, unknown> = {
    library: { getItem: (id: string) => (id === song.id ? song : undefined) },
    ...extra
  }
  program.register({
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: Handler) => handlers.set(key, fn),
    emit: () => undefined,
    toast: () => undefined,
    patchSettings: async (patch: unknown) => {
      patches.push(patch)
      return settings
    },
    services
  } as unknown as ServiceContext)
  return {
    screens: services.program as Screens,
    call: (key, ...args) => {
      const fn = handlers.get(key)
      if (!fn) throw new Error(`no handler for ${key}`)
      return fn(...args)
    },
    patches
  }
}

const placeholder = (over: Record<string, unknown>): Record<string, unknown> => ({
  name: 'Placeholder',
  windowed: true,
  enabled: true,
  ...over
})

describe('who a screen faces', () => {
  it('reads a screen saved before stage screens as an audience screen, and junk the same way', () => {
    const { screens } = startProgram([
      placeholder({ id: 'old' }),
      placeholder({ id: 'stage', role: 'stage', stageLayoutId: 'stage-words' }),
      placeholder({ id: 'junk', role: 'sideways', stageLayoutId: 42 }),
      placeholder({ id: 'empty', role: null, stageLayoutId: '' })
    ])
    const byId = new Map(screens.state().outputs.map((o) => [o.id, o]))
    expect(byId.get('old')).toMatchObject({ role: 'audience', stageLayoutId: null })
    expect(byId.get('stage')).toMatchObject({ role: 'stage', stageLayoutId: 'stage-words' })
    expect(byId.get('junk')).toMatchObject({ role: 'audience', stageLayoutId: null })
    expect(byId.get('empty')).toMatchObject({ role: 'audience', stageLayoutId: null })
    // A monitor that gets an output of its own starts as an audience screen.
    const made = screens.state().outputs.filter((o) => !o.windowed)
    expect(made.length).toBeGreaterThan(0)
    for (const o of made) expect(o).toMatchObject({ role: 'audience', stageLayoutId: null })
  })

  it('takes a role from an edit only when it is one, and saves it', async () => {
    const { screens, call, patches } = startProgram([placeholder({ id: 'a' })])
    await call('program:updateOutput', 'a', { role: 'stage', stageLayoutId: 'stage-countdown' })
    expect(screens.state().outputs.find((o) => o.id === 'a')).toMatchObject({
      role: 'stage',
      stageLayoutId: 'stage-countdown'
    })
    // Saved with the screens (the live look is saved too, after them).
    const saved = patches.filter((p) => JSON.stringify(p).includes('"outputs"')).at(-1)
    expect(JSON.stringify(saved)).toContain('"role":"stage"')
    await call('program:updateOutput', 'a', { role: 'banana', stageLayoutId: 7 })
    expect(screens.state().outputs.find((o) => o.id === 'a')).toMatchObject({ role: 'audience', stageLayoutId: null })
  })
})

describe('the stage message', () => {
  it('goes up trimmed, is replaced, and comes down with null or nothing', () => {
    const { screens, call } = startProgram([placeholder({ id: 'a' })])
    screens.setStageMessage('  Time up  ')
    expect(screens.state().stageMessage).toMatchObject({ text: 'Time up' })
    expect(typeof screens.state().stageMessage?.at).toBe('number')
    void call('program:stageMessage', 'Wrap up')
    expect(screens.state().stageMessage?.text).toBe('Wrap up')
    void call('program:stageMessage', '   ')
    expect(screens.state().stageMessage).toBeNull()
    screens.setStageMessage('Again')
    void call('program:stageMessage', null)
    expect(screens.state().stageMessage).toBeNull()
    void call('program:stageMessage', { text: 'not words' })
    expect(screens.state().stageMessage).toBeNull()
  })

  it('keeps a page of text to a message’s length', () => {
    const { screens } = startProgram([placeholder({ id: 'a' })])
    screens.setStageMessage('x'.repeat(2000))
    expect(screens.state().stageMessage?.text).toHaveLength(500)
    screens.setStageMessage(null)
  })

  it('stays up through Clear all and a blackout', () => {
    const { screens } = startProgram([placeholder({ id: 'a' })])
    screens.setStageMessage('Two minutes')
    screens.clearAll()
    screens.blackout(true)
    expect(screens.state().stageMessage?.text).toBe('Two minutes')
    screens.blackout(false)
    screens.setStageMessage(null)
  })
})

describe('switching stage layouts', () => {
  it('switches one stage screen by id, or every stage screen at once, and saves it', async () => {
    const { screens, call, patches } = startProgram([
      placeholder({ id: 's1', role: 'stage' }),
      placeholder({ id: 's2', role: 'stage', stageLayoutId: 'stage-words' }),
      placeholder({ id: 'aud' })
    ])
    const layoutOf = (id: string): string | null | undefined =>
      screens.state().outputs.find((o) => o.id === id)?.stageLayoutId
    const before = patches.length

    screens.setStageLayout('s1', 'stage-pictures')
    expect(layoutOf('s1')).toBe('stage-pictures')
    expect(layoutOf('s2')).toBe('stage-words')
    expect(patches.length).toBeGreaterThan(before)

    await call('program:stageLayout', null, 'stage-countdown')
    expect(layoutOf('s1')).toBe('stage-countdown')
    expect(layoutOf('s2')).toBe('stage-countdown')
    // An audience screen is not a stage screen, so "every stage screen" leaves it alone.
    expect(layoutOf('aud')).toBeNull()

    const saved = patches.length
    await call('program:stageLayout', 's1', '')
    await call('program:stageLayout', 's1', 42)
    expect(layoutOf('s1')).toBe('stage-countdown')
    expect(patches.length).toBe(saved)
  })
})

describe('the next slide on the program', () => {
  it('is the next slide of the item that is up, and nothing at its end or for a verse', () => {
    const { screens } = startProgram([placeholder({ id: 'a' })])
    screens.show({ type: 'slide', itemId: 'song', slideIndex: 0, slide: song.slides[0]! })
    expect(screens.state().next).toMatchObject({ itemId: 'song', slideIndex: 1, slide: { id: 'v2' } })
    screens.show({ type: 'slide', itemId: 'song', slideIndex: 2, slide: song.slides[2]! })
    expect(screens.state().next).toBeNull()
    screens.show({ type: 'slide', itemId: 'not-in-the-library', slideIndex: 0, slide: slide('x') })
    expect(screens.state().next).toBeNull()
    screens.show({ type: 'slide', itemId: 'song', slideIndex: 1, slide: song.slides[1]! })
    const after = screens.state().next
    expect(after?.type === 'slide' ? after.slide.id : null).toBe('v3')
    screens.show({ type: 'message', text: 'Welcome' })
    expect(screens.state().next).toBeNull()
    screens.clearAll()
    expect(screens.state().next).toBeNull()
  })

  it('is the next verse for a verse, given by the Bible without waiting for it to be read in', async () => {
    const john = (verse: number): Verse => ({
      ref: `John 3:${verse}`,
      bookIndex: 43,
      book: 'John',
      chapter: 3,
      verse,
      text: `John 3:${verse} words`,
      translation: 'KJV'
    })
    // Not in memory at first: the program is told "not yet" and reads it in the background.
    let resident = false
    let warmed = 0
    const asked: Array<{ chapter: number; verse: number }> = []
    const bible = {
      isLicensed: () => false,
      verseAfter: (_translation: string, at: { bookIndex: number; chapter: number; verse: number }) => {
        asked.push({ chapter: at.chapter, verse: at.verse })
        return resident ? john(at.verse + 1) : undefined
      },
      warm: async () => {
        warmed += 1
        resident = true
        return true
      }
    }
    const published: Array<ProgramState['next']> = []
    const { screens } = startProgram([placeholder({ id: 'a' })], {
      bible,
      server: { broadcast: (_channel: string, state: ProgramState) => published.push(state.next) }
    })
    screens.show({ type: 'scripture', ref: 'John 3:16-17', translation: 'KJV', verses: [john(16), john(17)] })
    // A passage goes up a verse at a time, the passage kept as the reading it belongs to.
    expect(screens.state().content).toMatchObject({ ref: 'John 3:16', verses: [{ verse: 16 }], reading: { chapter: 3, verse: 16, endVerse: 17 } })
    // The publish did not wait: nothing yet, and the translation is being read in.
    expect(screens.state().next).toBeNull()
    expect(warmed).toBe(1)
    expect(asked.at(-1)).toEqual({ chapter: 3, verse: 16 })
    // Then the screens are given the verse after it, without anything else happening.
    await vi.waitFor(() => expect(screens.state().next).toMatchObject({ type: 'scripture', ref: 'John 3:17' }))
    expect(published.at(-1)).toMatchObject({ type: 'scripture', translation: 'KJV', verses: [{ verse: 17 }] })
    // A note has none.
    screens.show({ type: 'note', note: { id: 'n', type: 'point', text: 'Pray' } as never })
    expect(screens.state().next).toBeNull()
    screens.clearAll()
  })

  it('is the verse after the range for a passage shown whole, with a verse at a time off', async () => {
    const john = (verse: number): Verse => ({
      ref: `John 3:${verse}`,
      bookIndex: 43,
      book: 'John',
      chapter: 3,
      verse,
      text: `John 3:${verse} words`,
      translation: 'KJV'
    })
    const bible = { isLicensed: () => false, verseAfter: (_t: string, at: { verse: number }) => john(at.verse + 1), warm: async () => true }
    const { screens } = startProgram([placeholder({ id: 'a' })], { bible }, (s) => {
      s.bible.general.followReading = false
    })
    screens.show({ type: 'scripture', ref: 'John 3:16-17', translation: 'KJV', verses: [john(16), john(17)] })
    expect(screens.state().content).toMatchObject({ ref: 'John 3:16-17', verses: [{ verse: 16 }, { verse: 17 }] })
    expect(screens.state().content).not.toHaveProperty('reading')
    expect(screens.state().next).toMatchObject({ type: 'scripture', ref: 'John 3:18' })
    screens.clearAll()
  })
})

/* -------------------------------------------------------- the library */

let dir = ''

const startLibrary = async (): Promise<{ call: (key: string, ...args: unknown[]) => Promise<unknown> }> => {
  const handlers = new Map<string, Handler>()
  const settings = defaultSettings()
  await library.register({
    paths: { library: dir },
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: Handler) => handlers.set(key, fn),
    emit: () => undefined,
    toast: () => undefined,
    patchSettings: async () => settings,
    services: {}
  } as unknown as ServiceContext)
  return {
    call: async (key, ...args) => {
      const fn = handlers.get(key)
      if (!fn) throw new Error(`no handler for ${key}`)
      return fn(...args)
    }
  }
}

const stageLayoutsOf = async (lib: { call: (key: string) => Promise<unknown> }): Promise<StageLayout[]> =>
  ((await lib.call('library:snapshot')) as { stageLayouts: StageLayout[] }).stageLayouts

const SHIPPED = defaultStageLayouts().map((l) => l.id)
const file = (): string => join(dir, 'stage-layouts.json')

describe('stage layouts in the library', () => {
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-stage-'))
  })
  afterAll(async () => {
    await library.dispose?.()
    rmSync(dir, { recursive: true, force: true })
  })

  it('gives a new library the shipped layouts, and writes them with a version', async () => {
    const lib = await startLibrary()
    const layouts = await stageLayoutsOf(lib)
    expect(layouts.map((l) => l.id)).toEqual(SHIPPED)
    expect(layouts.every((l) => l.system === true)).toBe(true)
    await library.dispose?.()
    const written = JSON.parse(readFileSync(file(), 'utf8')) as { version: number; records: StageLayout[] }
    expect(written.version).toBe(1)
    expect(written.records.map((l) => l.id)).toEqual(SHIPPED)
  })

  it('saves a church’s own layout, cleaned, and reads it back after a restart', async () => {
    let lib = await startLibrary()
    const saved = (await lib.call('library:saveStageLayout', {
      id: 'mine',
      name: 'Band',
      background: '#101010',
      // A new layout cannot make itself undeletable.
      system: true,
      objects: [
        { id: 'words', kind: 'current-text', rect: { x: 10, y: 10, w: 900, h: 400 }, style: {}, visible: true },
        { id: 'odd', kind: 'teleprompter', rect: { x: 0, y: 0, w: 10, h: 10 } },
        { id: 'label', kind: 'text', text: 'Band', rect: { x: 0, y: 900, w: 400, h: 100 }, visible: false }
      ],
      createdAt: 5,
      updatedAt: 5
    })) as StageLayout
    expect(saved.system).toBeUndefined()
    expect(saved.objects.map((o) => o.id)).toEqual(['words', 'label'])
    expect(saved.createdAt).toBe(5)
    expect(saved.updatedAt).toBeGreaterThan(5)
    await library.dispose?.()

    lib = await startLibrary()
    const back = (await stageLayoutsOf(lib)).find((l) => l.id === 'mine')
    expect(back).toMatchObject({ name: 'Band', background: '#101010' })
    expect(back?.objects.map((o) => [o.kind, o.visible, o.text ?? null])).toEqual([
      ['current-text', true, null],
      ['text', false, 'Band']
    ])
    expect((await stageLayoutsOf(lib)).map((l) => l.id)).toEqual([...SHIPPED, 'mine'])
  })

  it('keeps an Output object’s screen and name tag through a save and a restart', async () => {
    let lib = await startLibrary()
    await lib.call('library:saveStageLayout', {
      id: 'multiview',
      name: 'Multiview',
      background: '#000000',
      objects: [
        { id: 'left', kind: 'output', outputId: 'main', rect: { x: 0, y: 270, w: 960, h: 540 }, visible: true },
        { id: 'right', kind: 'output', outputId: 'stage', caption: false, rect: { x: 960, y: 270, w: 960, h: 540 }, visible: true }
      ],
      createdAt: 1,
      updatedAt: 1
    })
    await library.dispose?.()
    lib = await startLibrary()
    const back = (await stageLayoutsOf(lib)).find((l) => l.id === 'multiview')
    expect(back?.objects.map((o) => [o.kind, o.outputId, o.caption ?? null])).toEqual([
      ['output', 'main', null],
      ['output', 'stage', false]
    ])
    await lib.call('library:deleteStageLayout', 'multiview')
  })

  it('keeps a shipped layout shipped through an edit; deleted, it stays deleted, and the last one stays', async () => {
    let lib = await startLibrary()
    const words = (await stageLayoutsOf(lib)).find((l) => l.id === 'stage-words')!
    const edited = (await lib.call('library:saveStageLayout', { ...words, system: false, background: '#202020' })) as StageLayout
    expect(edited.system).toBe(true)
    expect(edited.background).toBe('#202020')

    // A church sets the app up as it likes: a shipped layout goes, and is not added back at the next launch.
    await lib.call('library:deleteStageLayout', 'stage-words')
    expect((await stageLayoutsOf(lib)).some((l) => l.id === 'stage-words')).toBe(false)
    await library.dispose?.()
    expect((JSON.parse(readFileSync(file(), 'utf8')) as { removed?: string[] }).removed).toEqual(['stage-words'])
    lib = await startLibrary()
    expect((await stageLayoutsOf(lib)).some((l) => l.id === 'stage-words'), 'a deleted shipped layout came back').toBe(false)

    // But a stage screen always has one to fall back to.
    const rest = await stageLayoutsOf(lib)
    for (const l of rest.slice(1)) await lib.call('library:deleteStageLayout', l.id)
    await expect(lib.call('library:deleteStageLayout', rest[0]!.id)).rejects.toThrow(/At least one layout/)

    // Saved again, they are the church's again: the rest of this file has them back.
    for (const l of [edited, ...rest.slice(1)]) await lib.call('library:saveStageLayout', l)
    await library.dispose?.()
    expect((JSON.parse(readFileSync(file(), 'utf8')) as { removed?: string[] }).removed).toBeUndefined()
    lib = await startLibrary()
  })

  it('duplicates as a church’s own copy with new ids, and deletes that', async () => {
    const lib = await startLibrary()
    const copy = (await lib.call('library:duplicateStageLayout', 'stage-current-next')) as StageLayout
    const source = (await stageLayoutsOf(lib)).find((l) => l.id === 'stage-current-next')!
    expect(copy.id).not.toBe(source.id)
    expect(copy.name).toBe('Current & next copy')
    expect(copy.system).toBeUndefined()
    expect(copy.objects.map((o) => o.kind)).toEqual(source.objects.map((o) => o.kind))
    expect(copy.objects.some((o) => source.objects.some((s) => s.id === o.id))).toBe(false)
    await lib.call('library:deleteStageLayout', copy.id)
    expect((await stageLayoutsOf(lib)).some((l) => l.id === copy.id)).toBe(false)
    await expect(lib.call('library:duplicateStageLayout', 'nope')).rejects.toThrow()
    // Junk ids are nothing to delete.
    await lib.call('library:deleteStageLayout', 42)
  })

  it('gives a library from before stage screens the shipped layouts', async () => {
    await library.dispose?.()
    unlinkSync(file())
    expect(existsSync(file())).toBe(false)
    const lib = await startLibrary()
    expect((await stageLayoutsOf(lib)).map((l) => l.id)).toEqual(SHIPPED)
  })

  it('adds a shipped layout a library is missing, leaving the church’s own and its edits', async () => {
    await library.dispose?.()
    const edited = { ...defaultStageLayouts()[0]!, background: '#333333' }
    const own = { id: 'own', name: 'Own', background: '#000000', objects: [], createdAt: 1, updatedAt: 1 }
    writeFileSync(file(), JSON.stringify({ version: 1, records: [own, edited] }))
    const lib = await startLibrary()
    const layouts = await stageLayoutsOf(lib)
    expect(layouts.map((l) => l.id)).toEqual(['own', SHIPPED[0], ...SHIPPED.slice(1)])
    expect(layouts.find((l) => l.id === SHIPPED[0])?.background).toBe('#333333')
  })
})
