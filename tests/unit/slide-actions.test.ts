/**
 * Slide actions: how they are read, kept and run.
 *
 * Reading: an action from a file, the operator's window, the LAN or another
 * desk is kept only when every part of it can be read; one that cannot is
 * dropped and the rest of the slide's actions stay. Keeping: an item saved,
 * exported and imported carries them, and a media action's picture travels
 * with it. Running: the clears that would take the slide down run before it,
 * everything else after it in order, and an action whose prop, message,
 * picture or session has gone is skipped and logged, not thrown.
 */
import { describe, expect, it, vi } from 'vitest'
import type { Message, MessageTheme, Prop, Slide, SlideAction } from '../../src/shared/types'
import {
  MAX_SLIDE_ACTIONS,
  actionKey,
  coerceSlideAction,
  coerceSlideActions,
  describeSlideAction,
  newAction,
  runsBefore,
  summariseSlideActions,
  withActions
} from '../../src/shared/slide-actions'
import {
  coerceItem,
  coerceSlide,
  collectSlideAssets,
  createRemap,
  relinkItems,
  reidItems,
  type ImportContext
} from '../../src/main/services/formats'
import { assetsInUse } from '../../src/main/services/media-use'
import { runSlideActions, type ActionTargets } from '../../src/main/services/slide-actions'

const slide = (actions?: unknown): Record<string, unknown> => ({
  id: 's1',
  kind: 'text',
  background: { type: 'solid', value: '#000000' },
  layers: [],
  transition: { kind: 'fade', duration: 220 },
  ...(actions === undefined ? {} : { actions })
})

/* ------------------------------------------------------------ reading */

describe('reading actions', () => {
  it('keeps every kind that is whole', () => {
    const raw = [
      { id: 'a', kind: 'clear', target: 'all' },
      { id: 'b', kind: 'clear', target: 'messages' },
      { id: 'c', kind: 'media', assetId: 'asset-1' },
      { id: 'd', kind: 'prop', propId: 'prop-1', show: true },
      { id: 'e', kind: 'message', messageId: 'msg-1', show: false },
      { id: 'f', kind: 'timer', op: 'start', sessionId: 'sess-1' },
      { id: 'g', kind: 'timer', op: 'next' },
      { id: 'h', kind: 'stage-layout', outputId: null, layoutId: 'stage-1' },
      { id: 'i', kind: 'stage-layout', outputId: 'out-2', layoutId: 'stage-1' },
      { id: 'j', kind: 'stage-message', text: '  Five minutes  ' },
      { id: 'k', kind: 'stage-message', text: null }
    ]
    const read = coerceSlideActions(raw)
    expect(read.map((a) => a.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'])
    expect(read[9]).toEqual({ id: 'j', kind: 'stage-message', text: 'Five minutes' })
    expect(read[10]).toEqual({ id: 'k', kind: 'stage-message', text: null })
    expect(read[5]).toEqual({ id: 'f', kind: 'timer', op: 'start', sessionId: 'sess-1' })
  })

  it('a look action names the look, and one without a look is dropped', () => {
    expect(coerceSlideAction({ id: 'l', kind: 'look', lookId: 'look-1' })).toEqual({ id: 'l', kind: 'look', lookId: 'look-1' })
    expect(coerceSlideAction({ id: 'l', kind: 'look' })).toBeNull()
    expect(coerceSlideAction({ id: 'l', kind: 'look', lookId: '' })).toBeNull()
    expect(runsBefore(coerceSlideAction({ kind: 'look', lookId: 'look-1' })!)).toBe(false)
  })

  it('drops what cannot be read, and keeps the rest of the slide’s actions', () => {
    const raw = [
      null,
      'clear',
      42,
      [],
      { kind: 'clear', target: 'everything' },
      { kind: 'media' },
      { kind: 'media', assetId: '' },
      { kind: 'media', assetId: 7 },
      { kind: 'prop', propId: 'prop-1' },
      { kind: 'prop', propId: 'prop-1', show: 'yes' },
      { kind: 'message', show: true },
      { kind: 'timer', op: 'rewind' },
      { kind: 'timer', op: 'start', sessionId: 12 },
      { kind: 'stage-layout', outputId: 'out-1' },
      { kind: 'stage-layout', layoutId: 'stage-1', outputId: 5 },
      { kind: 'stage-message', text: 3 },
      { kind: 'launch-rockets' },
      { id: 'kept', kind: 'clear', target: 'props' }
    ]
    expect(coerceSlideActions(raw)).toEqual([{ id: 'kept', kind: 'clear', target: 'props' }])
    expect(coerceSlideActions('not a list')).toEqual([])
    expect(coerceSlideActions(undefined)).toEqual([])
  })

  it('gives an action without an id one, and makes ids unique on the slide', () => {
    const read = coerceSlideActions([
      { kind: 'clear', target: 'media' },
      { id: 'same', kind: 'clear', target: 'props' },
      { id: 'same', kind: 'clear', target: 'messages' }
    ])
    expect(read).toHaveLength(3)
    expect(read[0].id).toBeTruthy()
    expect(new Set(read.map((a) => a.id)).size).toBe(3)
  })

  it('a session only means something on Start, and an empty stage message takes it down', () => {
    expect(coerceSlideAction({ id: 'x', kind: 'timer', op: 'pause', sessionId: 'sess-1' })).toEqual({
      id: 'x',
      kind: 'timer',
      op: 'pause'
    })
    expect(coerceSlideAction({ id: 'y', kind: 'stage-message', text: '   ' })).toEqual({
      id: 'y',
      kind: 'stage-message',
      text: null
    })
    expect((coerceSlideAction({ id: 'z', kind: 'stage-message', text: 'x'.repeat(900) }) as { text: string }).text).toHaveLength(500)
  })

  it('keeps no more than a slide can need', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ id: `a${i}`, kind: 'clear', target: 'media' }))
    expect(coerceSlideActions(many)).toHaveLength(MAX_SLIDE_ACTIONS)
  })

  it('clears that would take the slide down run before it; the rest after', () => {
    const before = (a: unknown): boolean => runsBefore(coerceSlideAction(a)!)
    expect(before({ kind: 'clear', target: 'all' })).toBe(true)
    expect(before({ kind: 'clear', target: 'slide' })).toBe(true)
    expect(before({ kind: 'clear', target: 'media' })).toBe(false)
    expect(before({ kind: 'clear', target: 'props' })).toBe(false)
    expect(before({ kind: 'media', assetId: 'a' })).toBe(false)
    expect(before({ kind: 'timer', op: 'start' })).toBe(false)
  })

  it('names each action, and a slide’s actions together', () => {
    const names = {
      prop: (id: string) => (id === 'p' ? 'Welcome' : undefined),
      message: () => 'Nursery',
      asset: () => 'Sunrise',
      session: () => 'Sermon',
      stageLayout: () => 'Lyrics',
      output: () => 'Stage left',
      look: (id: string) => (id === 'look-1' ? 'Worship' : undefined)
    }
    const say = (a: unknown): string => describeSlideAction(coerceSlideAction(a)!, names)
    expect(say({ kind: 'clear', target: 'media' })).toBe('Clear media')
    expect(say({ kind: 'clear', target: 'videoInput' })).toBe('Clear video input')
    expect(say({ kind: 'clear', target: 'audio' })).toBe('Clear audio')
    expect(say({ kind: 'prop', propId: 'p', show: true })).toBe('Show prop “Welcome”')
    expect(say({ kind: 'prop', propId: 'gone', show: false })).toBe('Hide prop (missing)')
    expect(say({ kind: 'message', messageId: 'm', show: true })).toBe('Show message “Nursery”')
    expect(say({ kind: 'media', assetId: 'a' })).toBe('Media “Sunrise”')
    expect(say({ kind: 'timer', op: 'start', sessionId: 's' })).toBe('Start “Sermon”')
    expect(say({ kind: 'timer', op: 'pause' })).toBe('Pause timer')
    expect(say({ kind: 'timer', op: 'next' })).toBe('Next session')
    expect(say({ kind: 'stage-layout', layoutId: 'l', outputId: null })).toBe('Stage layout “Lyrics”')
    expect(say({ kind: 'stage-layout', layoutId: 'l', outputId: 'o' })).toBe('Stage layout “Lyrics” on “Stage left”')
    expect(say({ kind: 'stage-message', text: 'Wrap up' })).toBe('Stage message “Wrap up”')
    expect(say({ kind: 'stage-message', text: null })).toBe('Hide stage message')
    expect(say({ kind: 'look', lookId: 'look-1' })).toBe('Look “Worship”')
    expect(say({ kind: 'look', lookId: 'gone' })).toBe('Look (missing)')
    expect(
      summariseSlideActions(
        coerceSlideActions([
          { kind: 'clear', target: 'media' },
          { kind: 'prop', propId: 'p', show: true }
        ]),
        names
      )
    ).toBe('Clear media · Show prop “Welcome”')
  })

  it('two actions that do the same thing have the same key, whatever their ids', () => {
    const a = newAction({ kind: 'prop', propId: 'p', show: true })
    const b = newAction({ kind: 'prop', propId: 'p', show: true })
    expect(a.id).not.toBe(b.id)
    expect(actionKey(a)).toBe(actionKey(b))
    expect(actionKey(a)).not.toBe(actionKey(newAction({ kind: 'prop', propId: 'p', show: false })))
  })

  it('a slide with no actions left has no actions field', () => {
    const s = coerceSlide(slide([{ id: 'a', kind: 'clear', target: 'all' }]))!
    expect(s.actions).toHaveLength(1)
    expect('actions' in withActions(s, [])).toBe(false)
  })
})

/* ------------------------------------------------------------ keeping */

describe('keeping actions', () => {
  it('an item saved and read back keeps its slides’ actions, without the junk', () => {
    const item = coerceItem({
      id: 'item-1',
      kind: 'presentation',
      name: 'Welcome',
      tags: [],
      slides: [
        slide([
          { id: 'a', kind: 'clear', target: 'props' },
          { id: 'bad', kind: 'clear', target: 'nothing' },
          { id: 'b', kind: 'media', assetId: 'asset-1' }
        ]),
        { ...slide(), id: 's2' }
      ]
    })!
    expect(item.slides[0].actions?.map((a) => a.id)).toEqual(['a', 'b'])
    expect('actions' in item.slides[1]).toBe(false)
    // And again, as a save of what was read.
    expect(coerceItem(JSON.parse(JSON.stringify(item)))!.slides[0].actions).toEqual(item.slides[0].actions)
  })

  it('a slide whose actions are all junk has none, rather than an empty list', () => {
    expect('actions' in coerceSlide(slide([{ kind: 'nope' }]))!).toBe(false)
  })

  it('an export carries a media action’s picture and an audio action’s sound, and an import points the actions at them', () => {
    const s = coerceSlide(
      slide([{ id: 'm', kind: 'media', assetId: 'old-asset' }, { id: 's', kind: 'audio', assetId: 'old-sound' }, { id: 'p', kind: 'prop', propId: 'prop-1', show: true }])
    )!
    const assets = new Set<string>()
    collectSlideAssets([s], assets)
    expect([...assets]).toEqual(['old-asset', 'old-sound'])

    const remap = createRemap()
    remap.keep('old-asset', 'new-asset')
    remap.keep('old-sound', 'new-sound')
    const ctx: ImportContext = { remap, isBuiltIn: () => false, hasAsset: () => false }
    const [item] = reidItems([{ id: 'i', kind: 'presentation', name: 'x', color: '#fff', tags: [], slides: [s], createdAt: 0, updatedAt: 0 }], ctx)
    relinkItems([item], ctx)
    expect(item.slides[0].actions).toEqual([
      { id: 'm', kind: 'media', assetId: 'new-asset' },
      { id: 's', kind: 'audio', assetId: 'new-sound' },
      // A prop keeps its id: the same library still has it, and elsewhere it is skipped when run.
      { id: 'p', kind: 'prop', propId: 'prop-1', show: true }
    ])
  })

  it('an import drops a media or audio action whose file did not come and is not here', () => {
    const s = coerceSlide(slide([{ id: 'm', kind: 'media', assetId: 'nowhere' }, { id: 's', kind: 'audio', assetId: 'nowhere-either' }]))!
    const ctx: ImportContext = { remap: createRemap(), isBuiltIn: () => false, hasAsset: () => false }
    const [item] = reidItems([{ id: 'i', kind: 'presentation', name: 'x', color: '#fff', tags: [], slides: [s], createdAt: 0, updatedAt: 0 }], ctx)
    relinkItems([item], ctx)
    expect(item.slides[0].actions).toBeUndefined()
  })

  it('a picture only a media action uses is still in use', () => {
    const s = coerceSlide(slide([{ id: 'm', kind: 'media', assetId: 'asset-9' }]))!
    const used = assetsInUse({
      items: [{ id: 'i', kind: 'presentation', name: 'x', color: '#fff', tags: [], slides: [s], createdAt: 0, updatedAt: 0 }],
      themes: [],
      props: [],
      messageThemes: [],
      macros: [],
      timers: []
    })
    expect(used.has('asset-9')).toBe(true)
  })
})

/* ------------------------------------------------------------ running */

const propSlide: Slide = coerceSlide(slide())!

/** Targets that record every call, in order, over a small library. */
const recorder = (): { t: ActionTargets; calls: string[]; logs: string[] } => {
  const calls: string[] = []
  const logs: string[] = []
  const prop: Prop = { id: 'prop-1', name: 'Welcome', slide: propSlide, createdAt: 0, updatedAt: 0 }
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
  const theme: MessageTheme = { id: 'theme-1', name: 'Banner', slide: propSlide, textLayerId: null, createdAt: 0, updatedAt: 0 }
  const t: ActionTargets = {
    clearAll: () => calls.push('clearAll'),
    clearSlide: () => calls.push('clearSlide'),
    clearMedia: () => calls.push('clearMedia'),
    clearProps: () => calls.push('clearProps'),
    clearMessages: () => calls.push('clearMessages'),
    clearVideoInput: () => calls.push('clearVideoInput'),
    clearAudio: () => calls.push('clearAudio'),
    showMedia: (m) => calls.push(`showMedia:${m.assetId}:${m.type}:${m.value}`),
    showProp: (p) => calls.push(`showProp:${p.id}`),
    hideProp: (id) => calls.push(`hideProp:${id}`),
    showMessage: (m, th, values) => calls.push(`showMessage:${m.id}:${th.id}:${JSON.stringify(values)}`),
    hideMessage: (id) => calls.push(`hideMessage:${id}`),
    setStageMessage: (text) => calls.push(`stageMessage:${text}`),
    setStageLayout: (o, l) => calls.push(`stageLayout:${o}:${l}`),
    asset: (id) =>
      id === 'asset-1'
        ? { id, name: 'Sunrise', kind: 'image', file: 'sun rise.png', mime: 'image/png', size: 1, tags: [], createdAt: 0 }
        : id === 'audio-1'
          ? { id, name: 'Hymn', kind: 'audio', file: 'hymn.mp3', mime: 'audio/mpeg', size: 1, tags: [], createdAt: 0 }
          : undefined,
    prop: (id) => (id === prop.id ? prop : undefined),
    message: (id) => (id === message.id ? message : undefined),
    messageTheme: () => theme,
    output: (id) => id === 'out-1',
    applyLook: (id) => {
      if (id !== 'look-1') return false
      calls.push('look:' + id)
      return true
    },
    timer: {
      start: () => calls.push('timer:start'),
      pause: () => calls.push('timer:pause'),
      reset: () => calls.push('timer:reset'),
      next: (o) => calls.push(`timer:next:${JSON.stringify(o)}`),
      startSession: (id, timing, o) => calls.push(`timer:session:${id}:${JSON.stringify(timing)}:${JSON.stringify(o)}`),
      hasSession: (id) => id === 'sess-1'
    },
    log: (m) => logs.push(m)
  }
  return { t, calls, logs }
}

const list = (raw: unknown[]): SlideAction[] => coerceSlideActions(raw)

describe('running actions', () => {
  it('the before pass runs only the clears that would take the slide down, in order', () => {
    const { t, calls } = recorder()
    const actions = list([
      { kind: 'media', assetId: 'asset-1' },
      { kind: 'clear', target: 'slide' },
      { kind: 'clear', target: 'media' },
      { kind: 'clear', target: 'all' }
    ])
    expect(runSlideActions('before', actions, t)).toBe(2)
    expect(calls).toEqual(['clearSlide', 'clearAll'])
  })

  it('the after pass runs everything else, in the order the slide lists it', () => {
    const { t, calls } = recorder()
    const actions = list([
      { kind: 'clear', target: 'all' },
      { kind: 'clear', target: 'props' },
      { kind: 'media', assetId: 'asset-1' },
      { kind: 'prop', propId: 'prop-1', show: true },
      { kind: 'prop', propId: 'prop-2', show: false },
      { kind: 'message', messageId: 'msg-1', show: true },
      { kind: 'message', messageId: 'msg-1', show: false },
      { kind: 'clear', target: 'messages' },
      { kind: 'clear', target: 'media' },
      { kind: 'clear', target: 'videoInput' },
      { kind: 'clear', target: 'audio' },
      { kind: 'stage-message', text: 'Wrap up' },
      { kind: 'stage-message', text: null },
      { kind: 'stage-layout', outputId: null, layoutId: 'stage-1' }
    ])
    runSlideActions('after', actions, t)
    expect(calls).toEqual([
      'clearProps',
      'showMedia:asset-1:image:asset://media/sun%20rise.png',
      'showProp:prop-1',
      'hideProp:prop-2',
      'showMessage:msg-1:theme-1:{"name":"Ada"}',
      'hideMessage:msg-1',
      'clearMessages',
      'clearMedia',
      'clearVideoInput',
      'clearAudio',
      'stageMessage:Wrap up',
      'stageMessage:null',
      'stageLayout:null:stage-1'
    ])
  })

  it('the timer moves its clock and never the screens', () => {
    const { t, calls } = recorder()
    runSlideActions(
      'after',
      list([
        { kind: 'timer', op: 'start' },
        { kind: 'timer', op: 'pause' },
        { kind: 'timer', op: 'reset' },
        { kind: 'timer', op: 'next' },
        { kind: 'timer', op: 'start', sessionId: 'sess-1' }
      ]),
      t
    )
    expect(calls).toEqual([
      'timer:start',
      'timer:pause',
      'timer:reset',
      'timer:next:{"screens":false}',
      'timer:session:sess-1:{}:{"screens":false}'
    ])
  })

  it('skips, and logs, what has gone; the rest still run', () => {
    const { t, calls, logs } = recorder()
    const ran = runSlideActions(
      'after',
      list([
        { kind: 'media', assetId: 'deleted' },
        { kind: 'media', assetId: 'audio-1' },
        { kind: 'prop', propId: 'deleted', show: true },
        { kind: 'message', messageId: 'deleted', show: true },
        { kind: 'timer', op: 'start', sessionId: 'deleted' },
        { kind: 'stage-layout', outputId: 'unplugged', layoutId: 'stage-1' },
        { kind: 'clear', target: 'props' }
      ]),
      t
    )
    expect(ran).toBe(1)
    expect(calls).toEqual(['clearProps'])
    expect(logs).toHaveLength(6)
    expect(logs.every((l) => l.startsWith('slide action skipped'))).toBe(true)
  })

  it('a message with no theme to show it in is skipped', () => {
    const { t, calls, logs } = recorder()
    t.messageTheme = () => undefined
    runSlideActions('after', list([{ kind: 'message', messageId: 'msg-1', show: true }]), t)
    expect(calls).toEqual([])
    expect(logs[0]).toMatch(/no message theme/)
  })

  it('a stage layout the library no longer has is skipped, when the library can say', () => {
    const { t, calls } = recorder()
    t.stageLayout = (id) => id === 'stage-1'
    runSlideActions(
      'after',
      list([
        { kind: 'stage-layout', outputId: null, layoutId: 'deleted' },
        { kind: 'stage-layout', outputId: 'out-1', layoutId: 'stage-1' }
      ]),
      t
    )
    expect(calls).toEqual(['stageLayout:out-1:stage-1'])
  })

  it('one that throws is logged and does not stop the others', () => {
    const { t, calls, logs } = recorder()
    t.clearProps = () => {
      throw new Error('boom')
    }
    runSlideActions('after', list([{ kind: 'clear', target: 'props' }, { kind: 'clear', target: 'media' }]), t)
    expect(calls).toEqual(['clearMedia'])
    expect(logs).toEqual(['slide action clear failed: boom'])
  })

  it('reads what it is given before running any of it', () => {
    const { t, calls } = recorder()
    const log = vi.fn()
    t.log = log
    runSlideActions('after', [{ kind: 'clear', target: 'props' }, { kind: 'rm -rf' }, 'junk'], t)
    expect(calls).toEqual(['clearProps'])
    expect(runSlideActions('after', 'not a list', t)).toBe(0)
  })

  it('a look switches the screens after the slide goes up; one removed is skipped', () => {
    const { t, calls, logs } = recorder()
    const actions = list([
      { kind: 'look', lookId: 'look-1' },
      { kind: 'look', lookId: 'gone' }
    ])
    expect(runSlideActions('before', actions, t)).toBe(0)
    expect(runSlideActions('after', actions, t)).toBe(1)
    expect(calls).toEqual(['look:look-1'])
    expect(logs).toEqual([expect.stringMatching(/^slide action skipped.*look gone is no longer saved/)])
  })

  it('without looks, a look action is skipped', () => {
    const { t, calls, logs } = recorder()
    delete t.applyLook
    expect(runSlideActions('after', list([{ kind: 'look', lookId: 'look-1' }]), t)).toBe(0)
    expect(calls).toEqual([])
    expect(logs).toHaveLength(1)
  })

  it('without a timer, a timer action is skipped', () => {
    const { t, calls, logs } = recorder()
    delete t.timer
    runSlideActions('after', list([{ kind: 'timer', op: 'start' }]), t)
    expect(calls).toEqual([])
    expect(logs).toHaveLength(1)
  })
})
