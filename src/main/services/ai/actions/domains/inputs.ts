/**
 * Video inputs, audio inputs and the audio layer (12 Oct).
 *
 * Settings → Inputs: the cameras and capture cards the screens show live and
 * the sound inputs that go with them, kept by the system's name for each
 * device (read scope "devices" lists them). Then putting one on the video
 * input layer, beneath the media, and the Audio tab's player: a track from
 * the media library, played on this computer, with its transport.
 */
import { tr } from '../../../../../shared/i18n'
import { makeId } from '@shared/defaults'
import { VIDEO_INPUT_RESOLUTIONS } from '@shared/inputs'
import { FRAMING_ZOOM_MAX, WHOLE_PICTURE, coerceFraming } from '@shared/framing'
import type { AudioInput, AudioTransport, Settings, VideoInput, VideoInputResolution } from '@shared/types'
import { link, q, remember } from '../helpers'
import * as R from '../resolve'
import { bool, id, list, num, object, oneOf, opt, str } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

type Inputs = Settings['inputs']

const inputsLink = (tab: 'Video' | 'Audio'): ReturnType<typeof link> => link(tr('Settings'), { kind: 'settings', page: 'inputs', tab })

const inputsOf = (env: ActionEnv): Inputs => env.ctx.settings().inputs ?? { video: [], audio: [] }

const patchInputs = async (env: ActionEnv, path: string, next: Inputs): Promise<void> => {
  remember(env, 'settings', `inputs.${path}`, { inputs: inputsOf(env) })
  await env.ctx.invoke('settings:patch', { inputs: next } as never)
}

const RESOLUTION_WORDS = 'auto (whatever the device gives at 1080p or below), 720, 1080 or 2160 (4K)'

const resolutionOf = (v: unknown): VideoInputResolution => {
  const s = String(v).toLowerCase().replace(/p$/, '')
  const word = s === '4k' ? '2160' : s
  if (!(VIDEO_INPUT_RESOLUTIONS as readonly string[]).includes(word)) throw new ActionError(`resolution must be ${RESOLUTION_WORDS}.`)
  return word as VideoInputResolution
}

/**
 * A device name as Settings → Inputs finds it again. The system's default
 * device is listed twice more, as "Default - <name>" and "Communications -
 * <name>", and an input opens only the real entry; "Microphone 1" and
 * "Camera 1" are stand-ins while the names are hidden, and open nothing.
 */
export const deviceName = (raw: string): string => {
  const name = raw.trim().replace(/^(?:Default|Communications) - /, '').trim()
  if (/^(?:Microphone|Camera) \d+$/.test(name)) {
    throw new ActionError(
      `"${name}" is not a device name: the names are hidden until camera and microphone permission is given. Ask for it with request_permission, then read scope "devices" again.`
    )
  }
  return name
}

/** The audio input a video input takes its sound from: by name or id; "none" or null for none. */
const soundFor = (env: ActionEnv, ref: unknown): string | null => {
  if (ref === null || ref === '' || String(ref).toLowerCase() === 'none') return null
  return R.audioInput(env, ref).id
}

const VIDEO_FIELDS = {
  name: opt(str('What to call it: Pulpit camera, Capture card.')),
  resolution: opt(str(`The size asked of it: ${RESOLUTION_WORDS}.`)),
  frameRate: opt(oneOf(['30', '60'], 'Frames a second.')),
  sound: opt(str('The audio input whose sound plays with it, by name; "none" for none.')),
  mirror: opt(bool('Flip it left to right, for a camera facing the speaker.')),
  zoom: opt(num(`Zoom into the picture everywhere it shows, 1 (the whole picture) to ${FRAMING_ZOOM_MAX}: for a camera set too wide.`, { minimum: 1, maximum: FRAMING_ZOOM_MAX })),
  pan: opt(num('Where the zoomed shot looks across: -100 (left edge) to 100 (right edge), 0 the middle.', { minimum: -100, maximum: 100 })),
  tilt: opt(num('Where the zoomed shot looks up and down: -100 (bottom) to 100 (top), 0 the middle.', { minimum: -100, maximum: 100 })),
  autoFraming: opt(bool('Auto framing: keep the person in the middle of the shot as they move. Zoom in to give it room; pan and tilt are where it goes when nobody is found.'))
}

const FRAMING_KEYS = ['zoom', 'pan', 'tilt', 'autoFraming'] as const

/** A video input's framing with the fields given changed; undefined when it then changes nothing. */
const reframed = (a: Record<string, unknown>, before: VideoInput['framing']): VideoInput['framing'] => {
  const f = { ...(before ?? WHOLE_PICTURE) }
  const n = (k: string, lo: number, hi: number): number | undefined => {
    if (a[k] === undefined) return undefined
    const v = Number(a[k])
    if (!Number.isFinite(v) || v < lo || v > hi) throw new ActionError(`${k} must be a number from ${lo} to ${hi}.`)
    return v
  }
  const zoom = n('zoom', 1, FRAMING_ZOOM_MAX)
  const pan = n('pan', -100, 100)
  const tilt = n('tilt', -100, 100)
  if (zoom !== undefined) f.zoom = zoom
  if (pan !== undefined) f.x = 0.5 + pan / 200
  if (tilt !== undefined) f.y = 0.5 - tilt / 200
  if (typeof a.autoFraming === 'boolean') f.follow = a.autoFraming
  return coerceFraming(f)
}

export const inputActions: ActionSpec[] = [
  /* ------------------------------------------------------ Settings → Inputs */
  {
    name: 'add_input',
    domain: 'settings',
    summary: 'Add a video input (a camera or capture card the screens can show live) or an audio input (a sound input a video input can take its sound from), in Settings → Inputs.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    notes: 'device is the system’s name for it (read scope "devices": cameras for video, microphones for audio). A video input goes on the screens with show_video_input, or on a slide as a videoInput layer.',
    args: object({ kind: oneOf(['video', 'audio'], 'Which kind of input.'), device: str('The device’s system name.'), ...VIDEO_FIELDS }),
    async run(a, env) {
      const inputs = inputsOf(env)
      const device = deviceName(String(a.device ?? ''))
      if (!device) throw new ActionError('Give the device’s system name, from read scope "devices".')
      if (a.kind === 'audio') {
        const made: AudioInput = { id: makeId(), name: String(a.name ?? '').trim() || `Audio input ${inputs.audio.length + 1}`, device }
        await patchInputs(env, 'audio', { ...inputs, audio: [...inputs.audio, made] })
        return { summary: tr('Added the audio input {name}', { name: q(made.name) }), data: { inputId: made.id }, link: inputsLink('Audio') }
      }
      const made: VideoInput = {
        id: makeId(),
        name: String(a.name ?? '').trim() || `Video input ${inputs.video.length + 1}`,
        device,
        resolution: a.resolution !== undefined ? resolutionOf(a.resolution) : 'auto',
        frameRate: String(a.frameRate) === '60' ? 60 : 30,
        audioInputId: a.sound !== undefined ? soundFor(env, a.sound) : null,
        mirror: a.mirror === true
      }
      const framing = reframed(a, undefined)
      if (framing) made.framing = framing
      await patchInputs(env, 'video', { ...inputs, video: [...inputs.video, made] })
      return { summary: tr('Added the video input {name}', { name: q(made.name) }), data: { inputId: made.id }, link: inputsLink('Video') }
    }
  },
  {
    name: 'update_input',
    domain: 'settings',
    summary: 'Change a video or audio input: its name, device, and for video its resolution, frame rate, sound, mirror and framing (zoom, pan, tilt, Auto framing).',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ input: id('Video or audio input (read scope "inputs")'), device: opt(str('Another device’s system name.')), ...VIDEO_FIELDS }),
    async run(a, env) {
      const inputs = inputsOf(env)
      const found = R.anyInput(env, a.input)
      const name = typeof a.name === 'string' && a.name.trim() ? a.name.trim() : undefined
      const device = typeof a.device === 'string' && a.device.trim() ? deviceName(a.device) || undefined : undefined
      // Another device is the first of its name: which of two identical ones the old one was does not carry over. The same one keeps it.
      const moved = !device ? {} : device === found.input.device ? { device } : { device, deviceIndex: undefined }
      if (found.kind === 'audio') {
        const extra = ['resolution', 'frameRate', 'sound', 'mirror', ...FRAMING_KEYS].filter((k) => a[k] !== undefined)
        if (extra.length) throw new ActionError(`${q(found.input.name)} is an audio input: ${extra.join(', ')} belong to a video input.`)
        if (!name && !device) throw new ActionError('Nothing to change: give a name or a device.')
        const next = { ...found.input, ...(name ? { name } : {}), ...moved }
        await patchInputs(env, 'audio', { ...inputs, audio: inputs.audio.map((x) => (x.id === next.id ? next : x)) })
        return { summary: tr('Updated the audio input {name}', { name: q(next.name) }), link: inputsLink('Audio') }
      }
      const next: VideoInput = {
        ...found.input,
        ...(name ? { name } : {}),
        ...moved,
        ...(a.resolution !== undefined ? { resolution: resolutionOf(a.resolution) } : {}),
        ...(a.frameRate !== undefined ? { frameRate: String(a.frameRate) === '60' ? 60 : 30 } : {}),
        ...(a.sound !== undefined ? { audioInputId: soundFor(env, a.sound) } : {}),
        ...(typeof a.mirror === 'boolean' ? { mirror: a.mirror } : {})
      }
      if (FRAMING_KEYS.some((k) => a[k] !== undefined)) {
        const framing = reframed(a, found.input.framing)
        if (framing) next.framing = framing
        else delete next.framing
      }
      if (JSON.stringify(next) === JSON.stringify(found.input)) throw new ActionError('Nothing to change: give at least one field.')
      await patchInputs(env, 'video', { ...inputs, video: inputs.video.map((x) => (x.id === next.id ? next : x)) })
      return { summary: tr('Updated the video input {name}', { name: q(next.name) }), link: inputsLink('Video') }
    }
  },
  {
    name: 'remove_input',
    domain: 'settings',
    summary: 'Remove a video or audio input from Settings → Inputs; slides that show a removed video input show nothing there.',
    risk: 'change',
    runs: 'main',
    ipc: ['settings:patch'],
    args: object({ input: id('Video or audio input (read scope "inputs")') }),
    async run(a, env) {
      const inputs = inputsOf(env)
      const found = R.anyInput(env, a.input)
      if (found.kind === 'audio') {
        // A video input that took its sound from it goes without.
        await patchInputs(env, 'audio', {
          video: inputs.video.map((v) => (v.audioInputId === found.input.id ? { ...v, audioInputId: null } : v)),
          audio: inputs.audio.filter((x) => x.id !== found.input.id)
        })
        return { summary: tr('Removed the audio input {name}', { name: q(found.input.name) }), link: inputsLink('Audio') }
      }
      await patchInputs(env, 'video', { ...inputs, video: inputs.video.filter((x) => x.id !== found.input.id) })
      return { summary: tr('Removed the video input {name}', { name: q(found.input.name) }), link: inputsLink('Video') }
    }
  },

  /* ---------------------------------------------------- the video input layer */
  {
    name: 'show_video_input',
    domain: 'output',
    summary: 'Put a video input (a camera or capture card, live) on the video input layer, beneath the media, on every screen.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:showVideoInput'],
    notes: 'clear with layer video_input takes it down.',
    args: object({ input: id('Video input (read scope "inputs")') }),
    async run(a, env) {
      const input = R.videoInput(env, a.input)
      await env.ctx.invoke('program:showVideoInput', input.id)
      return { summary: tr('Put {name} on the video input layer', { name: q(input.name) }) }
    }
  },

  /* ------------------------------------------------------------ the audio layer */
  {
    name: 'play_audio',
    domain: 'output',
    summary: 'Play an audio file from the media library on the audio layer (the Audio tab), from the start, out of this computer.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:playAudio'],
    notes: 'queue is the order Next and Previous follow, the track among them; left out, it is the track alone. read scope "media" with kind audio lists the files.',
    args: object({ assetId: id('Audio file'), queue: opt(list({ type: 'string' }, 'Audio file ids in play order.')) }),
    async run(a, env) {
      const asset = await R.media(env, a.assetId)
      if (asset.kind !== 'audio') throw new ActionError(`${q(asset.name)} is ${asset.kind === 'image' ? 'a picture' : 'a video'}: show_media puts it on the screens.`)
      const queue = Array.isArray(a.queue) ? await Promise.all(a.queue.map(async (ref) => (await R.media(env, ref)).id)) : undefined
      await env.ctx.invoke('program:playAudio', asset.id, queue)
      return { summary: tr('Playing {name}', { name: q(asset.name) }) }
    }
  },
  {
    name: 'audio_controls',
    domain: 'output',
    summary: 'Play, pause, skip to the next or previous track, seek, set the volume or Repeat of the audio layer.',
    risk: 'live',
    runs: 'main',
    ipc: ['program:audioTransport'],
    notes: 'Only while a track is up (read scope "program": audio). seek takes seconds from the start; previous within a track’s first 3 s goes to the one before, later starts it again.',
    args: object({
      action: oneOf(['play', 'pause', 'next', 'previous', 'seek', 'volume', 'repeat'], 'What to do.'),
      seconds: opt(num('seek: seconds from the start.', { minimum: 0 })),
      level: opt(num('volume: 0 to 1.', { minimum: 0, maximum: 1 })),
      on: opt(bool('repeat: round again at the end of the list.'))
    }),
    async run(a, env) {
      const s = await env.ctx.invoke('program:state')
      if (!s.audio) throw new ActionError('Nothing is playing on the audio layer.')
      const action = String(a.action) as AudioTransport['action']
      if (action === 'seek' && typeof a.seconds !== 'number') throw new ActionError('seek needs seconds.')
      if (action === 'volume' && typeof a.level !== 'number') throw new ActionError('volume needs a level from 0 to 1.')
      if (action === 'repeat' && typeof a.on !== 'boolean') throw new ActionError('repeat needs on: true or false.')
      const command: AudioTransport =
        action === 'seek'
          ? { action, seconds: a.seconds as number }
          : action === 'volume'
            ? { action, level: a.level as number }
            : action === 'repeat'
              ? { action, on: a.on as boolean }
              : { action: action as 'play' }
      await env.ctx.invoke('program:audioTransport', command)
      const said: Record<string, string> = {
        play: tr('Playing the audio'),
        pause: tr('Paused the audio'),
        next: tr('Next track'),
        previous: tr('Previous track'),
        seek: tr('Moved the audio to {seconds} s', { seconds: Number(a.seconds) }),
        volume: tr('Audio volume {percent}%', { percent: Math.round((a.level as number) * 100) }),
        repeat: a.on ? tr('The audio repeats') : tr('The audio stops at the end')
      }
      return { summary: said[action] ?? tr('Done') }
    }
  }
]
