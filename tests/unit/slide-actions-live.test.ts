/**
 * Slide actions through the program service: when they run and when they do
 * not.
 *
 * They run when a slide is sent live — the operator's window, the LAN API's
 * /output/slide, Next from the remote, a voice command, the director, a
 * session trigger — and the screens get the slide and everything its actions
 * did as one change. They do not run for a sync peer mirroring another desk
 * (they ran there, and what they did arrives with its state), for the app
 * renewing its hold on the slide that is up, or for a show the screens refuse.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { MediaAsset, Message, MessageTheme, Output, ProgramContent, Prop, ServiceItem, Settings, Slide } from '../../src/shared/types'
import { defaultSettings } from '@shared/defaults'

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
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const { default: program } = await import('../../src/main/services/program')
const { SyncManager } = await import('../../src/main/services/server/sync')
const { createHttpApp } = await import('../../src/main/services/server/http')

type Screens = NonNullable<ServiceContext['services']['program']>
type Handlers = Record<string, (...args: unknown[]) => Promise<unknown>>

const bare = (id: string): Slide => ({
  id,
  kind: 'text',
  background: { type: 'none', value: '' },
  layers: [],
  transition: { kind: 'fade', duration: 220 }
})

const props: Prop[] = [
  { id: 'prop-a', name: 'Lower third', slide: bare('pa'), createdAt: 0, updatedAt: 0 },
  { id: 'prop-b', name: 'Welcome', slide: bare('pb'), createdAt: 0, updatedAt: 0 }
]
const message: Message = {
  id: 'msg-1',
  name: 'Nursery',
  text: 'Parents of {name}',
  themeId: null,
  dismiss: 'manual',
  values: { name: 'Ada' },
  createdAt: 0,
  updatedAt: 0
}
const theme: MessageTheme = { id: 'theme-1', name: 'Banner', slide: bare('mt'), textLayerId: null, createdAt: 0, updatedAt: 0 }
const asset: MediaAsset = { id: 'asset-1', name: 'Sunrise', kind: 'image', file: 'sunrise.png', mime: 'image/png', size: 1, tags: [], createdAt: 0 }

const timer = {
  state: vi.fn(),
  startSession: vi.fn(),
  currentSessionName: () => null,
  scheduleId: () => null,
  start: vi.fn(),
  pause: vi.fn(),
  reset: vi.fn(),
  next: vi.fn(),
  hasSession: (id: string) => id === 'sess-1'
}

let screens: Screens
let handlers: Handlers = {}
let published = 0
const toast = vi.fn()
let settings: Settings
const patchSettings = vi.fn(async (_patch: unknown) => settings)

const start = (): Screens => {
  const services: Record<string, unknown> = {
    library: {
      getProp: (id: string) => props.find((p) => p.id === id),
      getMessage: (id: string) => (id === message.id ? message : undefined),
      messageThemeFor: () => theme,
      getItem: () => undefined
    },
    media: { get: (id: string) => (id === asset.id ? asset : undefined) },
    timer
  }
  settings = defaultSettings()
  handlers = {}
  program.register({
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => Promise<unknown>) => {
      handlers[key] = fn
    },
    emit: (event: { type: string }) => {
      if (event.type === 'program:state') published += 1
    },
    toast,
    patchSettings,
    services
  } as unknown as ServiceContext)
  return services.program as Screens
}

const live = (actions: unknown[], id = 's1', slideIndex = 0): ProgramContent =>
  ({ type: 'slide', itemId: 'item-1', slideIndex, slide: { ...bare(id), actions } }) as ProgramContent

const upProps = (): string[] => screens.state().props.map((p) => p.id)

beforeEach(() => {
  screens = start()
  screens.clearAll()
  screens.setStageMessage(null)
  screens.releaseHold()
  vi.clearAllMocks()
  published = 0
})

describe('a slide sent live', () => {
  it('runs Clear all before the slide, and the rest after it, as one change on the screens', () => {
    screens.showProp(props[0])
    screens.showMedia({ type: 'solid', value: '#123456' })
    screens.setStageMessage(null)
    published = 0

    const shown = screens.show(
      live([
        { id: 'm', kind: 'media', assetId: 'asset-1' },
        { id: 'c', kind: 'clear', target: 'all' },
        { id: 'p', kind: 'prop', propId: 'prop-b', show: true },
        { id: 'g', kind: 'message', messageId: 'msg-1', show: true },
        { id: 's', kind: 'stage-message', text: 'Five minutes' }
      ]),
      { actions: true }
    )

    expect(shown).toBe(true)
    const st = screens.state()
    // Listed after the media, Clear all still ran first: the slide and the media both stayed.
    expect(st.content?.type === 'slide' && st.content.slide.id).toBe('s1')
    expect(st.media?.assetId).toBe('asset-1')
    expect(st.media?.value).toBe('asset://media/sunrise.png')
    // The prop that was up came down; the one the slide asked for went up.
    expect(upProps()).toEqual(['prop-b'])
    // The message shows with what was typed into it last.
    expect(st.messages.map((m) => [m.id, m.values])).toEqual([['msg-1', { name: 'Ada' }]])
    expect(st.stageMessage?.text).toBe('Five minutes')
    expect(published, 'the screens saw the change in pieces').toBe(1)
  })

  it('drives the timer’s clock without touching the screens', () => {
    screens.show(
      live([
        { kind: 'timer', op: 'start', sessionId: 'sess-1' },
        { kind: 'timer', op: 'next' },
        { kind: 'timer', op: 'pause' }
      ]),
      { actions: true }
    )
    expect(timer.startSession).toHaveBeenCalledWith('sess-1', {}, { screens: false })
    expect(timer.next).toHaveBeenCalledWith({ screens: false })
    expect(timer.pause).toHaveBeenCalledTimes(1)
  })

  it('skips what has been deleted without a word to the operator', () => {
    screens.showProp(props[0])
    screens.show(
      live([
        { kind: 'prop', propId: 'gone', show: true },
        { kind: 'message', messageId: 'gone', show: true },
        { kind: 'media', assetId: 'gone' },
        { kind: 'timer', op: 'start', sessionId: 'gone' }
      ]),
      { actions: true }
    )
    expect(upProps()).toEqual(['prop-a'])
    expect(screens.state().messages).toEqual([])
    expect(screens.state().media).toBeNull()
    expect(timer.startSession).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
  })

  it('the operator clicking the live slide again runs them again, as ProPresenter does', () => {
    const content = live([{ kind: 'timer', op: 'reset' }])
    screens.show(content, { actions: true })
    screens.show(content, { actions: true })
    expect(timer.reset).toHaveBeenCalledTimes(2)
  })
})

describe('a look on a slide', () => {
  const ALL = { media: true, slides: true, props: true, messages: true }
  const outputs = async (): Promise<Output[]> => (await handlers['program:outputs']()) as Output[]
  const twoLooks = async (): Promise<Output> => {
    const main = (await outputs())[0]
    settings.display.looks = [
      { id: 'look-a', name: 'Sermon', screens: { [main.id]: { layers: { ...ALL }, themeId: null, scriptureLayoutId: null, notesLayoutId: null } } },
      {
        id: 'look-b',
        name: 'Worship',
        screens: { [main.id]: { layers: { ...ALL, media: false, props: false }, themeId: 'theme-lyrics', scriptureLayoutId: null, notesLayoutId: null } }
      }
    ]
    settings.display.liveLookId = 'look-a'
    await handlers['program:applyLook']('look-a')
    patchSettings.mockClear()
    published = 0
    return main
  }

  it('switches the screens to it as the slide goes up, as one change', async () => {
    const main = await twoLooks()
    expect(screens.show(live([{ kind: 'look', lookId: 'look-b' }]), { actions: true })).toBe(true)
    expect(published, 'the screens saw the change in pieces').toBe(1)
    expect(patchSettings).toHaveBeenCalledWith({ display: { looks: expect.any(Array), liveLookId: 'look-b' } })
    expect((await outputs()).find((o) => o.id === main.id)).toMatchObject({ themeId: 'theme-lyrics', layers: { ...ALL, media: false, props: false } })
    expect(screens.state().content?.type).toBe('slide')
  })

  it('a look removed since is skipped, and the slide still goes up', async () => {
    const main = await twoLooks()
    expect(screens.show(live([{ kind: 'look', lookId: 'gone' }]), { actions: true })).toBe(true)
    expect(screens.state().content?.type).toBe('slide')
    expect((await outputs()).find((o) => o.id === main.id)).toMatchObject({ themeId: null, layers: ALL })
    expect(patchSettings).not.toHaveBeenCalledWith(expect.objectContaining({ display: expect.objectContaining({ liveLookId: expect.anything() }) }))
    expect(toast).not.toHaveBeenCalled()
  })
})

describe('when actions do not run', () => {
  it('a plain show runs none: the path a sync peer and anything that is not sending a slide take', () => {
    screens.showProp(props[0])
    screens.show(live([{ kind: 'clear', target: 'props' }, { kind: 'timer', op: 'start' }]))
    expect(upProps()).toEqual(['prop-a'])
    expect(timer.start).not.toHaveBeenCalled()
    expect(screens.state().content).not.toBeNull()
  })

  it('the app renewing its hold on the slide that is up does not run them again', () => {
    const content = live([{ kind: 'timer', op: 'next' }])
    screens.show(content, { rank: 'slide', holdMs: 60_000, actions: true })
    screens.show(content, { rank: 'slide', holdMs: 60_000, actions: true })
    expect(timer.next).toHaveBeenCalledTimes(1)
    // A different slide is a new one.
    screens.show(live([{ kind: 'timer', op: 'next' }], 's2', 1), { rank: 'slide', holdMs: 60_000, actions: true })
    expect(timer.next).toHaveBeenCalledTimes(2)
    screens.releaseHold()
  })

  it('a show the screens refuse runs nothing, not even its clears', () => {
    screens.showProp(props[0])
    screens.show(
      { type: 'scripture', ref: 'Romans 8:1', translation: 'KJV', verses: [{ text: 'There is therefore now' }] } as never,
      { rank: 'verse', holdMs: 60_000 }
    )
    const shown = screens.show(live([{ kind: 'clear', target: 'all' }, { kind: 'timer', op: 'start' }]), {
      rank: 'slide',
      actions: true
    })
    expect(shown).toBe(false)
    expect(upProps()).toEqual(['prop-a'])
    expect(screens.state().content?.type).toBe('scripture')
    expect(timer.start).not.toHaveBeenCalled()
    screens.releaseHold()
  })

  it('something that is not a slide has no actions to run', () => {
    screens.showProp(props[0])
    screens.show({ type: 'message', text: 'Hello', actions: [{ kind: 'clear', target: 'props' }] } as never, {
      actions: true
    })
    expect(upProps()).toEqual(['prop-a'])
  })
})

describe('the operator’s window', () => {
  it('program:show sends a slide live, actions and all, unless told not to', async () => {
    screens.showProp(props[0])
    await handlers['program:show'](live([{ kind: 'clear', target: 'props' }]))
    expect(upProps()).toEqual([])

    screens.showProp(props[0])
    await handlers['program:show'](live([{ kind: 'clear', target: 'props' }], 's2', 1), { actions: false })
    expect(upProps()).toEqual(['prop-a'])
  })

  it('a retranslation is a repaint, and runs nothing', async () => {
    screens.showProp(props[0])
    expect(await handlers['program:retranslate']('KJV')).toBe(false)
    expect(upProps()).toEqual(['prop-a'])
  })
})

describe('another desk', () => {
  it('a sync peer’s slide is mirrored without running its actions again', async () => {
    screens.showProp(props[0])
    // The controls the server builds over the program service (server/index.ts): no actions unless asked.
    const controls = {
      programState: () => screens.state(),
      timerState: () => null,
      show: async (content: ProgramContent, opts?: { actions?: boolean }) => {
        screens.show(content, { actions: opts?.actions === true })
      },
      clearSlide: async () => screens.clearSlide(),
      showMedia: async (m: unknown) => screens.showMedia(m),
      clearMedia: async () => screens.clearMedia(),
      setProps: async (p: unknown) => screens.setProps(p),
      setMessages: async (m: unknown) => screens.setMessages(m),
      blackout: async () => undefined
    }
    const sync = new SyncManager({
      mode: () => 'slave',
      peers: () => [],
      port: () => 0,
      deviceId: () => 'this-desk',
      controls: controls as never,
      log: () => undefined
    })
    const before = screens.state()
    const peer = {
      ...before,
      content: live([{ kind: 'timer', op: 'start' }, { kind: 'stage-message', text: 'From the peer' }], 'peer-slide')
    }
    // A frame comes in on a link to the other desk, and is only mirrored while the manager runs.
    sync.start()
    ;(sync as unknown as { onFrame: (link: object, text: string) => void }).onFrame(
      { refused: false, socket: null },
      JSON.stringify({ ch: 'program', origin: 'other-desk', at: Date.now() + 1000, data: { state: peer } })
    )
    await new Promise((resolve) => setTimeout(resolve, 20))

    const st = screens.state()
    expect(st.content?.type === 'slide' && st.content.slide.id, 'the peer’s slide was not mirrored').toBe('peer-slide')
    expect(timer.start).not.toHaveBeenCalled()
    expect(st.stageMessage ?? null).toBeNull()
    expect(upProps()).toEqual(['prop-a'])
  })
})

describe('the LAN API', () => {
  const item: ServiceItem = {
    id: 'item-1',
    kind: 'presentation',
    name: 'Welcome',
    color: '#fff',
    tags: [],
    slides: [{ ...bare('s1'), actions: [{ id: 'a', kind: 'clear', target: 'props' }] }],
    createdAt: 0,
    updatedAt: 0
  }
  const settings = defaultSettings()
  settings.network.api = { enabled: true, token: 'slide-actions-token' }
  const shows: Array<{ content: ProgramContent; opts?: { actions?: boolean } }> = []
  let server: Server
  let base = ''

  beforeAll(async () => {
    const controls = new Proxy(
      {
        show: async (content: ProgramContent, opts?: { actions?: boolean }) => {
          shows.push({ content, opts })
        },
        programState: () => null,
        timerState: () => null,
        messages: () => []
      } as Record<string, unknown>,
      { get: (target, key: string) => target[key] ?? (async () => undefined) }
    )
    server = createServer(
      createHttpApp({
        ctx: { settings: () => settings, toast: () => undefined, services: { library: { getItem: () => item } } } as never,
        version: '0.0.0-test',
        hub: { clientCount: () => 0 } as never,
        controls: controls as never,
        addresses: () => ['127.0.0.1'],
        port: () => 0,
        remoteSessions: new Map(),
        mediaSessions: new Map(),
        displayConfig: () => ({}),
        registerMedia: async () => 0,
        log: () => undefined
      })
    )
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('/output/slide sends the slide live, so its actions run', async () => {
    const res = await fetch(`${base}/output/slide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer slide-actions-token' },
      body: JSON.stringify({ itemId: 'item-1', slideIndex: 0 })
    })
    expect(res.status).toBe(200)
    expect(shows).toHaveLength(1)
    expect(shows[0].opts).toEqual({ actions: true })
  })
})
