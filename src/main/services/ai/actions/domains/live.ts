/**
 * The Live page: the stream and the recording, the switcher they are made
 * from (this computer's or an ATEM's — either takes the same presses), and
 * automatic switching with its rules.
 *
 * The stream key is the church's secret: it is typed into Settings › Live by
 * the operator and never passes through the assistant.
 */
import { tr, trx } from '../../../../../shared/i18n'
import type { StreamAppEvent, StreamSettings, StreamSourceKey, StreamState, SwitchRule } from '@shared/types'
import { plainWords } from '@shared/words'
import { MAX_RULES, STREAM_EVENTS, coerceAutoSwitch, sourceName } from '@shared/stream'
import {
  CAMERA_CONTROLS,
  DELAY_MS_MAX,
  DVE_MOVES,
  GAIN_DB,
  KEY_TYPES,
  PIP_POSITIONS,
  RATE_MS,
  SUPER_LAYOUTS,
  SWITCHER_STYLES,
  WIPE_PATTERNS,
  isIris,
  type SwitcherCommand,
  type SwitcherSource,
  type SwitcherView
} from '@shared/switcher'
import { makeId } from '@shared/defaults'
import { codeWord, andList, link, q, remember } from '../helpers'
import * as R from '../resolve'
import { bool, int, nullable, num, object, oneOf, opt, shape, str } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

const liveLink = (): ReturnType<typeof link> => link(trx('page', 'Live'), { kind: 'screen', screen: 'live' })
const settingsLink = (tab?: string): ReturnType<typeof link> => link(tr('Settings'), { kind: 'settings', page: 'live', ...(tab ? { tab } : {}) })

const stateOf = (env: ActionEnv): Promise<StreamState> => env.ctx.invoke('stream:state')
const streamSettings = (env: ActionEnv): StreamSettings => env.ctx.settings().stream
const press = (env: ActionEnv, command: SwitcherCommand): Promise<void> => env.ctx.invoke('stream:command', command)

const norm = (s: string): string => plainWords(s).join(' ')
const ids = (list: ReadonlyArray<{ id: string }>): string[] => list.map((x) => x.id)
const labelOf = (list: ReadonlyArray<{ id: string; label: string }>, id: string): string => list.find((x) => x.id === id)?.label ?? id

/* ------------------------------------------------------------- sources */

/**
 * One of a list of sources, by its key ("cam:…", "atem:3"), its name
 * ("Pulpit"), its button's words ("Cam3", "MP1") or its button's number. A
 * name two sources share is not guessed between.
 */
export const pickSource = (ref: unknown, among: readonly SwitcherSource[], what = 'source'): { key: StreamSourceKey; name: string } => {
  const text = String(ref ?? '').trim()
  if (!text) throw new ActionError(`Name the ${what}.`)
  const named = (s: SwitcherSource): { key: StreamSourceKey; name: string } => ({ key: s.key, name: s.long || s.short })
  const exact = among.find((s) => s.key === text)
  if (exact) return named(exact)
  if (/^\d+$/.test(text)) {
    const byNumber = among.find((s) => s.key === `atem:${text}`) ?? (among.some((s) => s.key.startsWith('atem:')) ? undefined : among.filter((s) => s.kind === 'input')[Number(text) - 1])
    if (byNumber) return named(byNumber)
  }
  const want = norm(text)
  const hits = among.filter((s) => norm(s.long) === want || norm(s.short) === want)
  if (hits.length === 1) return named(hits[0])
  if (hits.length > 1) throw new ActionError(`More than one ${what} is called ${q(text)}: use its key (${hits.map((h) => h.key).join(', ')}).`)
  throw new ActionError(`There is no ${what} ${q(text)}. There are: ${among.map((s) => `${s.long || s.short} (${s.key})`).join(', ')}.`)
}

/** The switcher in use, when it is there to be worked. */
const switcher = async (env: ActionEnv): Promise<SwitcherView> => {
  const view = (await stateOf(env)).switcher
  if (view.status !== 'connected') throw new ActionError('No switcher is connected: connect_atem first, or set stream.switcher to app to switch on this computer.')
  return view
}

const needAtem = async (env: ActionEnv): Promise<SwitcherView> => {
  if (streamSettings(env).switcher !== 'atem') throw new ActionError('This computer is the switcher, not an ATEM (Settings › Live › Switcher).')
  return switcher(env)
}

/** A source on the buses. */
export const sourceFor = async (env: ActionEnv, ref: unknown): Promise<{ key: StreamSourceKey; name: string }> => pickSource(ref, (await switcher(env)).sources)

/** What a key can take: the sources, and what only a key can. "none" or null empties it. */
const keySource = (view: SwitcherView, ref: unknown): StreamSourceKey | null =>
  ref === null || norm(String(ref)) === 'none' ? null : pickSource(ref, [...view.sources, ...view.keySources]).key

/** A source a rule or a setting may name: a real one, or a part (@lead, @media, @cameras). */
const ruleSource = async (env: ActionEnv, ref: unknown, allowCameras = false): Promise<StreamSourceKey> => {
  const text = String(ref ?? '').trim()
  const parts: Record<string, StreamSourceKey> = { '@lead': '@lead', lead: '@lead', 'lead camera': '@lead', '@media': '@media', media: '@media', 'media feed': '@media' }
  if (allowCameras) Object.assign(parts, { '@cameras': '@cameras', cameras: '@cameras', 'other cameras': '@cameras', 'any other camera': '@cameras' })
  const part = parts[text.toLowerCase()]
  if (part) return part
  return (await sourceFor(env, text)).key
}

/** One of a row of things numbered from 1 on the panel. */
const numbered = (n: unknown, count: number, what: string): number => {
  const i = n === undefined ? 0 : Number(n) - 1
  if (count === 0) throw new ActionError(`The switcher has no ${what}.`)
  if (!Number.isInteger(i) || i < 0 || i >= count) throw new ActionError(`The switcher has ${count === 1 ? `one ${what}` : `${what}s 1 to ${count}`}.`)
  return i
}

const defined = <T extends Record<string, unknown>>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
const part = (what: string): ReturnType<typeof num> => opt(num(what, { minimum: 0, maximum: 1 }))
const secondsField = (what: string): ReturnType<typeof num> => opt(num(what, { minimum: RATE_MS.min / 1000, maximum: RATE_MS.max / 1000 }))
const ms = (seconds: unknown): number => Math.round(Number(seconds) * 1000)

const LUMA = shape(
  {
    preMultiplied: opt(bool('The picture carries its own transparency (lower thirds from a graphics computer).')),
    clip: part('Brightness under which it is see-through, 0 to 1.'),
    gain: part('How sharp the cut is, 0 to 1.'),
    invert: opt(bool('Bright is see-through instead of dark.'))
  },
  'How brightness cuts it out.'
)
const BOX = {
  x: opt(num('Its middle across the picture, 0 (left) to 1 (right).', { minimum: -1, maximum: 2 })),
  y: opt(num('Its middle down the picture, 0 (top) to 1 (bottom).', { minimum: -1, maximum: 2 })),
  size: opt(num('Its size against the whole picture, 0.05 to 1.', { minimum: 0.05, maximum: 1 })),
  crop: opt(shape({ left: part('0 to 0.95.'), top: part('0 to 0.95.'), right: part('0 to 0.95.'), bottom: part('0 to 0.95.') }, 'What is cut off each side of the picture in it, as parts of it.'))
}
const BORDER = shape({ on: opt(bool('A border.')), width: opt(num('Part of the picture’s width, 0 to 0.05.', { minimum: 0, maximum: 0.05 })), color: opt(str('Hex color, #rrggbb.')) }, 'Its border.')

/* --------------------------------------------------------------- rules */

const patchStream = async (env: ActionEnv, path: string, before: Partial<StreamSettings>, patch: Partial<StreamSettings>): Promise<void> => {
  remember(env, 'settings', `stream.${path}`, { stream: before })
  await env.ctx.invoke('settings:patch', { stream: patch } as never)
}

const ruleWords = (rule: SwitchRule, state: StreamState): string => {
  const names = (k: StreamSourceKey): string => sourceName(k, state.switcher.sources)
  if (rule.kind === 'cover') return tr('nobody on {watch} for {after}s: cut to {to}, back after {back}s', { watch: names(rule.watch), after: rule.afterSeconds, to: names(rule.to), back: rule.backSeconds })
  if (rule.kind === 'activity') return tr('movement on {sources} for {after}s: cut to it for up to {max}s', { sources: rule.sources.map(names).join(', '), after: rule.afterSeconds, max: rule.maxSeconds })
  return tr('when {event}: cut to {to} for {hold}s', { event: codeWord(rule.event), to: names(rule.to), hold: rule.holdSeconds })
}

const findRule = (env: ActionEnv, ref: unknown): { rule: SwitchRule; index: number } => {
  const rules = streamSettings(env).auto.rules
  const text = String(ref ?? '').trim()
  let index = rules.findIndex((r) => r.id === text)
  if (index < 0 && /^\d+$/.test(text)) index = Number(text) - 1
  const rule = rules[index]
  if (!rule) throw new ActionError(`There is no rule ${q(text)}: rules are numbered from 1 in read scope "live", or named by id.`)
  return { rule, index }
}

const secondsArg = (v: unknown, what: string, min: number, max: number): number => {
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max) throw new ActionError(`${what} must be between ${min} and ${max} seconds.`)
  return Math.round(n)
}

export const liveActions: ActionSpec[] = [
  /* ------------------------------------------------------------ the stream */
  {
    name: 'start_stream',
    domain: 'live',
    confirm: true,
    summary: 'Start the live stream: from this computer or the ATEM, to YouTube or the custom server, as Settings › Live says.',
    risk: 'external',
    runs: 'main',
    ipc: ['stream:start'],
    notes: 'Viewers see it at once. Needs the stream key, typed by the operator in Settings › Live. The first stream from this computer downloads the encoder (about 30 MB).',
    args: object({}),
    describeCall: (_a, env) => {
      const s = streamSettings(env)
      const atem = s.switcher === 'atem' && s.sender === 'atem'
      if (s.service === 'youtube') return atem ? tr('Start streaming to YouTube, sent by the ATEM') : tr('Start streaming to YouTube, sent by this computer')
      return atem ? tr('Start streaming to the custom server, sent by the ATEM') : tr('Start streaming to the custom server, sent by this computer')
    },
    async run(_a, env) {
      if (!streamSettings(env).hasKey) throw new ActionError('SECRET: the stream key is typed by the operator in Settings › Live. Open it for them with open_settings {page: "live"}.')
      const st = await env.ctx.invoke('stream:start')
      return { summary: st.status === 'live' ? tr('The stream is live') : tr('The stream is starting'), data: { status: st.status }, link: liveLink() }
    }
  },
  {
    name: 'end_stream',
    domain: 'live',
    confirm: true,
    summary: 'End the live stream.',
    risk: 'external',
    runs: 'main',
    ipc: ['stream:stop'],
    args: object({}),
    describeCall: () => tr('End the live stream; viewers see it end'),
    async run(_a, env) {
      await env.ctx.invoke('stream:stop')
      return { summary: tr('Ended the stream'), link: liveLink() }
    }
  },
  {
    name: 'install_stream_encoder',
    domain: 'live',
    confirm: true,
    summary: 'Download the encoder now (about 30 MB), rather than the first time the stream goes live.',
    risk: 'external',
    runs: 'main',
    ipc: ['stream:installEncoder'],
    args: object({}),
    describeCall: () => tr('Download the stream encoder (about 30 MB)'),
    async run(_a, env) {
      const st = await env.ctx.invoke('stream:installEncoder')
      if (st.ffmpeg.state !== 'ready') throw new ActionError(st.ffmpeg.error ?? 'The encoder did not download.')
      return { summary: tr('The encoder is ready'), link: settingsLink() }
    }
  },
  {
    name: 'forget_stream_key',
    domain: 'live',
    summary: 'Forget the stored stream key (a new one is typed in Settings › Live).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['stream:clearKey'],
    args: object({}),
    describeCall: () => tr('Forget the stored stream key on this computer'),
    async run(_a, env) {
      await env.ctx.invoke('stream:clearKey')
      return { summary: tr('Forgot the stream key'), link: settingsLink() }
    }
  },

  /* --------------------------------------------------------- the recording */
  {
    name: 'start_recording',
    domain: 'live',
    summary: 'Start recording the program, with its sound: on this computer, or on the ATEM’s own disk (recorder.where).',
    risk: 'change',
    runs: 'main',
    ipc: ['recorder:start'],
    notes: 'With recorder.audioOnlyEnabled, an audio-only file is recorded beside it.',
    args: object({}),
    async run(_a, env) {
      const was = await env.ctx.invoke('recorder:status')
      if (was.video.state !== 'idle') return { summary: was.video.state === 'paused' ? tr('A recording is paused: pause_recording goes on with it') : tr('Already recording'), link: liveLink() }
      const st = await env.ctx.invoke('recorder:start')
      const files = [st.video.file, st.audio.file].filter((f): f is string => Boolean(f))
      return { summary: tr('Started recording'), ...(files.length ? { data: { files } } : {}), link: liveLink() }
    }
  },
  {
    name: 'stop_recording',
    domain: 'live',
    summary: 'Stop recording and save the file.',
    risk: 'change',
    runs: 'main',
    ipc: ['recorder:stop'],
    args: object({}),
    async run(_a, env) {
      const was = await env.ctx.invoke('recorder:status')
      if (was.video.state === 'idle') return { summary: tr('Nothing was recording') }
      await env.ctx.invoke('recorder:stop')
      const files = [was.video.file, was.audio.file].filter((f): f is string => Boolean(f))
      return { summary: files.length ? tr('Stopped recording and saved {files}', { files: andList(files.map((f) => f.split(/[\\/]/).pop() ?? f)) }) : tr('Stopped recording'), ...(files.length ? { data: { files } } : {}), link: liveLink() }
    }
  },
  {
    name: 'pause_recording',
    domain: 'live',
    summary: 'Pause this computer’s recording, or go on with a paused one.',
    risk: 'change',
    runs: 'main',
    ipc: ['recorder:pause'],
    args: object({}),
    async run(_a, env) {
      if ((await env.ctx.invoke('recorder:status')).video.state === 'idle') throw new ActionError('Nothing is recording.')
      const st = await env.ctx.invoke('recorder:pause')
      return { summary: st.video.state === 'paused' ? tr('Paused the recording') : tr('Resumed the recording'), link: liveLink() }
    }
  },
  {
    name: 'open_recordings_folder',
    domain: 'live',
    summary: 'Open the recordings folder in the file browser.',
    risk: 'external',
    runs: 'main',
    ipc: ['recorder:openFolder'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('recorder:openFolder')
      return { summary: tr('Opened the recordings folder') }
    }
  },
  {
    name: 'atem_recording',
    domain: 'live',
    summary: 'The ATEM’s own recording: its file name, every input recorded too (ISO models), or on to its other disk.',
    risk: 'change',
    runs: 'main',
    ipc: ['stream:command'],
    args: object({ name: opt(str('File name.')), iso: opt(bool('Record every input beside the program.')), switchDisk: opt(bool('Go on to the other disk.')) }),
    async run(a, env) {
      const { recording } = await needAtem(env)
      if (!recording) throw new ActionError('This switcher does not record.')
      if (a.iso !== undefined && recording.iso === null) throw new ActionError('This switcher does not record its inputs.')
      const set = defined({ name: a.name as string | undefined, iso: a.iso as boolean | undefined, switchDisk: a.switchDisk === true ? true : undefined })
      if (!Object.keys(set).length) throw new ActionError('Say name, iso or switchDisk.')
      await press(env, { kind: 'recordingSettings', ...set })
      return { summary: `${tr('Recording')}: ${[a.name !== undefined ? tr('named {name}', { name: q(String(a.name)) }) : '', a.iso !== undefined ? (a.iso ? tr('inputs on') : tr('inputs off')) : '', a.switchDisk ? tr('on the other disk') : ''].filter(Boolean).join(', ')}`, link: liveLink() }
    }
  },

  /* ------------------------------------------------------------ switching */
  {
    name: 'cut_to_source',
    domain: 'live',
    summary: 'Put a source on air: a camera, the slides, a media player or another input. A cut, or the transition when transition is true.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:program', 'stream:preview', 'stream:transition'],
    args: object({ source: str('Its name, key, or button number.'), transition: opt(bool('Use the transition rather than a cut.')) }),
    async run(a, env) {
      const src = await sourceFor(env, a.source)
      if (a.transition === true) {
        await env.ctx.invoke('stream:preview', src.key)
        await env.ctx.invoke('stream:transition')
      } else await env.ctx.invoke('stream:program', src.key)
      return { summary: tr('{name} is on air', { name: src.name }), link: liveLink() }
    }
  },
  {
    name: 'preview_source',
    domain: 'live',
    summary: 'Put a source on Preview, ready to take.',
    risk: 'change',
    runs: 'main',
    ipc: ['stream:preview'],
    args: object({ source: str('Its name, key, or button number.') }),
    async run(a, env) {
      const src = await sourceFor(env, a.source)
      await env.ctx.invoke('stream:preview', src.key)
      return { summary: tr('{name} is on Preview', { name: src.name }), link: liveLink() }
    }
  },
  {
    name: 'take_preview',
    domain: 'live',
    summary: 'Take Preview to air: Cut, or Auto (the transition).',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:cut', 'stream:transition'],
    args: object({ how: opt(oneOf(['cut', 'transition'], 'A cut (the default) or the transition.')) }),
    async run(a, env) {
      const { sources, preview, transition } = await switcher(env)
      if (!preview && transition.next.background) throw new ActionError('Nothing is on Preview.')
      await env.ctx.invoke(a.how === 'transition' ? 'stream:transition' : 'stream:cut')
      return { summary: transition.next.background && preview ? tr('{name} is on air', { name: sourceName(preview, sources) }) : tr('Took the next transition'), link: liveLink() }
    }
  },
  {
    name: 'take_suggestion',
    domain: 'live',
    summary: 'Take what automatic switching suggests (Assist mode) to air.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:take'],
    args: object({}),
    async run(_a, env) {
      const st = await stateOf(env)
      const s = st.auto.suggestion
      if (!s) throw new ActionError('Automatic switching has nothing to offer just now.')
      await env.ctx.invoke('stream:take')
      return { summary: tr('Took {name}: {reason}', { name: sourceName(s.source, st.switcher.sources), reason: s.reason }), link: liveLink() }
    }
  },
  {
    name: 'set_auto_switching',
    domain: 'live',
    summary: 'Automatic switching: off, assist (its choice goes on Preview for the operator) or auto (it cuts by itself).',
    risk: 'change',
    riskFor: (a) => (a.mode === 'auto' ? 'live' : 'change'),
    runs: 'main',
    ipc: ['stream:setAutoMode'],
    args: object({ mode: oneOf(['off', 'assist', 'auto'], 'Off, Assist or Auto.') }),
    async run(a, env) {
      const was = streamSettings(env).auto.mode
      remember(env, 'settings', 'stream.auto.mode', { stream: { auto: { mode: was } } })
      await env.ctx.invoke('stream:setAutoMode', a.mode as 'off')
      return { summary: tr('Automatic switching is {mode}', { mode: codeWord(a.mode) }), link: liveLink() }
    }
  },

  /* ------------------------------------------------------------ the panel */
  {
    name: 'switcher_transition',
    domain: 'live',
    summary: 'The next transition: its style and effect, how long it takes, what it takes (background, keys), and Preview transition.',
    risk: 'change',
    runs: 'main',
    ipc: ['stream:command'],
    notes:
      'pattern goes with wipe and move with dve; giving one chooses that style. x, y is where a circle, rectangle or diamond opens from. A sting plays a media player’s clip over the change: cutAt is how far into it the picture under it changes. ' +
      'preview: the next transition runs on Preview, not on air.',
    args: object({
      style: opt(oneOf(ids(SWITCHER_STYLES), 'Transition style.')),
      pattern: opt(oneOf(ids(WIPE_PATTERNS), 'wipe: its pattern.')),
      move: opt(oneOf(ids(DVE_MOVES), 'dve: how the pictures move.')),
      seconds: secondsField('How long it takes.'),
      reverse: opt(bool('wipe, dve: runs the other way.')),
      flipFlop: opt(bool('wipe, dve: the other way every other time.')),
      softness: opt(num('wipe: its soft edge, 0 to 0.5.', { minimum: 0, maximum: 0.5 })),
      border: opt(num('wipe: its border, as a part of the picture’s width, 0 to 0.1.', { minimum: 0, maximum: 0.1 })),
      borderSource: opt(str('wipe: the source that fills the border.')),
      x: part('wipe: across, 0 to 1.'),
      y: part('wipe: down, 0 to 1.'),
      dipSource: opt(str('dip: the source it dips through.')),
      player: opt(int('sting: the media player whose clip plays, from 1.')),
      cutAt: opt(num('sting: seconds into the clip.', { minimum: 0, maximum: 30 })),
      mixSeconds: opt(num('sting: the change under it as a mix this long; 0 for a cut.', { minimum: 0, maximum: 5 })),
      background: opt(bool('The next transition takes the background.')),
      key: opt(int('An upstream key, from 1, to include or leave out with keyOn.')),
      keyOn: opt(bool('Whether that key goes with the next transition.')),
      preview: opt(bool('Preview transition.'))
    }),
    async run(a, env) {
      const view = await switcher(env)
      const style = (a.style ?? (a.pattern !== undefined ? 'wipe' : a.move !== undefined ? 'dve' : undefined)) as SwitcherView['transition']['style'] | undefined
      const t = view.transition
      const done: string[] = []
      if (style === 'dve' && !t.dve) throw new ActionError('This switcher has no DVE transition.')
      if (style === 'sting' && !t.sting) throw new ActionError('This switcher has no stinger transition.')
      if (style) {
        await press(env, { kind: 'style', style, ...defined({ pattern: a.pattern as never, move: a.move as never }) })
        done.push(
          [labelOf(SWITCHER_STYLES, style), a.pattern !== undefined ? labelOf(WIPE_PATTERNS, String(a.pattern)).toLowerCase() : '', a.move !== undefined ? labelOf(DVE_MOVES, String(a.move)).toLowerCase() : ''].filter(Boolean).join(', ')
        )
      }
      const now = style ?? t.style
      if (a.seconds !== undefined) {
        await press(env, { kind: 'rate', ms: ms(a.seconds) })
        done.push(`${Number(a.seconds)}s`)
      }
      const turns = defined({ reverse: a.reverse as boolean | undefined, flipFlop: a.flipFlop as boolean | undefined })
      if (Object.keys(turns).length && now !== 'wipe' && now !== 'dve') throw new ActionError('reverse and flipFlop belong to a wipe or a DVE.')
      const wipe = {
        ...(now === 'wipe' ? turns : {}),
        ...defined({ softness: a.softness as number | undefined, border: a.border as number | undefined, x: a.x as number | undefined, y: a.y as number | undefined }),
        ...(a.borderSource !== undefined ? { borderSource: pickSource(a.borderSource, view.sources).key } : {})
      }
      if (('x' in wipe || 'y' in wipe) && !isIris((a.pattern as never) ?? t.wipe.pattern)) throw new ActionError('x and y are where a circle, rectangle or diamond opens from: choose one of those patterns.')
      if (Object.keys(wipe).length) {
        await press(env, { kind: 'wipe', set: wipe })
        done.push(tr('the wipe’s settings'))
      }
      if (now === 'dve' && Object.keys(turns).length) {
        await press(env, { kind: 'dve', set: turns })
        done.push(tr('the DVE’s settings'))
      }
      if (a.dipSource !== undefined) {
        const src = pickSource(a.dipSource, view.sources)
        await press(env, { kind: 'dip', source: src.key })
        done.push(tr('dips through {name}', { name: src.name }))
      }
      const sting = defined({
        player: a.player !== undefined ? numbered(a.player, view.players.length, 'media player') : undefined,
        triggerMs: a.cutAt !== undefined ? ms(a.cutAt) : undefined,
        mixMs: a.mixSeconds !== undefined ? ms(a.mixSeconds) : undefined
      })
      if (Object.keys(sting).length) {
        if (!t.sting) throw new ActionError('This switcher has no stinger transition.')
        await press(env, { kind: 'sting', set: sting })
        done.push(tr('the sting’s settings'))
      }
      if (a.background !== undefined) {
        await press(env, { kind: 'next', part: 'background', on: a.background === true })
        done.push(a.background ? tr('background in') : tr('background out'))
      }
      if (a.key !== undefined) {
        const key = numbered(a.key, view.keys.length, 'key')
        await press(env, { kind: 'next', part: key, on: a.keyOn !== false })
        done.push(a.keyOn !== false ? tr('key {n} in', { n: key + 1 }) : tr('key {n} out', { n: key + 1 }))
      }
      if (a.preview !== undefined) {
        await press(env, { kind: 'previewTransition', on: a.preview === true })
        done.push(a.preview ? tr('on Preview') : tr('on air'))
      }
      if (!done.length) throw new ActionError('Say what to change: style, pattern, move, seconds, background, key with keyOn, or preview.')
      return { summary: tr('Next transition: {changes}', { changes: done.join(', ') }), link: liveLink() }
    }
  },
  {
    name: 'switcher_fader',
    domain: 'live',
    summary: 'Move the fader bar to a point of the transition, as a hand on it does: 100 takes it to air.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:command'],
    notes: 'percent 0 is where the bar rests; part-way holds the transition there (a slow mix by hand); 100 completes it.',
    args: object({ percent: num('How far through the transition, 0 to 100.', { minimum: 0, maximum: 100 }) }),
    async run(a, env) {
      await switcher(env)
      const p = Number(a.percent)
      await press(env, { kind: 'position', position: p / 100 })
      return { summary: p >= 100 ? tr('Took the transition to air with the fader') : tr('Fader at {percent}%', { percent: Math.round(p) }), link: liveLink() }
    }
  },
  {
    name: 'fade_to_black',
    domain: 'live',
    summary: 'FTB: fade the whole program to black, or back up from black; or set how long that takes.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:command'],
    notes: 'What is streamed and recorded, not the church’s screens: clear takes those down.',
    args: object({ on: opt(bool('Black, or back up; the other of the two when left out.')), seconds: secondsField('How long the fade takes. Alone, it only sets that.') }),
    async run(a, env) {
      const { fade } = await switcher(env)
      if (a.seconds !== undefined) await press(env, { kind: 'fadeRate', ms: ms(a.seconds) })
      if (a.seconds !== undefined && a.on === undefined) return { summary: tr('Fade to black takes {seconds}s', { seconds: Number(a.seconds) }), link: liveLink() }
      const black = fade.active ? !fade.black : fade.black
      if (a.on === black) return { summary: black ? tr('The program is already black') : tr('The program is not black'), link: liveLink() }
      await press(env, { kind: 'fadeToBlack' })
      return { summary: black ? tr('Fading up from black') : tr('Fading to black'), link: liveLink() }
    }
  },
  {
    name: 'switcher_key',
    domain: 'live',
    summary: 'An upstream key: on or off air, its type (luma, chroma, pattern, DVE), what fills it, and its settings.',
    risk: 'live',
    riskFor: (a) => (a.on === undefined ? 'change' : 'live'),
    runs: 'main',
    ipc: ['stream:command'],
    notes:
      'A DVE key is a picture in a box: position puts it in a corner or a half, box anywhere. chroma cuts a color out (a green screen), luma what is dark, pattern a shape. Giving chroma, pattern, luma or box settings without type leaves the type as it is. ' +
      'source "slides" keys the slides’ screen; read scope "live" lists what a key can take (keySources).',
    args: object({
      key: opt(int('Key number, from 1 (the first when left out).')),
      on: opt(bool('On air.')),
      type: opt(oneOf(ids(KEY_TYPES), 'Kind of key.')),
      source: opt(nullable(str('What fills it: a source’s name or key; null for nothing.'))),
      keySource: opt(nullable(str('luma: a separate source for the hole; null for the fill’s own.'))),
      position: opt(oneOf(ids(PIP_POSITIONS), 'dve: one of the picture in picture places.')),
      box: opt(shape({ ...BOX, border: opt(BORDER) }, 'dve: its place, size, crop and border.')),
      chroma: opt(
        shape(
          {
            color: opt(str('The color cut out, #rrggbb.')),
            foreground: part('How solid the rest stays, 0 to 1.'),
            background: part('How much of what is near the color goes, 0 to 1.'),
            edge: part('The edge moved in or out; 0.5 is as cut.'),
            spill: part('The color taken out of what stays, 0 to 1.'),
            flare: part('Its haze over the picture taken out, 0 to 1.')
          },
          'chroma: the color and how much goes with it.'
        )
      ),
      luma: opt(LUMA),
      pattern: opt(
        shape(
          {
            pattern: opt(oneOf(ids(WIPE_PATTERNS), 'The shape.')),
            size: part('0 to 1.'),
            softness: opt(num('0 to 0.5.', { minimum: 0, maximum: 0.5 })),
            x: part('Across, 0 to 1.'),
            y: part('Down, 0 to 1.'),
            invert: opt(bool('Outside the shape instead of inside.'))
          },
          'pattern: the shape shown.'
        )
      )
    }),
    async run(a, env) {
      const view = await switcher(env)
      const key = numbered(a.key, view.keys.length, 'key')
      const place = PIP_POSITIONS.find((p) => p.id === a.position)?.place
      const box = a.box as Record<string, unknown> | undefined
      const type = a.type ?? (place ? 'dve' : undefined)
      const set = defined({
        type: type as never,
        fill: a.source !== undefined ? keySource(view, a.source) : undefined,
        key: a.keySource !== undefined ? keySource(view, a.keySource) : undefined,
        chroma: a.chroma as never,
        luma: a.luma as never,
        pattern: a.pattern as never,
        dve: place || box ? { ...place, ...box } : undefined
      })
      const done: string[] = []
      if (Object.keys(set).length) {
        await press(env, { kind: 'key', key, set })
        if (type !== undefined) done.push(labelOf(KEY_TYPES, String(type)))
        if (set.fill !== undefined) done.push(set.fill ? sourceName(set.fill, [...view.sources, ...view.keySources]) : tr('nothing in it'))
        if (a.position !== undefined) done.push(labelOf(PIP_POSITIONS, String(a.position)).toLowerCase())
        if (!done.length) done.push(tr('settings changed'))
      }
      if (a.on !== undefined) {
        if (a.on === true && (set.fill === undefined ? view.keys[key].fill : set.fill) === null) throw new ActionError(`Key ${key + 1} has nothing in it: give source.`)
        await press(env, { kind: 'keyOnAir', key, on: a.on === true })
        done.push(a.on ? tr('on air') : tr('off air'))
      }
      if (!done.length) throw new ActionError('Say what to change: on, type, source, position, or the settings of its type.')
      return { summary: tr('Key {n}: {changes}', { n: key + 1, changes: done.join(', ') }), link: liveLink() }
    }
  },
  {
    name: 'picture_in_picture',
    domain: 'live',
    summary: 'Picture in picture: a source in a corner or half of the program (Key 1 as a box), on or off.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:command'],
    args: object({ on: opt(bool('On air.')), position: opt(oneOf(ids(PIP_POSITIONS), 'Where it goes.')), source: opt(str('What is in it: a source’s name or key.')) }),
    async run(a, env) {
      const view = await switcher(env)
      if (!view.keys.length) throw new ActionError('The switcher has no key.')
      if (a.on === undefined && a.position === undefined && a.source === undefined) throw new ActionError('Say on, position or source.')
      const src = a.source !== undefined ? pickSource(a.source, [...view.sources, ...view.keySources]) : null
      if (src) await press(env, { kind: 'key', key: 0, set: { type: 'dve', fill: src.key } })
      if (a.on !== undefined || a.position !== undefined) await press(env, { kind: 'pip', ...defined({ on: a.on as boolean | undefined, position: a.position as never }) })
      return {
        summary: `${tr('Picture in picture')}: ${[src?.name, a.position !== undefined ? labelOf(PIP_POSITIONS, String(a.position)).toLowerCase() : '', a.on !== undefined ? (a.on ? tr('on air') : tr('off air')) : ''].filter(Boolean).join(', ')}`,
        link: liveLink()
      }
    }
  },
  {
    name: 'switcher_dsk',
    domain: 'live',
    summary: 'A downstream key, over everything (lyrics, scripture, a logo): on, off, auto (fade it in or out), tie or untie, and what is in it.',
    risk: 'live',
    riskFor: (a) => (a.action === undefined || a.action === 'tie' || a.action === 'untie' ? 'change' : 'live'),
    runs: 'main',
    ipc: ['stream:command'],
    notes:
      'On this computer, fill it with a screen (read scope "live": keySources) to put that screen’s lyrics, scripture and props over the cameras, on a clear background. tie: it goes with the next transition.',
    args: object({
      dsk: opt(int('Downstream key number, from 1 (the first when left out).')),
      action: opt(oneOf(['on', 'off', 'auto', 'tie', 'untie'], 'What to do.')),
      source: opt(nullable(str('What fills it: a screen, or a source’s name or key; null for nothing.'))),
      keySource: opt(nullable(str('A separate source for the hole; null for the fill’s own.'))),
      seconds: secondsField('How long auto takes.'),
      luma: opt(LUMA)
    }),
    async run(a, env) {
      const view = await switcher(env)
      const dsk = numbered(a.dsk, view.dsks.length, 'downstream key')
      const set = defined({
        fill: a.source !== undefined ? keySource(view, a.source) : undefined,
        key: a.keySource !== undefined ? keySource(view, a.keySource) : undefined,
        luma: a.luma as never,
        rateMs: a.seconds !== undefined ? ms(a.seconds) : undefined
      })
      const done: string[] = []
      if (Object.keys(set).length) {
        await press(env, { kind: 'dsk', dsk, set })
        done.push(set.fill ? sourceName(set.fill, [...view.sources, ...view.keySources]) : set.fill === null ? tr('nothing in it') : tr('settings changed'))
      }
      const action = a.action as string | undefined
      if (action) {
        if ((action === 'on' || action === 'auto') && (set.fill === undefined ? view.dsks[dsk].fill : set.fill) === null) throw new ActionError(`DSK ${dsk + 1} has nothing in it: give source, such as the screen with the lyrics.`)
        await press(
          env,
          action === 'auto' ? { kind: 'dskAuto', dsk } : action === 'tie' || action === 'untie' ? { kind: 'dskTie', dsk, on: action === 'tie' } : { kind: 'dskOnAir', dsk, on: action === 'on' }
        )
        done.push({ on: tr('on air'), off: tr('off air'), auto: tr('auto'), tie: tr('tied'), untie: tr('untied') }[action] ?? action)
      }
      if (!done.length) throw new ActionError('Say action, source or seconds.')
      return { summary: tr('DSK {n}: {changes}', { n: dsk + 1, changes: done.join(', ') }), link: liveLink() }
    }
  },
  {
    name: 'super_source',
    domain: 'live',
    summary: 'The super source: up to four sources in boxes over a background, as one picture. Its layout, background, border, and one box at a time.',
    risk: 'change',
    runs: 'main',
    ipc: ['stream:command'],
    notes: 'It shows when it is put on air: cut_to_source "Super source".',
    args: object({
      layout: opt(oneOf(ids(SUPER_LAYOUTS), 'Lay the boxes out one of these ways.')),
      background: opt(nullable(str('The source behind the boxes.'))),
      border: opt(BORDER),
      box: opt(int('The box the fields below set, from 1.')),
      on: opt(bool('box: shown.')),
      source: opt(nullable(str('box: what is in it.'))),
      ...BOX
    }),
    async run(a, env) {
      const view = await switcher(env)
      if (!view.super) throw new ActionError('This switcher has no super source.')
      const inside = view.sources.filter((s) => s.kind !== 'super')
      const from = (ref: unknown): StreamSourceKey | null => (ref === null ? null : pickSource(ref, inside).key)
      const done: string[] = []
      if (a.layout !== undefined || a.background !== undefined || a.border !== undefined) {
        await press(env, { kind: 'super', set: defined({ layout: a.layout as string | undefined, background: a.background !== undefined ? from(a.background) : undefined, border: a.border as never }) })
        done.push(a.layout !== undefined ? labelOf(SUPER_LAYOUTS, String(a.layout)).toLowerCase() : tr('its background and border'))
      }
      const set = defined({
        on: a.on as boolean | undefined,
        source: a.source !== undefined ? from(a.source) : undefined,
        x: a.x as number | undefined,
        y: a.y as number | undefined,
        size: a.size as number | undefined,
        crop: a.crop as never
      })
      if (Object.keys(set).length) {
        const box = numbered(a.box, view.super.boxes.length, 'box')
        // What is put in a box is put there to be seen.
        await press(env, { kind: 'superBox', box, set: { ...(set.source && set.on === undefined ? { on: true } : {}), ...set } })
        done.push([tr('box {n}', { n: box + 1 }), set.source ? sourceName(set.source, view.sources) : '', set.on === false ? tr('off') : ''].filter(Boolean).join(' '))
      }
      if (!done.length) throw new ActionError('Say layout, background, border, or a box with what to change.')
      return { summary: tr('Super source: {changes}', { changes: done.join(', ') }), link: liveLink() }
    }
  },
  {
    name: 'switcher_media_player',
    domain: 'live',
    summary: 'A media player of the switcher (MP1, MP2): the picture or video in it, play or stop, and Loop.',
    risk: 'change',
    runs: 'main',
    ipc: ['stream:command'],
    notes:
      'media is a file of the media library (read scope "media"); an ATEM takes PNG and JPEG pictures from there into its media pool, and also what is in the pool (read scope "live": pool). It shows when the player is put on air: cut_to_source "Media player 1".',
    args: object({
      player: opt(int('Media player number, from 1 (the first when left out).')),
      media: opt(nullable(str('The file: its name or id; null for none.'))),
      playing: opt(bool('Play a video, or stop it.')),
      begin: opt(bool('true takes a video back to its beginning; it plays on from there if it was playing.')),
      loop: opt(bool('Loop.'))
    }),
    async run(a, env) {
      const view = await switcher(env)
      const player = numbered(a.player, view.players.length, 'media player')
      const done: string[] = []
      let media: string | null | undefined
      if (a.media !== undefined) {
        const text = String(a.media ?? '').trim()
        const pooled = view.pool?.find((m) => m.id === text) ?? view.pool?.find((m) => norm(m.name) === norm(text))
        if (a.media === null) media = null
        else if (pooled) media = pooled.id
        else {
          const asset = await R.media(env, a.media)
          if (asset.kind === 'audio') throw new ActionError(`${q(asset.name)} is an audio file: play_audio plays it.`)
          media = asset.id
          done.push(q(asset.name))
        }
        if (pooled) done.push(q(pooled.name))
        if (media === null) done.push(tr('nothing in it'))
      }
      if (typeof a.loop === 'boolean') done.push(a.loop ? tr('Loop on') : tr('Loop off'))
      if (a.begin === true) done.push(tr('at its beginning'))
      if (typeof a.playing === 'boolean') done.push(a.playing ? tr('playing') : tr('stopped'))
      if (!done.length) throw new ActionError('Say media, playing, begin or loop.')
      await press(env, {
        kind: 'player',
        player,
        ...(media !== undefined ? { media } : {}),
        ...defined({ playing: a.playing as boolean | undefined, loop: a.loop as boolean | undefined, begin: a.begin === true ? true : undefined })
      })
      return { summary: tr('Media player {n}: {changes}', { n: player + 1, changes: done.join(', ') }), link: liveLink() }
    }
  },
  {
    name: 'switcher_color',
    domain: 'live',
    summary: 'The color of a color generator (Color 1, Color 2), for a plain background or a dip.',
    risk: 'change',
    runs: 'main',
    ipc: ['stream:command'],
    args: object({ generator: int('1 or 2.'), color: str('Hex color, #rrggbb.') }),
    async run(a, env) {
      const view = await switcher(env)
      const color = numbered(a.generator, view.colors.length, 'color generator')
      const value = String(a.color).trim()
      if (!/^#[0-9a-f]{6}$/i.test(value)) throw new ActionError('color must be hex, such as #1a1a1a.')
      await press(env, { kind: 'color', color, value })
      return { summary: tr('Color {n} is {color}', { n: color + 1, color: value.toLowerCase() }), link: liveLink() }
    }
  },
  {
    name: 'live_audio',
    domain: 'live',
    summary: 'The Live page’s audio mixer: an input on, off or following its picture (AFV), its level and delay; the master level; the headphones.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:command'],
    notes: 'What the stream and the recording hear, not the speakers in the room. The sound of the slides’ videos is the channel "Slides", off until it is turned on.',
    args: object({
      channel: str('An audio input’s name or id (read scope "live": audio), "master" or "headphones".'),
      mix: opt(oneOf(['on', 'off', 'afv'], 'On, off, or audio follows video. Headphones take on and off.')),
      levelDb: opt(num(`Level in dB, ${GAIN_DB.min} (silent) to +${GAIN_DB.max}; 0 is as it comes.`, { minimum: GAIN_DB.min, maximum: GAIN_DB.max })),
      delayMs: opt(int('Delay, to line the sound up with the picture.', { minimum: 0, maximum: DELAY_MS_MAX })),
      device: opt(str('headphones: the sound output they are plugged into, by its system name; "" for the system’s own.'))
    }),
    async run(a, env) {
      const { audio, sources } = await switcher(env)
      if (!audio) throw new ActionError('This switcher has no audio mixer.')
      const text = String(a.channel ?? '').trim()
      const said = [a.mix === 'afv' ? tr('follows its picture') : a.mix === 'on' ? tr('on') : a.mix === 'off' ? tr('off') : '', a.levelDb !== undefined ? `${Number(a.levelDb)} dB` : '', a.delayMs !== undefined ? tr('{ms} ms delay', { ms: Number(a.delayMs) }) : ''].filter(Boolean).join(', ')
      const want = norm(text)
      if (want === 'master' || want === 'master level') {
        if (a.levelDb === undefined || a.mix !== undefined || a.delayMs !== undefined) throw new ActionError('The master has a level: give levelDb alone.')
        await press(env, { kind: 'master', gainDb: Number(a.levelDb) })
        return { summary: tr('Master: {said}', { said }), link: liveLink() }
      }
      if (want === 'headphones' || want === 'headphone') {
        if (!audio.headphones) throw new ActionError('This switcher’s headphones cannot be set from here.')
        if (a.mix === 'afv' || a.delayMs !== undefined) throw new ActionError('The headphones take mix on or off, levelDb and device.')
        const set = defined({ on: a.mix === undefined ? undefined : a.mix === 'on', gainDb: a.levelDb as number | undefined, device: a.device as string | undefined })
        if (!Object.keys(set).length) throw new ActionError('Say mix (on, off), levelDb or device.')
        await press(env, { kind: 'headphones', ...set })
        return { summary: tr('Headphones: {changes}', { changes: said || tr('output changed') }), link: liveLink() }
      }
      // An ATEM's channels are its inputs: known by a camera's name as well as their own.
      const camera = sources.find((s) => norm(s.long) === want || norm(s.short) === want)?.key
      const own = audio.channels.filter((c) => c.id === text || norm(c.name) === want)
      const hits = own.length ? own : audio.channels.filter((c) => camera !== undefined && c.source === camera)
      if (hits.length !== 1) {
        throw new ActionError(`${hits.length ? 'More than one channel is' : 'No channel is'} called ${q(text)}. They are: ${audio.channels.map((c) => `${c.name} (${c.id})`).join(', ')}, master, headphones.`)
      }
      if (!said) throw new ActionError('Say mix (on, off, afv), levelDb or delayMs.')
      if (a.delayMs !== undefined && hits[0].delayMs === null) throw new ActionError(`${hits[0].name} cannot be delayed on this switcher.`)
      await press(env, { kind: 'audio', channel: hits[0].id, ...defined({ mix: a.mix as never, gainDb: a.levelDb as number | undefined, delayMs: a.delayMs as number | undefined }) })
      return { summary: tr('{name}: {said}', { name: hits[0].name, said }), link: liveLink() }
    }
  },
  {
    name: 'camera_control',
    domain: 'live',
    summary: 'A camera’s picture: gain, black level, iris, shutter, focus, zoom, white balance, tint, contrast or saturation; automatic where it can be; or reset it.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:command'],
    notes: 'A camera has the controls read scope "live" lists for it (cameras). On this computer the picture is changed wherever the camera shows: the screens too.',
    args: object({
      camera: str('The camera: its name, key, or button number.'),
      control: opt(oneOf(ids(CAMERA_CONTROLS), 'What to set.')),
      value: part('Where to set it, 0 to 1 (gain, black level, contrast and saturation: 0.5 is as the camera gives it).'),
      step: opt(int('Or this many presses of ▲ (or of ▼, below 0).', { minimum: -40, maximum: 40 })),
      auto: opt(bool('The camera sets it itself, once or always as it does.')),
      reset: opt(bool('Everything back to how the camera gives it.'))
    }),
    async run(a, env) {
      const view = await switcher(env)
      const cam = pickSource(a.camera, view.sources, 'camera')
      const has = view.cameras[cam.key]
      if (!has) throw new ActionError(`${cam.name} has no controls to set.`)
      if (a.reset === true) {
        await press(env, { kind: 'cameraReset', source: cam.key })
        return { summary: tr('Reset {name}', { name: cam.name }), link: liveLink() }
      }
      const control = has.find((c) => c.id === a.control)
      if (!control) throw new ActionError(`${a.control ? `${cam.name} has no ${labelOf(CAMERA_CONTROLS, String(a.control)).toLowerCase()} to set` : 'Say which control'}. It has: ${has.map((c) => c.id).join(', ')}.`)
      const set = defined({ value: a.value as number | undefined, step: a.step as number | undefined, auto: a.auto as boolean | undefined })
      if (!Object.keys(set).length) throw new ActionError('Say value, step or auto.')
      if (a.auto === true && control.auto === null) throw new ActionError(`${cam.name} does not set its ${labelOf(CAMERA_CONTROLS, control.id).toLowerCase()} by itself.`)
      await press(env, { kind: 'camera', source: cam.key, control: control.id, ...set })
      const after = (await stateOf(env)).switcher.cameras[cam.key]?.find((c) => c.id === control.id)
      return { summary: `${cam.name}: ${labelOf(CAMERA_CONTROLS, control.id).toLowerCase()} ${after?.auto ? tr('automatic') : (after?.text ?? '')}`.trim(), link: liveLink() }
    }
  },
  {
    name: 'switcher_output',
    domain: 'live',
    summary: 'Video out: what one of the switcher’s outputs shows (program, preview, multiview, clean feed or a source).',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:command'],
    args: object({ output: str('The output: its name or id (read scope "live": outputs).'), source: str('What it shows.') }),
    async run(a, env) {
      const view = await switcher(env)
      const text = String(a.output ?? '').trim()
      const out = view.outs.find((o) => o.id === text) ?? view.outs.find((o) => norm(o.name) === norm(text)) ?? (/^\d+$/.test(text) ? view.outs[Number(text) - 1] : undefined)
      if (!out) throw new ActionError(view.outs.length ? `There is no output ${q(text)}. There are: ${view.outs.map((o) => o.name).join(', ')}.` : 'The switcher has no outputs to set.')
      const src = pickSource(a.source, view.outSources)
      await press(env, { kind: 'out', out: out.id, source: src.key })
      return { summary: tr('{name} shows {name2}', { name: out.name, name2: src.name }), link: liveLink() }
    }
  },
  {
    name: 'switcher_macro',
    domain: 'live',
    summary: 'Run one of the switcher’s macros by name or number, or stop the one running; on an ATEM, record a new one.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:command'],
    notes: 'With this computer as the switcher these are AutoSermon’s own macros (run_macro runs them too). record: what is done on the ATEM from then on goes into the macro, until stop.',
    args: object({ macro: opt(str('Macro name, or number from 1.')), stop: opt(bool('Stop the macro running, or the recording of one.')), record: opt(str('Record a new macro with this name, in the place macro gives or the first free one.')) }),
    async run(a, env) {
      const view = await switcher(env)
      const text = String(a.macro ?? '').trim()
      if (a.stop === true) {
        if (view.macroRecording !== null) {
          await press(env, { kind: 'macroRecordStop' })
          return { summary: tr('Saved the macro'), link: liveLink() }
        }
        await press(env, { kind: 'macroStop' })
        return { summary: tr('Stopped the macro'), link: liveLink() }
      }
      if (a.record !== undefined) {
        if (view.kind !== 'atem') throw new ActionError('Macros on this computer are made with create_macro.')
        const used = new Set(view.macros.map((m) => m.id))
        const free = Array.from({ length: 100 }, (_, i) => String(i)).find((id) => !used.has(id))
        const id = /^\d+$/.test(text) ? String(Number(text) - 1) : free
        if (id === undefined) throw new ActionError('The switcher has no free macro.')
        await press(env, { kind: 'macroRecord', id, name: String(a.record).trim() || `Macro ${Number(id) + 1}` })
        return { summary: tr('Recording the macro {record}: stop saves it', { record: q(String(a.record)) }), link: liveLink() }
      }
      const named = view.macros.filter((m) => norm(m.name) === norm(text))
      const macro = /^\d+$/.test(text) ? (view.kind === 'atem' ? view.macros.find((m) => m.id === String(Number(text) - 1)) : view.macros[Number(text) - 1]) : named[0]
      if (!macro) {
        throw new ActionError(`The switcher has no macro ${q(text)}. It has: ${view.macros.map((m, i) => `${view.kind === 'atem' ? Number(m.id) + 1 : i + 1} ${m.name}`).join(', ') || 'none'}.`)
      }
      await press(env, { kind: 'macro', id: macro.id })
      return { summary: tr('Ran the macro {name}', { name: q(macro.name) }), link: liveLink() }
    }
  },

  /* ------------------------------------------------------------------ ATEM */
  {
    name: 'connect_atem',
    domain: 'live',
    summary: 'Use an ATEM as the switcher and connect to it (at the saved address, or this one, which is then saved).',
    risk: 'change',
    runs: 'main',
    ipc: ['atem:connect'],
    args: object({ address: opt(str('IP address, such as 192.168.10.240.')) }),
    async run(a, env) {
      const address = typeof a.address === 'string' ? a.address.trim() : ''
      if (!address && !streamSettings(env).atem.address) throw new ActionError('Give the switcher’s IP address.')
      if (streamSettings(env).switcher !== 'atem') {
        remember(env, 'settings', 'stream.switcher', { stream: { switcher: streamSettings(env).switcher, sender: streamSettings(env).sender } })
        await env.ctx.invoke('settings:patch', { stream: { switcher: 'atem', sender: 'atem' } } as never)
      }
      const view = await env.ctx.invoke('atem:connect', address || undefined)
      return { summary: view.status === 'connected' ? tr('Connected to {model}', { model: view.model }) : tr('Connecting to {address}', { address: view.address }), data: { status: view.status }, link: liveLink() }
    }
  },
  {
    name: 'disconnect_atem',
    domain: 'live',
    summary: 'Disconnect from the ATEM switcher.',
    risk: 'change',
    runs: 'main',
    ipc: ['atem:disconnect'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('atem:disconnect')
      return { summary: tr('Disconnected from the switcher'), link: liveLink() }
    }
  },
  {
    name: 'atem_multiview_window',
    domain: 'live',
    summary: 'Choose what one window of the ATEM’s multiview shows (window 1 is the first).',
    risk: 'change',
    runs: 'main',
    ipc: ['stream:command'],
    args: object({ window: int('Window number, from 1.'), source: str('Input: its name, short name or number.') }),
    async run(a, env) {
      const view = await needAtem(env)
      const window = numbered(a.window, view.multiview?.windows.length ?? 0, 'multiview window')
      const src = pickSource(a.source, view.sources)
      await press(env, { kind: 'multiviewWindow', window: view.multiview!.windows[window].index, source: src.key })
      return { summary: tr('Multiview window {n} shows {name}', { n: window + 1, name: src.name }), link: liveLink() }
    }
  },

  /* ------------------------------------------------------------- the rules */
  {
    name: 'add_switch_rule',
    domain: 'live',
    summary: 'Add an automatic-switching rule: cover (nobody on a camera: cut away), activity (movement: cut to it) or event (the app does something: cut).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    notes: 'Sources may be parts: "lead" (the lead camera), "media" (the media feed), "cameras" (any other camera, activity only). Rules run in order; the first that wants a source wins.',
    args: object({
      kind: oneOf(['cover', 'activity', 'event'], 'Which kind.'),
      watch: opt(str('cover: the camera watched for nobody (default lead).')),
      to: opt(str('cover, event: what to cut to (default media).')),
      sources: opt(str('activity: the camera watched for movement (default cameras).')),
      level: opt(oneOf(['low', 'medium', 'high'], 'activity: how much movement.')),
      event: opt(oneOf(STREAM_EVENTS, 'event: what the app does.')),
      afterSeconds: opt(num('cover: seconds empty; activity: seconds moving.')),
      backSeconds: opt(num('cover: seconds someone is back before returning.')),
      maxSeconds: opt(num('activity: the longest shot.')),
      holdSeconds: opt(num('event: seconds held.'))
    }),
    async run(a, env) {
      const s = streamSettings(env)
      if (s.auto.rules.length >= MAX_RULES) throw new ActionError(`There can be ${MAX_RULES} rules.`)
      const id = makeId()
      let rule: SwitchRule
      if (a.kind === 'cover') {
        rule = {
          id,
          enabled: true,
          kind: 'cover',
          watch: await ruleSource(env, a.watch ?? 'lead'),
          to: await ruleSource(env, a.to ?? 'media'),
          afterSeconds: a.afterSeconds !== undefined ? secondsArg(a.afterSeconds, 'afterSeconds', 1, 600) : 6,
          backSeconds: a.backSeconds !== undefined ? secondsArg(a.backSeconds, 'backSeconds', 0, 600) : 3
        }
      } else if (a.kind === 'activity') {
        rule = {
          id,
          enabled: true,
          kind: 'activity',
          sources: [await ruleSource(env, a.sources ?? 'cameras', true)],
          level: (a.level as 'low' | 'medium' | 'high') ?? 'medium',
          afterSeconds: a.afterSeconds !== undefined ? secondsArg(a.afterSeconds, 'afterSeconds', 0, 120) : 2,
          maxSeconds: a.maxSeconds !== undefined ? secondsArg(a.maxSeconds, 'maxSeconds', 2, 600) : 12
        }
      } else {
        if (!a.event) throw new ActionError(`Say which event: ${STREAM_EVENTS.join(', ')}.`)
        rule = {
          id,
          enabled: true,
          kind: 'event',
          event: a.event as StreamAppEvent,
          to: await ruleSource(env, a.to ?? 'media'),
          holdSeconds: a.holdSeconds !== undefined ? secondsArg(a.holdSeconds, 'holdSeconds', 1, 3600) : 10
        }
      }
      const auto = coerceAutoSwitch({ ...s.auto, rules: [...s.auto.rules, rule] })
      await patchStream(env, 'auto.rules', { auto: s.auto }, { auto })
      const state = await stateOf(env)
      return { summary: tr('Added rule {n}: {rule}', { n: auto.rules.length, rule: ruleWords(rule, state) }), data: { id }, link: settingsLink('Automatic switching') }
    }
  },
  {
    name: 'update_switch_rule',
    domain: 'live',
    summary: 'Change an automatic-switching rule: switch it on or off, or change its sources and seconds.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({
      rule: str('Rule: its number from 1, or id.'),
      enabled: opt(bool('On or off.')),
      watch: opt(str('cover: the camera watched.')),
      to: opt(str('cover, event: what to cut to.')),
      sources: opt(str('activity: the camera watched.')),
      level: opt(oneOf(['low', 'medium', 'high'], 'activity: how much movement.')),
      event: opt(oneOf(STREAM_EVENTS, 'event: what the app does.')),
      afterSeconds: opt(num('Seconds.')),
      backSeconds: opt(num('Seconds.')),
      maxSeconds: opt(num('Seconds.')),
      holdSeconds: opt(num('Seconds.'))
    }),
    async run(a, env) {
      const s = streamSettings(env)
      const { rule, index } = findRule(env, a.rule)
      const next: SwitchRule = { ...rule } as SwitchRule
      if (a.enabled !== undefined) next.enabled = a.enabled === true
      if (next.kind === 'cover') {
        if (a.watch !== undefined) next.watch = await ruleSource(env, a.watch)
        if (a.to !== undefined) next.to = await ruleSource(env, a.to)
        if (a.afterSeconds !== undefined) next.afterSeconds = secondsArg(a.afterSeconds, 'afterSeconds', 1, 600)
        if (a.backSeconds !== undefined) next.backSeconds = secondsArg(a.backSeconds, 'backSeconds', 0, 600)
      } else if (next.kind === 'activity') {
        if (a.sources !== undefined) next.sources = [await ruleSource(env, a.sources, true)]
        if (a.level !== undefined) next.level = a.level as 'low'
        if (a.afterSeconds !== undefined) next.afterSeconds = secondsArg(a.afterSeconds, 'afterSeconds', 0, 120)
        if (a.maxSeconds !== undefined) next.maxSeconds = secondsArg(a.maxSeconds, 'maxSeconds', 2, 600)
      } else {
        if (a.event !== undefined) next.event = a.event as StreamAppEvent
        if (a.to !== undefined) next.to = await ruleSource(env, a.to)
        if (a.holdSeconds !== undefined) next.holdSeconds = secondsArg(a.holdSeconds, 'holdSeconds', 1, 3600)
      }
      const rules = s.auto.rules.map((r, i) => (i === index ? next : r))
      await patchStream(env, 'auto.rules', { auto: s.auto }, { auto: coerceAutoSwitch({ ...s.auto, rules }) })
      const state = await stateOf(env)
      return { summary: next.enabled ? tr('Rule {n}: {rule}', { n: index + 1, rule: ruleWords(next, state) }) : tr('Rule {n} (off): {rule}', { n: index + 1, rule: ruleWords(next, state) }), link: settingsLink('Automatic switching') }
    }
  },
  {
    name: 'move_switch_rule',
    domain: 'live',
    summary: 'Move an automatic-switching rule up or down the order (the first that wants a source wins).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ rule: str('Rule: its number from 1, or id.'), to: int('Its new place, from 1.') }),
    async run(a, env) {
      const s = streamSettings(env)
      const { rule, index } = findRule(env, a.rule)
      const to = Math.min(s.auto.rules.length, Math.max(1, Math.round(Number(a.to)))) - 1
      const rules = s.auto.rules.filter((_, i) => i !== index)
      rules.splice(to, 0, rule)
      await patchStream(env, 'auto.rules', { auto: s.auto }, { auto: { ...s.auto, rules } })
      return { summary: tr('Moved rule {n} to {to}', { n: index + 1, to: to + 1 }), link: settingsLink('Automatic switching') }
    }
  },
  {
    name: 'remove_switch_rule',
    domain: 'live',
    summary: 'Remove an automatic-switching rule.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ rule: str('Rule: its number from 1, or id.') }),
    async run(a, env) {
      const s = streamSettings(env)
      const { index } = findRule(env, a.rule)
      await patchStream(env, 'auto.rules', { auto: s.auto }, { auto: { ...s.auto, rules: s.auto.rules.filter((_, i) => i !== index) } })
      return { summary: tr('Removed rule {n}', { n: index + 1 }), link: settingsLink('Automatic switching') }
    }
  }
]
