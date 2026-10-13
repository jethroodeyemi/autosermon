/**
 * Every hotkey setting, wired end to end.
 *
 * The settings page lets an operator rebind or switch off each of sixteen
 * shortcuts, and until now only one of them — slide search — was ever proved
 * to follow its setting. A binding the runtime ignores does not fail loudly:
 * the key an operator chose does nothing on a Sunday, or the one they switched
 * off still clears the screens. So for each one: the default chord does what
 * it says, a new chord does it and the old one no longer does, and a disabled
 * one does nothing at all.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { silentWav } from './audio-fixture'
import type { ProgramState, RecorderStatus, Schedule, ServiceItem, Settings, TimerState } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const store = <T>(path: string): Promise<T> => storeState<T>(h.page, path)
/** The slide index of what is live, when a deck slide is. */
const liveIndex = async (): Promise<number | undefined> =>
  ((await program()).content as { slideIndex?: number } | null)?.slideIndex
const setStore = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(
    ([name, a]) => {
      const s = (window as unknown as { __STORE__: { getState: () => Record<string, (...x: unknown[]) => unknown> } }).__STORE__.getState()
      void s[name as string](...(a as unknown[]))
    },
    [fn, args] as const
  )

/** Playwright's name for a chord as the app writes it. */
const keysFor = (chord: string): string =>
  chord
    .split('+')
    .map((part) => (part === 'Mod' ? 'ControlOrMeta' : part === ',' ? 'Comma' : part.length === 1 ? part.toLowerCase() : part))
    .join('+')

let deck: ServiceItem
let backdropId = ''
let trackId = ''

interface Case {
  name: keyof Settings['hotkeys']
  /** A chord no other hotkey uses, to rebind it to. */
  alternative: string
  /** Puts the app where the hotkey has something to act on. */
  setup: () => Promise<void>
  /** What the hotkey changes. */
  read: () => Promise<unknown>
  /** Leaves the app as the next case expects it. */
  after?: () => Promise<void>
}

const liveMessage = async (): Promise<void> => {
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:show', { type: 'message', text: 'hotkey test' })
}

const CASES: Case[] = [
  { name: 'toggleAutoTrigger', alternative: 'Shift+Alt+Q', setup: async () => undefined, read: () => store<boolean>('autoLive') },
  {
    name: 'toggleTranscription',
    alternative: 'Shift+Alt+W',
    setup: async () => {
      await invoke(h.page, 'transcribe:stop').catch(() => undefined)
      await expect.poll(async () => (await store<{ state: string }>('transcription')).state, { timeout: 8000 }).toBe('idle')
    },
    read: async () => (await store<{ state: string }>('transcription')).state === 'idle',
    after: async () => {
      await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    }
  },
  {
    name: 'toggleRecording',
    alternative: 'Shift+Alt+H',
    setup: async () => {
      await invoke(h.page, 'recorder:stop', 'both').catch(() => undefined)
      await expect
        .poll(async () => (await store<RecorderStatus>('recorder')).audio.state, { timeout: 8000 })
        .toBe('idle')
    },
    read: async () => {
      const r = await store<RecorderStatus>('recorder')
      return r.audio.state === 'recording' || r.video.state === 'recording'
    },
    after: async () => {
      await invoke(h.page, 'recorder:stop', 'both').catch(() => undefined)
    }
  },
  { name: 'clearOutput', alternative: 'Shift+Alt+E', setup: liveMessage, read: async () => (await program()).content === null },
  { name: 'clearSlideLayer', alternative: 'Shift+Alt+R', setup: liveMessage, read: async () => (await program()).content === null },
  {
    name: 'clearMediaLayer',
    alternative: 'Shift+Alt+T',
    setup: async () => {
      await invoke(h.page, 'program:showMedia', { type: 'image', value: '', assetId: backdropId, fit: 'cover' })
    },
    read: async () => (await program()).media === null
  },
  /*
   * The props and messages layers, each cleared on its own. Shipped samples
   * are what goes up, so the case needs nothing made for it.
   */
  {
    name: 'clearPropsLayer',
    alternative: 'Shift+Alt+J',
    setup: async () => {
      await invoke(h.page, 'program:showProp', 'prop-corner-text')
    },
    read: async () => ((await program()).props ?? []).length === 0
  },
  {
    name: 'clearMessagesLayer',
    alternative: 'Shift+Alt+K',
    setup: async () => {
      await invoke(h.page, 'program:showMessage', 'msg-announcement')
    },
    read: async () => ((await program()).messages ?? []).length === 0
  },
  /*
   * The video input beneath the media and the audio layer above the
   * messages (12 Oct). The input needs no camera to go up: a screen that
   * cannot open it shows black.
   */
  {
    name: 'clearVideoInputLayer',
    alternative: 'Shift+Alt+L',
    setup: async () => {
      await invoke(h.page, 'program:showVideoInput', 'hotkeys-input')
    },
    read: async () => (await program()).videoInput === null
  },
  {
    name: 'clearAudioLayer',
    alternative: 'Shift+Alt+Z',
    setup: async () => {
      await invoke(h.page, 'program:playAudio', trackId)
    },
    read: async () => (await program()).audio === null
  },
  {
    name: 'blackout',
    alternative: 'Shift+Alt+Y',
    setup: async () => {
      await invoke(h.page, 'program:blackout', false)
    },
    read: async () => (await program()).blackout,
    after: async () => {
      await invoke(h.page, 'program:blackout', false)
    }
  },
  {
    name: 'stageGoNext',
    alternative: 'Shift+Alt+U',
    setup: async () => {
      const snap = (await invoke(h.page, 'library:snapshot')) as { schedules: Schedule[] }
      await invoke(h.page, 'timer:startSession', snap.schedules[0].sessions[0].id)
    },
    read: async () => (await store<TimerState>('timer')).currentSessionId,
    after: async () => {
      await invoke(h.page, 'timer:pause')
    }
  },
  {
    name: 'toggleStageTimer',
    alternative: 'Shift+Alt+I',
    setup: async () => {
      await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 600 })
      await invoke(h.page, 'timer:reset')
      await invoke(h.page, 'timer:pause')
    },
    read: async () => (await store<TimerState>('timer')).running,
    after: async () => {
      await invoke(h.page, 'timer:pause')
    }
  },
  {
    name: 'quickTimer',
    alternative: 'Shift+Alt+O',
    setup: async () => {
      await goTo(h.page, 'service')
    },
    read: () => store<boolean>('quickTimerOpen'),
    after: async () => {
      await h.page.keyboard.press('Escape')
    }
  },
  {
    name: 'quickImport',
    alternative: 'Shift+Alt+P',
    setup: async () => undefined,
    read: () => store<boolean>('quickImportOpen'),
    after: async () => {
      await h.page.keyboard.press('Escape')
    }
  },
  {
    name: 'slideSearch',
    alternative: 'Shift+Alt+A',
    setup: async () => undefined,
    read: () => store<boolean>('searchOpen'),
    after: async () => {
      await h.page.keyboard.press('Escape')
    }
  },
  {
    name: 'openAssistant',
    alternative: 'Shift+Alt+S',
    setup: async () => undefined,
    read: () => store<boolean>('assistantOpen'),
    after: async () => {
      await h.page.keyboard.press('Escape')
    }
  },
  {
    name: 'openSettings',
    alternative: 'Shift+Alt+D',
    setup: async () => {
      await goTo(h.page, 'service')
    },
    read: () => store<string>('screen'),
    after: async () => {
      await goTo(h.page, 'service')
    }
  },
  {
    name: 'nextSlide',
    alternative: 'Shift+Alt+F',
    setup: async () => {
      await goTo(h.page, 'service')
      await setStore('setActiveItem', deck.id)
      await setStore('goLiveSlide', deck.id, 0)
      await expect.poll(async () => (await liveIndex()), { timeout: 5000 }).toBe(0)
    },
    read: async () => (await liveIndex())
  },
  {
    name: 'prevSlide',
    alternative: 'Shift+Alt+G',
    setup: async () => {
      await goTo(h.page, 'service')
      await setStore('setActiveItem', deck.id)
      await setStore('goLiveSlide', deck.id, 1)
      await expect.poll(async () => (await liveIndex()), { timeout: 5000 }).toBe(1)
    },
    read: async () => (await liveIndex())
  }
]

test.beforeAll(async () => {
  h = await launch({ fakeAudio: true })
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url } })
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-hotkeys-'))
  const file = join(dir, 'hotkeys-backdrop.png')
  writeFileSync(file, Buffer.concat([PNG, Buffer.from('80')]))
  const [asset] = await invoke<Array<{ id: string }>>(h.page, 'media:import', [file])
  backdropId = asset.id
  const track = join(dir, 'hotkeys-track.wav')
  writeFileSync(track, silentWav(30))
  trackId = (await invoke<Array<{ id: string }>>(h.page, 'media:import', [track]))[0].id
  await invoke(h.page, 'settings:patch', {
    inputs: { video: [{ id: 'hotkeys-input', name: 'Hotkeys camera', device: 'No such camera', resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false }], audio: [] }
  })
  const slide = (text: string): unknown => ({
    id: `slide-${text}-${Date.now()}`,
    kind: 'text',
    title: text,
    background: { type: 'solid', value: '#000000' },
    layers: [],
    transition: { kind: 'none', duration: 0 }
  })
  deck = await invoke<ServiceItem>(h.page, 'library:saveItem', {
    id: `hotkeys-deck-${Date.now()}`,
    kind: 'presentation',
    name: 'Hotkeys deck',
    color: '#8b9cf5',
    slides: [slide('one'), slide('two'), slide('three')],
    tags: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

const bindings = async (): Promise<Settings['hotkeys']> => (await store<Settings>('settings')).hotkeys
const bind = async (name: keyof Settings['hotkeys'], key: string, enabled: boolean): Promise<void> => {
  const all = await bindings()
  await invoke(h.page, 'settings:patch', { hotkeys: { ...all, [name]: { key, enabled } } })
  await expect.poll(async () => (await bindings())[name]).toEqual({ key, enabled })
}

/** Presses, and says whether what the case reads changed. */
const pressChanges = async (c: Case, keys: string): Promise<boolean> => {
  await c.setup()
  await h.page.waitForTimeout(250)
  const before = JSON.stringify(await c.read())
  // Nothing focused that swallows keys: a hotkey is ignored while the operator is typing.
  await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
  await h.page.keyboard.press(keys)
  try {
    await expect.poll(async () => JSON.stringify(await c.read()), { timeout: 2500 }).not.toBe(before)
    return true
  } catch {
    return false
  } finally {
    await c.after?.()
  }
}

for (const c of CASES) {
  test.describe(`hotkey ${c.name}`, () => {
    test('the default chord does what it says', async () => {
      const original = (await bindings())[c.name]
      expect(original.enabled, `${c.name} ships enabled`).toBe(true)
      expect(await pressChanges(c, keysFor(original.key)), `${original.key} did nothing`).toBe(true)
    })

    test('a new chord takes over, and the old one stops', async () => {
      const original = (await bindings())[c.name]
      await bind(c.name, c.alternative, true)
      try {
        expect(await pressChanges(c, keysFor(original.key)), `${original.key} still fired after rebinding`).toBe(false)
        expect(await pressChanges(c, keysFor(c.alternative)), `${c.alternative} did not fire`).toBe(true)
      } finally {
        await bind(c.name, original.key, original.enabled)
      }
    })

    test('switched off, it does nothing', async () => {
      const original = (await bindings())[c.name]
      await bind(c.name, c.alternative, false)
      try {
        expect(await pressChanges(c, keysFor(c.alternative)), `${c.alternative} fired while switched off`).toBe(false)
      } finally {
        await bind(c.name, original.key, original.enabled)
      }
    })
  })
}
