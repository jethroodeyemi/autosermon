/**
 * The stream: going live and ending it, switching cameras on this computer
 * or an ATEM, automatic switching and its rules, the overlay, and the rest
 * of an ATEM's panel — keys, downstream keys, fade to black, the transition,
 * macros, recording, the audio mixer and the multiview (the Stream screen and
 * Settings › Stream).
 *
 * The stream key is the church's secret: it is typed into Settings › Stream
 * by the operator and never passes through the assistant.
 */
import type { AtemCommand, StreamAppEvent, StreamCamera, StreamSettings, StreamSourceKey, StreamState, SwitchRule } from '@shared/types'
import { MAX_CAMERAS, MAX_RULES, STREAM_EVENTS, coerceAutoSwitch, sourceName } from '@shared/stream'
import { makeId } from '@shared/defaults'
import { link, q, remember } from '../helpers'
import { bool, int, num, object, oneOf, opt, str } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

const streamLink = link('Stream', { kind: 'screen', screen: 'stream' })
const settingsLink = (tab?: string): ReturnType<typeof link> => link('Settings', { kind: 'settings', page: 'stream', ...(tab ? { tab } : {}) })

const stateOf = (env: ActionEnv): Promise<StreamState> => env.ctx.invoke('stream:state')
const streamSettings = (env: ActionEnv): StreamSettings => env.ctx.settings().stream

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const DEVICE_INDEX = int('Which of the devices with that same name, from 0 in read scope "devices" order: 1 for the second of two identical cameras.', { minimum: 0, maximum: 63 })

/** A device index as settings keep it: absent for the first device of a name. */
const deviceIndexOf = (raw: unknown): number | undefined => {
  if (raw === undefined || raw === null || raw === 0) return undefined
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > 63) throw new ActionError('deviceIndex takes a whole number: 0 for the first device of that name, 1 for the second.')
  return raw
}

/**
 * A source on the switcher, by its key ("cam:…", "atem:3"), its name
 * ("Pulpit", "Camera 3"), an ATEM short name ("Cam3") or an ATEM input
 * number. A name two sources share is not guessed between.
 */
export const sourceFor = async (env: ActionEnv, ref: unknown): Promise<{ key: StreamSourceKey; name: string }> => {
  const state = await stateOf(env)
  const text = String(ref ?? '').trim()
  if (!text) throw new ActionError('Name the source: a camera, the slides, or an ATEM input.')
  if (!state.sources.length) {
    throw new ActionError(
      streamSettings(env).switcher === 'atem' ? 'No switcher is connected: connect_atem first.' : 'There are no cameras yet: add_stream_camera first.'
    )
  }
  const exact = state.sources.find((s) => s.key === text)
  if (exact) return exact
  if (/^\d+$/.test(text)) {
    const byNumber = state.sources.find((s) => s.key === `atem:${text}`)
    if (byNumber) return byNumber
  }
  const want = norm(text)
  const short = new Map(state.atem.inputs.map((i) => [`atem:${i.id}`, norm(i.short)]))
  const hits = state.sources.filter((s) => norm(s.name) === want || short.get(s.key) === want)
  if (hits.length === 1) return hits[0]
  if (hits.length > 1) throw new ActionError(`More than one source is called ${q(text)}: use its key (${hits.map((h) => h.key).join(', ')}).`)
  throw new ActionError(`There is no source ${q(text)}. The sources are: ${state.sources.map((s) => `${s.name} (${s.key})`).join(', ')}.`)
}

/** A source a rule or a setting may name: a real one, or a part (@lead, @media, @cameras). */
const ruleSource = async (env: ActionEnv, ref: unknown, allowCameras = false): Promise<StreamSourceKey> => {
  const text = String(ref ?? '').trim()
  const parts: Record<string, StreamSourceKey> = { '@lead': '@lead', lead: '@lead', 'lead camera': '@lead', '@media': '@media', media: '@media', 'media feed': '@media' }
  if (allowCameras) Object.assign(parts, { '@cameras': '@cameras', cameras: '@cameras', 'other cameras': '@cameras', 'any other camera': '@cameras' })
  const part = parts[text.toLowerCase()]
  if (part) return part
  return (await sourceFor(env, text)).key
}

const needAtem = async (env: ActionEnv): Promise<StreamState['atem']> => {
  if (streamSettings(env).switcher !== 'atem') throw new ActionError('The stream switches on this computer, not an ATEM (Settings › Stream › Switcher).')
  const atem = (await stateOf(env)).atem
  if (atem.status !== 'connected') throw new ActionError('No switcher is connected: connect_atem first.')
  return atem
}

const atemCommand = async (env: ActionEnv, command: AtemCommand): Promise<void> => {
  await env.ctx.invoke('atem:command', command)
}

/** An ATEM audio or video input by number, name or short name. */
const atemInput = async (env: ActionEnv, ref: unknown): Promise<{ id: number; name: string }> => {
  const atem = await needAtem(env)
  const text = String(ref ?? '').trim()
  if (/^\d+$/.test(text)) {
    const n = Number(text)
    const i = atem.inputs.find((x) => x.id === n)
    if (i) return { id: i.id, name: i.long }
    const ch = atem.audio?.channels.find((c) => c.input === n)
    if (ch) return { id: ch.input, name: ch.name }
  }
  const want = norm(text)
  const byName = atem.inputs.find((x) => norm(x.long) === want || norm(x.short) === want)
  if (byName) return { id: byName.id, name: byName.long }
  const ch = atem.audio?.channels.find((c) => norm(c.name) === want)
  if (ch) return { id: ch.input, name: ch.name }
  throw new ActionError(`The switcher has no input ${q(text)}.`)
}

const patchStream = async (env: ActionEnv, path: string, before: Partial<StreamSettings>, patch: Partial<StreamSettings>): Promise<void> => {
  remember(env, 'settings', `stream.${path}`, { stream: before })
  await env.ctx.invoke('settings:patch', { stream: patch } as never)
}

const ruleWords = (rule: SwitchRule, names: (k: StreamSourceKey) => string): string => {
  if (rule.kind === 'cover') return `nobody on ${names(rule.watch)} for ${rule.afterSeconds}s: cut to ${names(rule.to)}, back after ${rule.backSeconds}s`
  if (rule.kind === 'activity') return `movement (${rule.level}) on ${rule.sources.map(names).join(', ')} for ${rule.afterSeconds}s: cut to it for up to ${rule.maxSeconds}s`
  return `when ${rule.event}: cut to ${names(rule.to)} for ${rule.holdSeconds}s`
}

const namer = (env: ActionEnv, state: StreamState) => (k: StreamSourceKey): string =>
  sourceName(k, { cameras: streamSettings(env).cameras, atemInputs: state.atem.inputs.map((i) => ({ id: i.id, name: i.long || i.short })) })

const findRule = (env: ActionEnv, ref: unknown): { rule: SwitchRule; index: number } => {
  const rules = streamSettings(env).auto.rules
  const text = String(ref ?? '').trim()
  let index = rules.findIndex((r) => r.id === text)
  if (index < 0 && /^\d+$/.test(text)) index = Number(text) - 1
  const rule = rules[index]
  if (!rule) throw new ActionError(`There is no rule ${q(text)}: rules are numbered from 1 in read scope "stream", or named by id.`)
  return { rule, index }
}

const secondsArg = (v: unknown, what: string, min: number, max: number): number => {
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max) throw new ActionError(`${what} must be between ${min} and ${max} seconds.`)
  return Math.round(n)
}

export const streamActions: ActionSpec[] = [
  /* ------------------------------------------------------------ the stream */
  {
    name: 'start_stream',
    domain: 'stream',
    confirm: true,
    summary: 'Start the live stream: from this computer or the ATEM, to YouTube or the custom server, as Settings › Stream says.',
    risk: 'external',
    runs: 'main',
    ipc: ['stream:start'],
    notes: 'Viewers see it at once. Needs the stream key, typed by the operator in Settings › Stream. The first stream from this computer downloads the encoder (about 30 MB).',
    args: object({}),
    describeCall: (_a, env) => {
      const s = streamSettings(env)
      return `Start streaming to ${s.service === 'youtube' ? 'YouTube' : 'the custom server'}, sent by ${s.sender === 'atem' ? 'the ATEM' : 'this computer'}`
    },
    async run(_a, env) {
      if (!streamSettings(env).hasKey) throw new ActionError('SECRET: the stream key is typed by the operator in Settings › Stream. Open it for them with open_settings {page: "stream"}.')
      const st = await env.ctx.invoke('stream:start')
      return { summary: st.status === 'live' ? 'The stream is live' : 'The stream is starting', data: { status: st.status }, link: streamLink }
    }
  },
  {
    name: 'end_stream',
    domain: 'stream',
    confirm: true,
    summary: 'End the live stream.',
    risk: 'external',
    runs: 'main',
    ipc: ['stream:stop'],
    args: object({}),
    describeCall: () => 'End the live stream; viewers see it end',
    async run(_a, env) {
      await env.ctx.invoke('stream:stop')
      return { summary: 'Ended the stream', link: streamLink }
    }
  },
  {
    name: 'install_stream_encoder',
    domain: 'stream',
    confirm: true,
    summary: 'Download the encoder now (about 30 MB), rather than the first time the stream goes live.',
    risk: 'external',
    runs: 'main',
    ipc: ['stream:installEncoder'],
    args: object({}),
    describeCall: () => 'Download the stream encoder (about 30 MB)',
    async run(_a, env) {
      const st = await env.ctx.invoke('stream:installEncoder')
      if (st.ffmpeg.state !== 'ready') throw new ActionError(st.ffmpeg.error ?? 'The encoder did not download.')
      return { summary: 'The encoder is ready', link: settingsLink() }
    }
  },
  {
    name: 'forget_stream_key',
    domain: 'stream',
    summary: 'Forget the stored stream key (a new one is typed in Settings › Stream).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['stream:clearKey'],
    args: object({}),
    describeCall: () => 'Forget the stored stream key on this computer',
    async run(_a, env) {
      await env.ctx.invoke('stream:clearKey')
      return { summary: 'Forgot the stream key', link: settingsLink() }
    }
  },

  /* ------------------------------------------------------------ switching */
  {
    name: 'cut_to_source',
    domain: 'stream',
    summary: 'Put a source on air: a camera, the slides, or an ATEM input. A cut, or the transition when transition is true.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:program', 'stream:preview', 'stream:transition'],
    args: object({ source: str('Camera or input: its name, key, or ATEM number.'), transition: opt(bool('Use the transition rather than a cut.')) }),
    async run(a, env) {
      const src = await sourceFor(env, a.source)
      if (a.transition === true) {
        await env.ctx.invoke('stream:preview', src.key)
        await env.ctx.invoke('stream:transition')
      } else await env.ctx.invoke('stream:program', src.key)
      return { summary: `${src.name} is on air`, link: streamLink }
    }
  },
  {
    name: 'preview_source',
    domain: 'stream',
    summary: 'Put a source on Preview, ready to take.',
    risk: 'change',
    runs: 'main',
    ipc: ['stream:preview'],
    args: object({ source: str('Camera or input: its name, key, or ATEM number.') }),
    async run(a, env) {
      const src = await sourceFor(env, a.source)
      await env.ctx.invoke('stream:preview', src.key)
      return { summary: `${src.name} is on Preview`, link: streamLink }
    }
  },
  {
    name: 'take_preview',
    domain: 'stream',
    summary: 'Take Preview to air: a cut, or the transition.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:cut', 'stream:transition'],
    args: object({ how: opt(oneOf(['cut', 'transition'], 'A cut (the default) or the transition.')) }),
    async run(a, env) {
      const before = await stateOf(env)
      if (!before.preview) throw new ActionError('Nothing is on Preview.')
      await env.ctx.invoke(a.how === 'transition' ? 'stream:transition' : 'stream:cut')
      return { summary: `${before.sources.find((s) => s.key === before.preview)?.name ?? before.preview} is on air`, link: streamLink }
    }
  },
  {
    name: 'take_suggestion',
    domain: 'stream',
    summary: 'Take what automatic switching suggests (Assist mode) to air.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:take'],
    args: object({}),
    async run(_a, env) {
      const s = (await stateOf(env)).auto.suggestion
      if (!s) throw new ActionError('Automatic switching has nothing to offer just now.')
      await env.ctx.invoke('stream:take')
      return { summary: `Took ${s.source}: ${s.reason}`, link: streamLink }
    }
  },
  {
    name: 'set_auto_switching',
    domain: 'stream',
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
      return { summary: `Automatic switching is ${String(a.mode)}`, link: streamLink }
    }
  },
  {
    name: 'set_stream_overlay',
    domain: 'stream',
    summary: 'Show or hide the overlay screen’s layers (lyrics, scripture, props) over the cameras on this computer’s stream.',
    risk: 'live',
    runs: 'main',
    ipc: ['stream:setOverlay'],
    args: object({ on: bool('Show the overlay.') }),
    async run(a, env) {
      if (a.on === true && !streamSettings(env).overlayOutputId) {
        throw new ActionError('No overlay screen is chosen: set_setting stream.overlayOutputId to a screen id first.')
      }
      await env.ctx.invoke('stream:setOverlay', a.on === true)
      return { summary: a.on ? 'The overlay is on the stream' : 'The overlay is off the stream', link: streamLink }
    }
  },

  /* ------------------------------------------------------------------ ATEM */
  {
    name: 'connect_atem',
    domain: 'stream',
    summary: 'Connect to the ATEM switcher (at the saved address, or this one, which is then saved).',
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
      return { summary: view.status === 'connected' ? `Connected to ${view.model}` : `Connecting to ${view.address}`, data: { status: view.status }, link: streamLink }
    }
  },
  {
    name: 'disconnect_atem',
    domain: 'stream',
    summary: 'Disconnect from the ATEM switcher.',
    risk: 'change',
    runs: 'main',
    ipc: ['atem:disconnect'],
    args: object({}),
    async run(_a, env) {
      await env.ctx.invoke('atem:disconnect')
      return { summary: 'Disconnected from the switcher', link: streamLink }
    }
  },
  {
    name: 'atem_fade_to_black',
    domain: 'stream',
    summary: 'Fade the ATEM’s program to black, or back up from black.',
    risk: 'live',
    runs: 'main',
    ipc: ['atem:command'],
    args: object({}),
    async run(_a, env) {
      const atem = await needAtem(env)
      await atemCommand(env, { kind: 'fadeToBlack' })
      return { summary: atem.me?.fadeToBlack.black ? 'Fading up from black' : 'Fading to black', link: streamLink }
    }
  },
  {
    name: 'atem_key',
    domain: 'stream',
    summary: 'Put an ATEM upstream key on air or take it off (key 1 is the first).',
    risk: 'live',
    runs: 'main',
    ipc: ['atem:command'],
    args: object({ key: int('Key number, from 1.'), on: bool('On air.') }),
    async run(a, env) {
      await needAtem(env)
      await atemCommand(env, { kind: 'keyOnAir', key: Number(a.key) - 1, on: a.on === true })
      return { summary: `Key ${Number(a.key)} is ${a.on ? 'on' : 'off'} air`, link: streamLink }
    }
  },
  {
    name: 'atem_downstream_key',
    domain: 'stream',
    summary: 'An ATEM downstream key: on, off, auto (fade it in or out), tie or untie (to go with the next transition).',
    risk: 'live',
    runs: 'main',
    ipc: ['atem:command'],
    args: object({ dsk: int('Downstream key number, from 1.'), action: oneOf(['on', 'off', 'auto', 'tie', 'untie'], 'What to do.') }),
    async run(a, env) {
      await needAtem(env)
      const dsk = Number(a.dsk) - 1
      const act = String(a.action)
      await atemCommand(
        env,
        act === 'auto' ? { kind: 'dskAuto', dsk } : act === 'tie' || act === 'untie' ? { kind: 'dskTie', dsk, on: act === 'tie' } : { kind: 'dskOnAir', dsk, on: act === 'on' }
      )
      return { summary: `DSK ${Number(a.dsk)}: ${act}`, link: streamLink }
    }
  },
  {
    name: 'atem_transition',
    domain: 'stream',
    summary: 'The ATEM’s next transition: its style, its rate (seconds), and what it takes (background, keys).',
    risk: 'change',
    runs: 'main',
    ipc: ['atem:command'],
    args: object({
      style: opt(oneOf(['mix', 'dip', 'wipe', 'dve', 'sting'], 'Transition style.')),
      seconds: opt(num('Rate in seconds.')),
      background: opt(bool('The next transition takes the background.')),
      key: opt(int('An upstream key, from 1, to include or leave out with keyOn.')),
      keyOn: opt(bool('Whether that key goes with the next transition.'))
    }),
    async run(a, env) {
      const atem = await needAtem(env)
      const done: string[] = []
      if (a.style !== undefined) {
        await atemCommand(env, { kind: 'style', style: a.style as 'mix' })
        done.push(`style ${String(a.style)}`)
      }
      if (a.seconds !== undefined) {
        const s = Number(a.seconds)
        if (!Number.isFinite(s) || s <= 0 || s > 8) throw new ActionError('The rate is between 0.04 and 8 seconds.')
        await atemCommand(env, { kind: 'rate', frames: Math.max(1, Math.round(s * (atem.frameRate || 30))) })
        done.push(`${s}s`)
      }
      if (a.background !== undefined) {
        await atemCommand(env, { kind: 'next', part: 'background', on: a.background === true })
        done.push(`background ${a.background ? 'in' : 'out'}`)
      }
      if (a.key !== undefined) {
        await atemCommand(env, { kind: 'next', part: Number(a.key) - 1, on: a.keyOn !== false })
        done.push(`key ${Number(a.key)} ${a.keyOn !== false ? 'in' : 'out'}`)
      }
      if (!done.length) throw new ActionError('Say what to change: style, seconds, background, or key with keyOn.')
      return { summary: `Next transition: ${done.join(', ')}`, link: streamLink }
    }
  },
  {
    name: 'atem_fader',
    domain: 'stream',
    summary: 'Move the ATEM’s fader bar to a point of the transition, as a hand on the T-bar does: 100 takes it to air.',
    risk: 'live',
    runs: 'main',
    ipc: ['atem:command'],
    notes: 'percent 0 is where the bar rests; part-way holds the transition there (a slow mix by hand); 100 completes it, and the bar goes home with the switcher.',
    args: object({ percent: num('How far through the transition, 0 to 100.') }),
    async run(a, env) {
      const atem = await needAtem(env)
      if (!atem.me) throw new ActionError('The switcher has not reported its transition yet.')
      const p = Number(a.percent)
      if (!Number.isFinite(p) || p < 0 || p > 100) throw new ActionError('The fader goes from 0 to 100.')
      await atemCommand(env, { kind: 'position', position: p / 100 })
      return { summary: p >= 100 ? 'Took the transition to air with the fader' : `Fader at ${Math.round(p)}%`, link: streamLink }
    }
  },
  {
    name: 'run_atem_macro',
    domain: 'stream',
    summary: 'Run one of the ATEM’s macros by name or number, or stop the one running.',
    risk: 'live',
    runs: 'main',
    ipc: ['atem:command'],
    args: object({ macro: opt(str('Macro name, or number from 1.')), stop: opt(bool('Stop the macro running instead.')) }),
    async run(a, env) {
      const atem = await needAtem(env)
      if (a.stop === true) {
        await atemCommand(env, { kind: 'macroStop' })
        return { summary: 'Stopped the macro', link: streamLink }
      }
      const text = String(a.macro ?? '').trim()
      const m = /^\d+$/.test(text) ? atem.macros.find((x) => x.index === Number(text) - 1) : atem.macros.find((x) => norm(x.name) === norm(text))
      if (!m) throw new ActionError(`The switcher has no macro ${q(text)}. It has: ${atem.macros.map((x) => `${x.index + 1} ${x.name}`).join(', ') || 'none'}.`)
      await atemCommand(env, { kind: 'macro', index: m.index })
      return { summary: `Ran the macro ${q(m.name)}`, link: streamLink }
    }
  },
  {
    name: 'atem_recording',
    domain: 'stream',
    summary: 'Start or stop recording on the ATEM itself (to its USB drive).',
    risk: 'change',
    runs: 'main',
    ipc: ['atem:command'],
    args: object({ on: bool('Recording.') }),
    async run(a, env) {
      const atem = await needAtem(env)
      if (!atem.recording) throw new ActionError('This switcher does not record.')
      await atemCommand(env, { kind: 'recording', on: a.on === true })
      return { summary: a.on ? 'The switcher is recording' : 'The switcher stopped recording', link: streamLink }
    }
  },
  {
    name: 'atem_audio',
    domain: 'stream',
    summary: 'The ATEM’s audio mixer: an input on, off or audio-follow-video, and its level in dB.',
    risk: 'live',
    runs: 'main',
    ipc: ['atem:command'],
    args: object({
      input: str('Audio input: its name, short name or number.'),
      mix: opt(oneOf(['on', 'off', 'afv'], 'On, off, or audio follows video.')),
      levelDb: opt(num('Fader level in dB, -60 to +10.'))
    }),
    async run(a, env) {
      const input = await atemInput(env, a.input)
      if (a.mix === undefined && a.levelDb === undefined) throw new ActionError('Say mix (on, off, afv) or levelDb.')
      await atemCommand(env, {
        kind: 'audio',
        input: input.id,
        ...(a.mix !== undefined ? { mix: a.mix as 'on' } : {}),
        ...(a.levelDb !== undefined ? { gainDb: Number(a.levelDb) } : {})
      })
      return { summary: `${input.name}: ${[a.mix, a.levelDb !== undefined ? `${Number(a.levelDb)} dB` : ''].filter(Boolean).join(', ')}`, link: streamLink }
    }
  },
  {
    name: 'atem_multiview_window',
    domain: 'stream',
    summary: 'Choose what one window of the ATEM’s multiview shows (window 1 is the first).',
    risk: 'change',
    runs: 'main',
    ipc: ['atem:command'],
    args: object({ window: int('Window number, from 1.'), source: str('Input: its name, short name or number.') }),
    async run(a, env) {
      const input = await atemInput(env, a.source)
      await atemCommand(env, { kind: 'multiviewWindow', window: Number(a.window) - 1, source: input.id })
      return { summary: `Multiview window ${Number(a.window)} shows ${input.name}`, link: streamLink }
    }
  },

  /* -------------------------------------------- cameras on this computer */
  {
    name: 'add_stream_camera',
    domain: 'stream',
    summary: 'Add a camera plugged into this computer to its switcher, by the system’s name for it (read scope "devices" lists them).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ device: str('The camera’s system name.'), deviceIndex: opt(DEVICE_INDEX), name: opt(str('What to call it: Pulpit, Choir, Wide.')) }),
    async run(a, env) {
      const s = streamSettings(env)
      const device = String(a.device ?? '').trim()
      if (!device) throw new ActionError('Give the camera’s system name, from read scope "devices".')
      if (s.cameras.length >= MAX_CAMERAS) throw new ActionError(`This computer’s switcher takes ${MAX_CAMERAS} cameras.`)
      const index = deviceIndexOf(a.deviceIndex)
      const camera: StreamCamera = { id: makeId(), name: String(a.name ?? '').trim() || `Camera ${s.cameras.length + 1}`, device, ...(index ? { deviceIndex: index } : {}) }
      await patchStream(env, 'cameras', { cameras: s.cameras }, { cameras: [...s.cameras, camera] })
      return { summary: `Added the camera ${q(camera.name)}`, data: { key: `cam:${camera.id}` }, link: settingsLink('Switcher') }
    }
  },
  {
    name: 'update_stream_camera',
    domain: 'stream',
    summary: 'Rename one of this computer’s cameras, or point it at another device.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ camera: str('Camera: its name or key.'), name: opt(str('New name.')), device: opt(str('Another device’s system name.')), deviceIndex: opt(DEVICE_INDEX) }),
    async run(a, env) {
      const s = streamSettings(env)
      const text = String(a.camera ?? '').trim()
      const cam = s.cameras.find((c) => `cam:${c.id}` === text || c.id === text || norm(c.name) === norm(text))
      if (!cam) throw new ActionError(`There is no camera ${q(text)}.`)
      const device = typeof a.device === 'string' && a.device.trim() ? a.device.trim() : cam.device
      // Another device is the first of its name unless the call says which: which of two identical ones the old one was does not carry over.
      const index = a.deviceIndex !== undefined ? deviceIndexOf(a.deviceIndex) : device === cam.device ? cam.deviceIndex : undefined
      const next: StreamCamera = { id: cam.id, name: String(a.name ?? '').trim() || cam.name, device, ...(index ? { deviceIndex: index } : {}) }
      await patchStream(env, 'cameras', { cameras: s.cameras }, { cameras: s.cameras.map((c) => (c.id === cam.id ? next : c)) })
      return { summary: `Updated the camera ${q(next.name)}`, link: settingsLink('Switcher') }
    }
  },
  {
    name: 'remove_stream_camera',
    domain: 'stream',
    summary: 'Take a camera off this computer’s switcher.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ camera: str('Camera: its name or key.') }),
    async run(a, env) {
      const s = streamSettings(env)
      const text = String(a.camera ?? '').trim()
      const cam = s.cameras.find((c) => `cam:${c.id}` === text || c.id === text || norm(c.name) === norm(text))
      if (!cam) throw new ActionError(`There is no camera ${q(text)}.`)
      await patchStream(env, 'cameras', { cameras: s.cameras }, { cameras: s.cameras.filter((c) => c.id !== cam.id) })
      return { summary: `Removed the camera ${q(cam.name)}`, link: settingsLink('Switcher') }
    }
  },

  /* ------------------------------------------------------------- the rules */
  {
    name: 'add_switch_rule',
    domain: 'stream',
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
      return { summary: `Added rule ${auto.rules.length}: ${ruleWords(rule, namer(env, state))}`, data: { id }, link: settingsLink('Automatic switching') }
    }
  },
  {
    name: 'update_switch_rule',
    domain: 'stream',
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
      return { summary: `Rule ${index + 1}${next.enabled ? '' : ' (off)'}: ${ruleWords(next, namer(env, state))}`, link: settingsLink('Automatic switching') }
    }
  },
  {
    name: 'move_switch_rule',
    domain: 'stream',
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
      return { summary: `Moved rule ${index + 1} to ${to + 1}`, link: settingsLink('Automatic switching') }
    }
  },
  {
    name: 'remove_switch_rule',
    domain: 'stream',
    summary: 'Remove an automatic-switching rule.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ rule: str('Rule: its number from 1, or id.') }),
    async run(a, env) {
      const s = streamSettings(env)
      const { index } = findRule(env, a.rule)
      await patchStream(env, 'auto.rules', { auto: s.auto }, { auto: { ...s.auto, rules: s.auto.rules.filter((_, i) => i !== index) } })
      return { summary: `Removed rule ${index + 1}`, link: settingsLink('Automatic switching') }
    }
  }
]
