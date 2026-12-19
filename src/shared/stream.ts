/**
 * Stream settings: what they start as, and how they are read back from a
 * settings file, an import or another desk.
 *
 * The default automatic switching is the one the church described: keep the
 * lead camera on air, cut to another camera when something happens there and
 * back, and cover with the slides when the lead leaves the stage. Its rules
 * name sources by their part (`@lead`, `@media`, `@cameras`, see
 * autoswitch.ts), so they hold whichever switcher and cameras there are.
 *
 * Pure: settings.ts reads stored settings through it, and the tests read it here.
 */
import type { AtemView, AutoSwitchSettings, StreamAppEvent, StreamCamera, StreamSettings, StreamSourceKey, SwitchRule } from './types'

/** YouTube's primary ingest. A stream key on its own is all YouTube asks for. */
export const YOUTUBE_RTMPS = 'rtmps://a.rtmps.youtube.com/live2'
/** The same over plain RTMP, which every ATEM that streams can send. */
export const YOUTUBE_RTMP = 'rtmp://a.rtmp.youtube.com/live2'

export const RESOLUTIONS: Record<StreamSettings['resolution'], { width: number; height: number }> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 }
}

/** YouTube's recommended video bitrates, kbit/s, by resolution and frame rate. */
export const SUGGESTED_KBPS: Record<StreamSettings['resolution'], Record<StreamSettings['fps'], number>> = {
  '720p': { 30: 4000, 60: 6000 },
  '1080p': { 30: 6000, 60: 9000 }
}

export const VIDEO_KBPS = { min: 500, max: 20_000 }
export const MAX_CAMERAS = 8
export const MAX_RULES = 20
export const STREAM_EVENTS: StreamAppEvent[] = ['scripture', 'song', 'slides', 'media', 'clear']

export const defaultRules = (): SwitchRule[] => [
  { id: 'rule-cover', enabled: true, kind: 'cover', watch: '@lead', to: '@media', afterSeconds: 6, backSeconds: 3 },
  { id: 'rule-activity', enabled: true, kind: 'activity', sources: ['@cameras'], level: 'medium', afterSeconds: 2, maxSeconds: 12 },
  { id: 'rule-scripture', enabled: false, kind: 'event', event: 'scripture', to: '@media', holdSeconds: 10 }
]

export const defaultAutoSwitch = (): AutoSwitchSettings => ({
  mode: 'assist',
  vision: 'offline',
  lead: null,
  media: null,
  minShotSeconds: 4,
  manualHoldSeconds: 15,
  transition: 'auto',
  rules: defaultRules()
})

export const defaultStreamSettings = (): StreamSettings => ({
  switcher: 'app',
  sender: 'app',
  service: 'youtube',
  hasKey: false,
  serverUrl: '',
  resolution: '1080p',
  fps: 30,
  videoKbps: SUGGESTED_KBPS['1080p'][30],
  audioDevice: '',
  cameras: [],
  overlayOutputId: null,
  transition: { style: 'mix', durationMs: 500 },
  atem: { address: '', multiviewDevice: '', programDevice: '', graphicsOutputId: null, graphicsInput: null, cutToGraphics: true },
  auto: defaultAutoSwitch()
})

/* ------------------------------------------------------------ reading */

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const oneOf = <T extends string | number>(v: unknown, options: readonly T[], fallback: T): T =>
  options.includes(v as T) ? (v as T) : fallback
const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

/** A source key a rule or the switcher can name, or null. */
export const coerceSourceKey = (v: unknown): StreamSourceKey | null => {
  const s = str(v, 120)
  return /^(cam:[\w-]{1,100}|slides|atem:\d{1,5}|@lead|@media|@cameras)$/.test(s) ? s : null
}

/** An RTMP or RTMPS server a custom service names, or ''. */
export const coerceServerUrl = (v: unknown): string => {
  const s = str(v, 500)
  try {
    const u = new URL(s)
    return u.protocol === 'rtmp:' || u.protocol === 'rtmps:' ? s : ''
  } catch {
    return ''
  }
}

const coerceRule = (raw: unknown, i: number): SwitchRule | null => {
  if (!isRecord(raw)) return null
  const id = str(raw.id, 100) || `rule-${i + 1}`
  const enabled = bool(raw.enabled, true)
  switch (raw.kind) {
    case 'cover': {
      const watch = coerceSourceKey(raw.watch)
      const to = coerceSourceKey(raw.to)
      if (!watch || !to || watch === '@cameras' || to === '@cameras') return null
      return { id, enabled, kind: 'cover', watch, to, afterSeconds: num(raw.afterSeconds, 1, 600, 6), backSeconds: num(raw.backSeconds, 0, 600, 3) }
    }
    case 'activity': {
      const sources = [...new Set((Array.isArray(raw.sources) ? raw.sources : []).map(coerceSourceKey))].filter(
        (k): k is StreamSourceKey => k !== null
      )
      if (sources.length === 0) return null
      return {
        id,
        enabled,
        kind: 'activity',
        sources: sources.slice(0, 16),
        level: oneOf(raw.level, ['low', 'medium', 'high'] as const, 'medium'),
        afterSeconds: num(raw.afterSeconds, 0, 120, 2),
        maxSeconds: num(raw.maxSeconds, 2, 600, 12)
      }
    }
    case 'event': {
      const to = coerceSourceKey(raw.to)
      if (!to || to === '@cameras' || !STREAM_EVENTS.includes(raw.event as StreamAppEvent)) return null
      return { id, enabled, kind: 'event', event: raw.event as StreamAppEvent, to, holdSeconds: num(raw.holdSeconds, 1, 3600, 10) }
    }
    default:
      return null
  }
}

export const coerceAutoSwitch = (raw: unknown): AutoSwitchSettings => {
  const d = defaultAutoSwitch()
  if (!isRecord(raw)) return d
  const rules: SwitchRule[] = []
  const ids = new Set<string>()
  for (const [i, r] of (Array.isArray(raw.rules) ? raw.rules : d.rules).entries()) {
    const rule = coerceRule(r, i)
    if (!rule || rules.length >= MAX_RULES) continue
    if (ids.has(rule.id)) rule.id = `${rule.id}-${i}`
    ids.add(rule.id)
    rules.push(rule)
  }
  const concrete = (v: unknown): StreamSourceKey | null => {
    const k = coerceSourceKey(v)
    return k && !k.startsWith('@') ? k : null
  }
  return {
    mode: oneOf(raw.mode, ['off', 'assist', 'auto'] as const, d.mode),
    vision: oneOf(raw.vision, ['offline', 'online'] as const, d.vision),
    lead: concrete(raw.lead),
    media: concrete(raw.media),
    minShotSeconds: num(raw.minShotSeconds, 1, 120, d.minShotSeconds),
    manualHoldSeconds: num(raw.manualHoldSeconds, 0, 600, d.manualHoldSeconds),
    transition: oneOf(raw.transition, ['cut', 'auto'] as const, d.transition),
    rules
  }
}

/**
 * Which of the devices with a name a setting means, past the first: two
 * identical cameras share a name. The first is kept as no index, as for the
 * video inputs, so a file from before indexes reads as it always meant.
 */
const laterIndex = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 64 ? v : undefined)

const coerceCamera = (raw: unknown): StreamCamera | null => {
  if (!isRecord(raw)) return null
  const id = str(raw.id, 100)
  const device = str(raw.device, 300)
  if (!/^[\w-]{1,100}$/.test(id) || !device) return null
  const index = laterIndex(raw.deviceIndex)
  return { id, name: str(raw.name, 60) || device, device, ...(index ? { deviceIndex: index } : {}) }
}

/** Stream settings read from anywhere, every field forced back into shape. */
export const coerceStreamSettings = (raw: unknown): StreamSettings => {
  const d = defaultStreamSettings()
  if (!isRecord(raw)) return d
  const cameras: StreamCamera[] = []
  for (const c of Array.isArray(raw.cameras) ? raw.cameras : []) {
    const cam = coerceCamera(c)
    if (cam && !cameras.some((x) => x.id === cam.id) && cameras.length < MAX_CAMERAS) cameras.push(cam)
  }
  const transition = isRecord(raw.transition) ? raw.transition : {}
  const atem = isRecord(raw.atem) ? raw.atem : {}
  const resolution = oneOf(raw.resolution, ['720p', '1080p'] as const, d.resolution)
  const fps = oneOf(raw.fps, [30, 60] as const, d.fps)
  const audioDevice = str(raw.audioDevice, 300)
  const multiviewDevice = str(atem.multiviewDevice, 300)
  const programDevice = str(atem.programDevice, 300)
  // An index names one of a device's name, so it goes with the name.
  const audioIndex = audioDevice ? laterIndex(raw.audioDeviceIndex) : undefined
  const multiviewIndex = multiviewDevice ? laterIndex(atem.multiviewDeviceIndex) : undefined
  const programIndex = programDevice ? laterIndex(atem.programDeviceIndex) : undefined
  return {
    switcher: oneOf(raw.switcher, ['app', 'atem'] as const, d.switcher),
    sender: oneOf(raw.sender, ['app', 'atem'] as const, d.sender),
    service: oneOf(raw.service, ['youtube', 'custom'] as const, d.service),
    hasKey: raw.hasKey === true,
    serverUrl: coerceServerUrl(raw.serverUrl),
    resolution,
    fps,
    videoKbps: Math.round(num(raw.videoKbps, VIDEO_KBPS.min, VIDEO_KBPS.max, SUGGESTED_KBPS[resolution][fps])),
    audioDevice,
    ...(audioIndex ? { audioDeviceIndex: audioIndex } : {}),
    cameras,
    overlayOutputId: str(raw.overlayOutputId, 200) || null,
    transition: {
      style: oneOf(transition.style, ['cut', 'mix'] as const, d.transition.style),
      durationMs: Math.round(num(transition.durationMs, 100, 5000, d.transition.durationMs))
    },
    atem: {
      address: str(atem.address, 253),
      multiviewDevice,
      ...(multiviewIndex ? { multiviewDeviceIndex: multiviewIndex } : {}),
      programDevice,
      ...(programIndex ? { programDeviceIndex: programIndex } : {}),
      graphicsOutputId: str(atem.graphicsOutputId, 200) || null,
      graphicsInput:
        typeof atem.graphicsInput === 'number' && Number.isInteger(atem.graphicsInput) && atem.graphicsInput >= 0 && atem.graphicsInput <= 65535
          ? atem.graphicsInput
          : null,
      cutToGraphics: atem.cutToGraphics !== false
    },
    auto: coerceAutoSwitch(raw.auto)
  }
}

/**
 * Whether the switcher keys this input on air: an upstream key on the
 * program, or a downstream key. The graphics are cut to and back from only
 * while it does, so the key covers both cuts.
 */
export const keyedOnAir = (view: Pick<AtemView, 'me' | 'dsks'>, input: number): boolean =>
  Boolean(view.me?.keys.some((k) => k.onAir && k.fill === input)) || view.dsks.some((d) => d.onAir && d.fill === input)

/** Where a stream goes: the server, with the key on the end as RTMP expects. */
export const ingestUrl = (settings: Pick<StreamSettings, 'service' | 'serverUrl'>, key: string): string | null => {
  const server = settings.service === 'youtube' ? YOUTUBE_RTMPS : settings.serverUrl
  if (!server || !key.trim()) return null
  return `${server.replace(/\/+$/, '')}/${key.trim()}`
}

/** A source's name for the operator. */
export const sourceName = (
  key: StreamSourceKey,
  ctx: { cameras: readonly StreamCamera[]; atemInputs?: ReadonlyArray<{ id: number; name: string }> }
): string => {
  if (key === '@lead') return 'Lead camera'
  if (key === '@media') return 'Media feed'
  if (key === '@cameras') return 'Other cameras'
  if (key === 'slides') return 'Slides'
  if (key.startsWith('cam:')) return ctx.cameras.find((c) => `cam:${c.id}` === key)?.name ?? 'Camera (missing)'
  if (key.startsWith('atem:')) {
    const n = Number(key.slice(5))
    return ctx.atemInputs?.find((i) => i.id === n)?.name ?? `Input ${n}`
  }
  return key
}
