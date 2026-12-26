/**
 * Settings → Live.
 *
 * The switcher: this computer with its video inputs, or an ATEM on the
 * network and the devices its pictures come in on; the recording; the stream;
 * and the rules automatic switching goes by. What is used while on air is on
 * the Live page itself. The stream key is sent to the main process to keep
 * encrypted and never read back: the page knows only that one is stored.
 */
import { tr, trx } from '@shared/i18n'
import { rich } from '@/lib/rich'
import React, { useEffect, useMemo, useState } from 'react'
import type { AudioInput, Settings, StreamAppEvent, StreamSettings, StreamSourceKey, SwitchRule } from '@shared/types'
import { MAX_RULES, STREAM_EVENTS, SUGGESTED_KBPS, VIDEO_KBPS, coerceServerUrl, keyedOnAir, sourceName } from '@shared/stream'
import type { SwitcherSource } from '@shared/switcher'
import { isAudienceOutput } from '@shared/stage'
import { makeId } from '@shared/defaults'
import { useStore } from '@/store'
import { useAiProvider } from '@/hooks/useAiProvider'
import { Button, Card, Input, Select, Toggle, useMenu, useToast } from '@/components/ui'
import type { DeviceChoice } from '@/stream/devices'
import { inputDeviceOf, inputDeviceOptions, inputDeviceValue, useDevices } from '@/hooks/useDevices'
import { bytes } from '@/lib/format'
import { diskShown, type DiskSpace } from '@/screens/live/disk'
import {
  ActionRow,
  NoteRow,
  NumberRow,
  PageBusy,
  PageHead,
  PageTabs,
  SegRow,
  SelectRow,
  Stack,
  StatusRow,
  SwitchRow,
  TextRow,
  useSettings,
  useSettingsTab
} from '../SettingsScreen'

const TABS = ['Switcher', 'Recording', 'Streaming', 'Automatic switching']

const BITRATES = [
  { value: '2000000', get label() { return tr('2 Mbps') } },
  { value: '4000000', get label() { return tr('4 Mbps') } },
  { value: '6000000', get label() { return tr('6 Mbps (recommended)') } },
  { value: '8000000', get label() { return tr('8 Mbps') } },
  { value: '12000000', get label() { return tr('12 Mbps') } },
  { value: '20000000', get label() { return tr('20 Mbps') } }
]

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** What the page saves: any of the settings it shows, a failure said as a toast. */
type Save = (change: { stream?: Partial<StreamSettings>; recorder?: Partial<Settings['recorder']>; inputs?: { audio: AudioInput[] } }) => void

/**
 * A device setting: none, or one plugged in, two identical ones offered apart
 * as "Name" and "Name (2)" (Settings → Inputs does the same). The index is
 * always sent, the first as 0, so choosing it replaces a later one saved.
 */
const DeviceRow: React.FC<{
  label: string
  desc?: string
  list: DeviceChoice[]
  device: string
  index: number | undefined
  none: string
  onChange: (device: string, index: number) => void
}> = ({ label, desc, list, device, index, none, onChange }) => {
  const current = { device, deviceIndex: index }
  const options = inputDeviceOptions(list, current)
  return (
    <SelectRow
      label={label}
      desc={desc}
      value={device ? inputDeviceValue(current) : ''}
      options={[{ value: '', label: none }, ...options]}
      onChange={(value) => {
        const chosen = options.find((o) => o.value === value)
        onChange(chosen?.device ?? '', chosen?.deviceIndex ?? 0)
      }}
    />
  )
}

/* ------------------------------------------------------------ Switcher */

/**
 * The sound that comes with the ATEM's program: an audio input, or a device
 * that is not one yet, which becomes one as it is chosen.
 */
const ProgramAudioRow: React.FC<{ s: StreamSettings; save: Save; audio: AudioInput[]; sound: DeviceChoice[] }> = ({ s, save, audio, sound }) => {
  const free = inputDeviceOptions(sound, { device: '' }).filter((o) => !audio.some((a) => inputDeviceValue(a) === o.value))
  const NEW = 'device:'
  return (
    <SelectRow
      label={tr('Program audio')}
      value={s.atem.programAudio ?? ''}
      options={[
        { value: '', label: tr('None') },
        ...audio.map((a) => ({ value: a.id, label: a.name })),
        ...free.map((o) => ({ value: `${NEW}${o.value}`, label: o.label }))
      ]}
      onChange={(value) => {
        const device = value.startsWith(NEW) ? free.find((o) => `${NEW}${o.value}` === value) : undefined
        if (!device) return save({ stream: { atem: { ...s.atem, programAudio: value || null } } })
        const input: AudioInput = { id: makeId(), name: device.label, ...inputDeviceOf(device) }
        save({ inputs: { audio: [...audio, input] }, stream: { atem: { ...s.atem, programAudio: input.id } } })
      }}
    />
  )
}

/**
 * The screen plugged into the ATEM for its graphics: keyed there on its
 * background colour, and taken straight to air while a look fills it.
 */
const GraphicsCard: React.FC<{ s: StreamSettings; save: Save }> = ({ s, save }) => {
  const view = useStore((st) => st.stream?.switcher)
  const outputs = useStore((st) => st.program.outputs)
  const audience = outputs.filter(isAudienceOutput)
  const g = s.atem
  const set = (next: Partial<StreamSettings['atem']>): void => save({ stream: { atem: { ...g, ...next } } })
  const screen = audience.find((o) => o.id === g.graphicsOutputId) ?? null
  const connected = view?.kind === 'atem' && view.status === 'connected'
  const inputs = connected ? view.sources.filter((x) => x.kind === 'input') : []
  const chosen = g.graphicsInput
  const key = `atem:${chosen}`
  const inputOptions = [
    { value: '', label: tr('Choose…') },
    ...inputs.map((i) => ({ value: i.key.slice(5), label: i.long })),
    ...(chosen !== null && !inputs.some((i) => i.key === key) ? [{ value: String(chosen), label: tr('Input {number}', { number: chosen }) }] : [])
  ]
  const needs = !screen?.background
    ? tr('Needs a background color in Settings → Outputs')
    : connected && chosen !== null && !keyedOnAir(view, key)
      ? tr('Needs {name} keyed on air', { name: sourceName(key, inputs) })
      : undefined
  return (
    <Card title={tr('Graphics')}>
      <SelectRow
        label={tr('Screen')}
        desc={tr('Keyed over the cameras on the ATEM')}
        value={g.graphicsOutputId ?? ''}
        options={[{ value: '', label: tr('None') }, ...audience.map((o) => ({ value: o.id, label: o.name }))]}
        onChange={(id) => set({ graphicsOutputId: id || null })}
      />
      {g.graphicsOutputId && (
        <>
          <SelectRow
            label={tr('Input')}
            desc={tr('ATEM input it is connected to')}
            value={chosen === null ? '' : String(chosen)}
            options={inputOptions}
            onChange={(v) => set({ graphicsInput: v ? Number(v) : null })}
          />
          <SwitchRow label={tr('Cut to it for full-screen looks')} desc={needs} checked={g.cutToGraphics} onChange={(cutToGraphics) => set({ cutToGraphics })} />
        </>
      )}
    </Card>
  )
}

const AtemCard: React.FC<{ s: StreamSettings; save: Save; audio: AudioInput[]; cameras: DeviceChoice[]; sound: DeviceChoice[] }> = ({ s, save, audio, cameras, sound }) => {
  const view = useStore((st) => st.stream?.switcher)
  const { push } = useToast()
  const status = view?.kind === 'atem' ? view.status : 'off'
  return (
    <Card title="ATEM">
      <TextRow label={tr('Address')} value={s.atem.address} placeholder="192.168.10.240" width={180} onCommit={(address) => save({ stream: { atem: { ...s.atem, address } } })} />
      <StatusRow
        label={tr('Status')}
        status={
          status === 'connected'
            ? tr('{model} · firmware {firmware}', { model: view?.model ?? '', firmware: view?.firmware ?? '' })
            : status === 'connecting'
              ? (view?.error ?? tr('Connecting…'))
              : status === 'lost'
                ? tr('Connection lost')
                : tr('Not connected')
        }
        tone={status === 'connected' ? 'ok' : status === 'off' ? 'idle' : 'warn'}
        button={status === 'off' ? tr('Connect') : tr('Disconnect')}
        // No address is sent: an edited one was saved as the field lost focus, ahead of this
        // click, while this render may still hold the old one and would put it back.
        onClick={() =>
          void (status === 'off' ? window.autosermon['atem:connect']() : window.autosermon['atem:disconnect']()).catch((e) => push('error', errText(e)))
        }
      />
      <DeviceRow
        label={tr('Multiview')}
        desc={tr('Capture device with the ATEM multiview output')}
        list={cameras}
        device={s.atem.multiviewDevice}
        index={s.atem.multiviewDeviceIndex}
        none={tr('None')}
        onChange={(multiviewDevice, multiviewDeviceIndex) => save({ stream: { atem: { ...s.atem, multiviewDevice, multiviewDeviceIndex } } })}
      />
      <DeviceRow
        label={tr('Program')}
        desc={tr('Capture device with the ATEM program output')}
        list={cameras}
        device={s.atem.programDevice}
        index={s.atem.programDeviceIndex}
        none={tr('None')}
        onChange={(programDevice, programDeviceIndex) => save({ stream: { atem: { ...s.atem, programDevice, programDeviceIndex } } })}
      />
      <ProgramAudioRow s={s} save={save} audio={audio} sound={sound} />
    </Card>
  )
}

const SwitcherTab: React.FC<{ settings: Settings; save: Save }> = ({ settings, save }) => {
  const s = settings.stream
  const atem = s.switcher === 'atem'
  // While one is being made it keeps the size and rate it began with.
  const making = useStore((st) => st.stream?.run != null || st.recorder.video.state !== 'idle')
  const { cameras, sound } = useDevices()
  return (
    <>
      <Card title={tr('Switcher')}>
        <SegRow
          label={tr('Switcher')}
          value={s.switcher}
          options={[
            { value: 'app', label: tr('This computer') },
            { value: 'atem', label: 'ATEM' }
          ]}
          // Whoever switches records and streams too, until told otherwise.
          onChange={(switcher) => save({ stream: { switcher, sender: switcher }, recorder: { where: switcher } })}
        />
      </Card>
      {atem && <AtemCard s={s} save={save} audio={settings.inputs.audio} cameras={cameras} sound={sound} />}
      {(!atem || s.sender === 'app' || settings.recorder.where === 'app') && (
        <Card title={tr('Video')} desc={making ? tr('Applies to the next recording or stream') : undefined}>
          <SegRow
            label={tr('Resolution')}
            value={s.resolution}
            options={[
              { value: '720p', label: '720p' },
              { value: '1080p', label: '1080p' }
            ]}
            onChange={(resolution) => save({ stream: { resolution, videoKbps: SUGGESTED_KBPS[resolution][s.fps] } })}
          />
          <SegRow
            label={tr('Frame rate')}
            value={String(s.fps) as '30' | '60'}
            options={[
              { value: '30', label: '30' },
              { value: '60', label: '60' }
            ]}
            onChange={(fps) => save({ stream: { fps: Number(fps) as 30 | 60, videoKbps: SUGGESTED_KBPS[s.resolution][Number(fps) as 30 | 60] } })}
          />
        </Card>
      )}
      {atem && <GraphicsCard s={s} save={save} />}
    </>
  )
}

/* ----------------------------------------------------------- Recording */

const WHO = (atemCan: boolean): Array<{ value: 'app' | 'atem'; label: string; disabled?: boolean; title?: string }> => [
  { value: 'atem', label: 'ATEM', disabled: !atemCan },
  { value: 'app', label: tr('This computer') }
]

/** The disk the recordings go to: live while one is made, otherwise as asked for the folder as it is set. */
const useDisk = (folder: string): DiskSpace | null => {
  const recorder = useStore((st) => st.recorder)
  const [disk, setDisk] = useState<DiskSpace | null>(null)
  useEffect(() => {
    let gone = false
    window.autosermon['system:disk']().then(
      (d) => !gone && setDisk(d.total > 0 ? d : null),
      () => !gone && setDisk(null)
    )
    return () => {
      gone = true
    }
  }, [folder])
  return diskShown(recorder, disk)
}

const RecordingTab: React.FC<{ settings: Settings; save: Save }> = ({ settings, save }) => {
  const view = useStore((st) => st.stream?.switcher)
  const { push } = useToast()
  const [busy, setBusy] = useState(false)
  const r = settings.recorder
  const space = useDisk(r.outputFolder)
  const atem = settings.stream.switcher === 'atem'
  const cannot = view?.kind === 'atem' && view.status === 'connected' && !view.recording
  const chooseFolder = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await window.autosermon['doc:openDialog']([], { directory: true })
      if (!res.canceled && res.paths[0]) save({ recorder: { outputFolder: res.paths[0] } })
    } catch (err) {
      push('error', tr('Could not open the folder picker. {reason}', { reason: errText(err) }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title={tr('Recording')}>
      {atem && (
        <SegRow
          label={tr('Record on')}
          desc={cannot ? tr('This ATEM cannot record') : undefined}
          value={r.where}
          options={WHO(!cannot)}
          onChange={(where) => save({ recorder: { where } })}
        />
      )}
      {(!atem || r.where === 'app') && (
        <>
          <TextRow
            label={tr('Output folder')}
            desc={space ? tr('{free} free of {total}', { free: bytes(space.free), total: bytes(space.total) }) : undefined}
            value={r.outputFolder}
            placeholder={tr('Choose a folder')}
            onCommit={(outputFolder) => save({ recorder: { outputFolder } })}
            right={
              <>
                <Button disabled={busy} onClick={() => void chooseFolder()}>
                  {tr('Browse')}
                </Button>
                <Button onClick={() => void window.autosermon['recorder:openFolder']().catch(() => push('error', tr('Could not open the recordings folder')))}>{tr('Open folder')}</Button>
              </>
            }
          />
          <SelectRow
            label={tr('Video bitrate')}
            value={String(r.videoBitrate)}
            options={[
              ...BITRATES,
              // One set by the assistant or a file.
              ...(BITRATES.some((b) => b.value === String(r.videoBitrate)) ? [] : [{ value: String(r.videoBitrate), label: tr('{value} Mbps', { value: r.videoBitrate / 1_000_000 }) }])
            ]}
            onChange={(v) => save({ recorder: { videoBitrate: Number(v) } })}
          />
          <SwitchRow label={tr('Separate audio file')} checked={r.audioOnlyEnabled} onChange={(audioOnlyEnabled) => save({ recorder: { audioOnlyEnabled } })} />
        </>
      )}
    </Card>
  )
}

/* ----------------------------------------------------------- Streaming */

const KeyRow: React.FC<{ hasKey: boolean; youtube: boolean }> = ({ hasKey, youtube }) => {
  const { push } = useToast()
  const [draft, setDraft] = useState('')
  const save = async (): Promise<void> => {
    try {
      await window.autosermon['stream:setKey'](draft)
      setDraft('')
      push('success', tr('Stream key saved'))
    } catch (err) {
      push('error', errText(err))
    }
  }
  return (
    <ActionRow
      label={tr('Stream key')}
      desc={hasKey ? tr('Saved') : youtube ? tr('From YouTube Studio › Go live › Stream') : undefined}
      button={hasKey ? tr('Remove') : tr('Save')}
      danger={hasKey}
      disabled={!hasKey && !draft.trim()}
      onClick={() => (hasKey ? void window.autosermon['stream:clearKey']().catch((e) => push('error', errText(e))) : void save())}
      extra={
        !hasKey && (
          <Input
            type="password"
            mono
            value={draft}
            placeholder="xxxx-xxxx-xxxx-xxxx-xxxx"
            aria-label={tr('Stream key')}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && draft.trim()) void save()
            }}
            style={{ width: 230, height: 26 }}
          />
        )
      }
    />
  )
}

const StreamingTab: React.FC<{ s: StreamSettings; save: Save }> = ({ s, save }) => {
  const stream = useStore((st) => st.stream)
  const { push } = useToast()
  const ffmpeg = stream?.ffmpeg
  const view = stream?.switcher
  const atem = s.switcher === 'atem'
  const cannot = view?.kind === 'atem' && view.status === 'connected' && !view.streaming
  return (
    <>
      <Card title={tr('Destination')}>
        {atem && (
          <SegRow
            label={tr('Stream from')}
            desc={cannot ? tr('This ATEM cannot stream') : undefined}
            value={s.sender}
            options={WHO(!cannot)}
            onChange={(sender) => save({ stream: { sender } })}
          />
        )}
        <SegRow
          label={trx('streaming', 'Service')}
          value={s.service}
          options={[
            { value: 'youtube', label: 'YouTube' },
            { value: 'custom', label: tr('Custom server') }
          ]}
          onChange={(service) => save({ stream: { service } })}
        />
        {s.service === 'custom' && (
          <TextRow
            label={tr('Server')}
            value={s.serverUrl}
            placeholder="rtmps://live.example.com/app"
            width={300}
            // The settings keep only an RTMP or RTMPS address: anything else is said here, not dropped without a word.
            validate={(url) => (!url.trim() || coerceServerUrl(url) ? null : tr('Use an rtmp:// or rtmps:// address'))}
            onCommit={(serverUrl) => save({ stream: { serverUrl: serverUrl.trim() } })}
          />
        )}
        <KeyRow hasKey={s.hasKey} youtube={s.service === 'youtube'} />
      </Card>
      {(!atem || s.sender === 'app') && (
        <Card title={tr('Quality')} desc={stream?.run ? tr('Applies to the next stream') : undefined}>
          <NumberRow
            label={tr('Video bitrate')}
            desc={tr('kbit/s · YouTube suggests {kbps}', { kbps: SUGGESTED_KBPS[s.resolution][s.fps] })}
            value={s.videoKbps}
            min={VIDEO_KBPS.min}
            max={VIDEO_KBPS.max}
            onCommit={(videoKbps) => save({ stream: { videoKbps } })}
          />
          {/* Downloaded once, by itself with the first stream; nothing to see here after that. */}
          {ffmpeg && ffmpeg.state !== 'ready' && (
            <StatusRow
              label={tr('Encoder')}
              status={
                ffmpeg.state === 'installing' ? tr('Downloading · {percent}%', { percent: ffmpeg.percent }) : ffmpeg.state === 'failed' ? (ffmpeg.error ?? tr('Download failed')) : tr('Not installed')
              }
              tone={ffmpeg.state === 'failed' ? 'bad' : 'idle'}
              button={tr('Download')}
              busy={ffmpeg.state === 'installing'}
              onClick={() => void window.autosermon['stream:installEncoder']().catch((e) => push('error', errText(e)))}
            />
          )}
        </Card>
      )}
    </>
  )
}

/* --------------------------------------------------- Automatic switching */

const EVENT_LABEL: Record<StreamAppEvent, string> = {
  get scripture() { return tr('a verse goes up') },
  get song() { return tr('a song starts') },
  get slides() { return tr('a slide goes up') },
  get media() { return tr('media starts') },
  get clear() { return tr('the screens clear') }
}

const ROLES: Array<{ value: StreamSourceKey; label: string }> = [
  { value: '@lead', get label() { return tr('the lead camera') } },
  { value: '@media', get label() { return tr('the media feed') } }
]

const small: React.CSSProperties = { height: 24, fontSize: 12 }

/** A saved choice no longer on offer, by its name. */
const missing = (key: string, name: string): string => (key.startsWith('cam:') ? name : tr('{name} (missing)', { name }))

const RuleRow: React.FC<{
  rule: SwitchRule
  index: number
  count: number
  sources: Array<{ value: string; label: string }>
  named: (key: string) => string
  onChange: (rule: SwitchRule) => void
  onMove: (dir: -1 | 1) => void
  onRemove: () => void
}> = ({ rule, index, count, sources, named, onChange, onMove, onRemove }) => {
  const pick = (value: string, onPick: (v: string) => void, label: string, extra: Array<{ value: string; label: string }> = ROLES): React.ReactNode => (
    <Select
      value={value}
      aria-label={label}
      options={[...extra, ...sources, ...([...extra, ...sources].some((o) => o.value === value) ? [] : [{ value, label: missing(value, named(value)) }])]}
      onChange={(e) => onPick(e.target.value)}
      style={{ ...small, maxWidth: 170 }}
    />
  )
  const num = (value: number, onSet: (n: number) => void, label: string, min: number, max: number): React.ReactNode => (
    <Input
      mono
      type="number"
      aria-label={label}
      defaultValue={value}
      min={min}
      max={max}
      onBlur={(e) => {
        const n = Math.round(Number(e.target.value))
        if (Number.isFinite(n) && n >= min && n <= max && n !== value) onSet(n)
        else e.target.value = String(value)
      }}
      style={{ ...small, width: 52, textAlign: 'right' }}
    />
  )
  let sentence: React.ReactNode
  if (rule.kind === 'cover') {
    sentence = rich('Nobody on {camera} for {seconds}s: cut to {shot}, back after {back}s', {
      camera: pick(rule.watch, (watch) => onChange({ ...rule, watch }), tr('Camera watched')),
      seconds: num(rule.afterSeconds, (afterSeconds) => onChange({ ...rule, afterSeconds }), tr('Seconds empty'), 1, 600),
      shot: pick(rule.to, (to) => onChange({ ...rule, to }), tr('Cut to')),
      back: num(rule.backSeconds, (backSeconds) => onChange({ ...rule, backSeconds }), tr('Seconds back'), 0, 600)
    })
  } else if (rule.kind === 'activity') {
    const current = rule.sources[0] ?? '@cameras'
    sentence = rich('Movement on {camera} ({level}) for {seconds}s: cut to it, for up to {longest}s', {
      camera: pick(current, (s) => onChange({ ...rule, sources: [s] }), tr('Cameras watched'), [{ value: '@cameras', label: tr('any other camera') }]),
      level: (
        <Select
          value={rule.level}
          aria-label={tr('How much movement')}
          options={[
            { value: 'low', label: tr('a little') },
            { value: 'medium', label: tr('some') },
            { value: 'high', label: tr('a lot') }
          ]}
          onChange={(e) => onChange({ ...rule, level: e.target.value as 'low' | 'medium' | 'high' })}
          style={{ ...small, width: 90 }}
        />
      ),
      seconds: num(rule.afterSeconds, (afterSeconds) => onChange({ ...rule, afterSeconds }), tr('Seconds moving'), 0, 120),
      longest: num(rule.maxSeconds, (maxSeconds) => onChange({ ...rule, maxSeconds }), tr('Longest shot'), 2, 600)
    })
  } else {
    sentence = rich('When {event}: cut to {shot} for {seconds}s', {
      event: (
        <Select
          value={rule.event}
          aria-label={tr('Screen change')}
          options={STREAM_EVENTS.map((e) => ({ value: e, label: EVENT_LABEL[e] }))}
          onChange={(e) => onChange({ ...rule, event: e.target.value as StreamAppEvent })}
          style={{ ...small, width: 140 }}
        />
      ),
      shot: pick(rule.to, (to) => onChange({ ...rule, to }), tr('Cut to')),
      seconds: num(rule.holdSeconds, (holdSeconds) => onChange({ ...rule, holdSeconds }), tr('Seconds held'), 1, 3600)
    })
  }
  return (
    <div data-rule={rule.id} data-rule-kind={rule.kind} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderTop: '1px solid var(--border)', fontSize: 13 }}>
      <Toggle checked={rule.enabled} onChange={(enabled) => onChange({ ...rule, enabled })} title={rule.enabled ? tr('On') : tr('Off')} />
      <span style={{ flex: 1, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, opacity: rule.enabled ? 1 : 0.55 }}>{sentence}</span>
      <Button size="sm" icon disabled={index === 0} title={tr('Move up')} aria-label={tr('Move up')} onClick={() => onMove(-1)}>
        ↑
      </Button>
      <Button size="sm" icon disabled={index === count - 1} title={tr('Move down')} aria-label={tr('Move down')} onClick={() => onMove(1)}>
        ↓
      </Button>
      <Button size="sm" onClick={onRemove}>
        {tr('Remove')}
      </Button>
    </div>
  )
}

/** The pictures worth cutting to by themselves: not a colour, bars or black. */
const shots = (sources: readonly SwitcherSource[]): SwitcherSource[] => sources.filter((x) => ['input', 'slides', 'media', 'super'].includes(x.kind))

const AutoTab: React.FC<{ s: StreamSettings; save: Save }> = ({ s, save }) => {
  const all = useStore((st) => st.stream?.switcher.sources)
  const { provider: aiProvider } = useAiProvider()
  const aiConnected = aiProvider !== null
  const { menu, openUnder } = useMenu()
  const auto = s.auto
  const sources = useMemo(() => shots(all ?? []).map((x) => ({ value: x.key, label: x.long })), [all])
  const cameras = useMemo(() => (all ?? []).filter((x) => x.kind === 'input').map((x) => ({ value: x.key, label: x.long })), [all])
  const setAuto = (p: Partial<StreamSettings['auto']>): void => save({ stream: { auto: { ...auto, ...p } } })
  const setRules = (rules: SwitchRule[]): void => setAuto({ rules })
  const add = (kind: SwitchRule['kind']): void => {
    const id = makeId()
    const rule: SwitchRule =
      kind === 'cover'
        ? { id, enabled: true, kind, watch: '@lead', to: '@media', afterSeconds: 6, backSeconds: 3 }
        : kind === 'activity'
          ? { id, enabled: true, kind, sources: ['@cameras'], level: 'medium', afterSeconds: 2, maxSeconds: 12 }
          : { id, enabled: true, kind, event: 'scripture', to: '@media', holdSeconds: 10 }
    setRules([...auto.rules, rule])
  }
  const named = (key: StreamSourceKey | null): string => (key ? sourceName(key, all ?? []) : '')
  return (
    <>
      <Card title={tr('Automatic switching')}>
        <SegRow
          label={tr('Vision')}
          desc={auto.vision === 'offline' ? tr('Runs on this computer') : tr('Sends camera stills to your AI provider')}
          value={auto.vision}
          options={[
            { value: 'offline', label: tr('Offline') },
            { value: 'online', label: tr('Online'), disabled: !aiConnected, title: aiConnected ? undefined : tr('Connect an AI provider first') }
          ]}
          onChange={(vision) => setAuto({ vision })}
        />
        <SelectRow
          label={tr('Lead camera')}
          value={auto.lead ?? ''}
          options={[{ value: '', label: tr('None') }, ...cameras, ...(auto.lead && !cameras.some((o) => o.value === auto.lead) ? [{ value: auto.lead, label: missing(auto.lead, named(auto.lead)) }] : [])]}
          onChange={(lead) => setAuto({ lead: lead || null })}
        />
        <SelectRow
          label={tr('Media feed')}
          desc={tr('Source with your slides')}
          value={auto.media ?? ''}
          options={[{ value: '', label: tr('None') }, ...sources, ...(auto.media && !sources.some((o) => o.value === auto.media) ? [{ value: auto.media, label: missing(auto.media, named(auto.media)) }] : [])]}
          onChange={(media) => setAuto({ media: media || null })}
        />
        <NumberRow label={tr('Shortest shot')} desc={tr('Seconds')} value={auto.minShotSeconds} min={1} max={120} onCommit={(minShotSeconds) => setAuto({ minShotSeconds })} />
        <NumberRow label={tr('Pause after a manual cut')} desc={tr('Seconds')} value={auto.manualHoldSeconds} min={0} max={600} onCommit={(manualHoldSeconds) => setAuto({ manualHoldSeconds })} />
        <SegRow
          label={tr('In Auto')}
          value={auto.transition}
          options={[
            { value: 'auto', label: tr('Transition') },
            { value: 'cut', label: trx('transition', 'Cut') }
          ]}
          onChange={(transition) => setAuto({ transition })}
        />
      </Card>
      <Card
        title={tr('Rules')}
        desc={tr('Higher rules take priority')}
        actions={
          <Button
            size="sm"
            disabled={auto.rules.length >= MAX_RULES}
            onClick={(e) =>
              openUnder(e, [
                { label: tr('Cover an empty camera'), onSelect: () => add('cover') },
                { label: tr('Follow movement'), onSelect: () => add('activity') },
                { label: tr('Cut on screen changes'), onSelect: () => add('event') }
              ])
            }
          >
            {tr('Add rule')}
          </Button>
        }
      >
        {auto.rules.length === 0 && <NoteRow>{tr('No rules yet')}</NoteRow>}
        {auto.rules.map((rule, i) => (
          <RuleRow
            key={rule.id}
            rule={rule}
            index={i}
            count={auto.rules.length}
            sources={sources}
            named={(key) => named(key as StreamSourceKey)}
            onChange={(next) => setRules(auto.rules.map((r) => (r.id === rule.id ? next : r)))}
            onMove={(dir) => {
              const rules = [...auto.rules]
              const j = i + dir
              ;[rules[i], rules[j]] = [rules[j], rules[i]]
              setRules(rules)
            }}
            onRemove={() => setRules(auto.rules.filter((r) => r.id !== rule.id))}
          />
        ))}
      </Card>
      {menu}
    </>
  )
}

/* ---------------------------------------------------------------- page */

export const LivePage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((st) => st.patchSettings)
  const { push } = useToast()
  const [tab, setTab] = useSettingsTab(TABS)
  if (!settings) return <PageBusy />
  const save: Save = (change) => void patchSettings(change).catch((err) => push('error', errText(err)))
  return (
    <>
      <PageHead id="live" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      <Stack>
        {tab === 'Switcher' && <SwitcherTab settings={settings} save={save} />}
        {tab === 'Recording' && <RecordingTab settings={settings} save={save} />}
        {tab === 'Streaming' && <StreamingTab s={settings.stream} save={save} />}
        {tab === 'Automatic switching' && <AutoTab s={settings.stream} save={save} />}
      </Stack>
    </>
  )
}
