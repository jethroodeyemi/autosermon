/**
 * Stream.
 *
 * Where the stream goes and how it looks; which switcher makes it — this
 * computer with its cameras, or an ATEM on the network — and how automatic
 * switching chooses what is on air. The stream key is sent to the main
 * process to keep encrypted and never read back: the page knows only that
 * one is stored.
 */
import React, { useMemo, useState } from 'react'
import type { StreamAppEvent, StreamSettings, StreamSourceKey, SwitchRule } from '@shared/types'
import { MAX_CAMERAS, MAX_RULES, STREAM_EVENTS, SUGGESTED_KBPS, VIDEO_KBPS, coerceServerUrl, keyedOnAir, sourceName } from '@shared/stream'
import { isStageOutput } from '@shared/stage'
import { makeId } from '@shared/defaults'
import { useStore } from '@/store'
import { useAiProvider } from '@/hooks/useAiProvider'
import { Button, Card, Input, Select, Toggle, useMenu, useToast } from '@/components/ui'
import type { DeviceChoice } from '@/stream/devices'
import { inputDeviceOf, inputDeviceOptions, inputDeviceValue, useDevices } from '@/hooks/useDevices'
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

const TABS = ['Stream', 'Switcher', 'Automatic switching']

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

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

/* ------------------------------------------------------------- Stream */

const KeyRow: React.FC<{ hasKey: boolean; youtube: boolean }> = ({ hasKey, youtube }) => {
  const { push } = useToast()
  const [draft, setDraft] = useState('')
  const save = async (): Promise<void> => {
    try {
      await window.autosermon['stream:setKey'](draft)
      setDraft('')
      push('success', 'Stream key saved.')
    } catch (err) {
      push('error', errText(err))
    }
  }
  return (
    <ActionRow
      label="Stream key"
      desc={hasKey ? 'Saved' : youtube ? 'From YouTube Studio › Go live › Stream' : undefined}
      button={hasKey ? 'Remove' : 'Save'}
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
            aria-label="Stream key"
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

const StreamTab: React.FC<{ s: StreamSettings; patch: (p: Partial<StreamSettings>) => void; sound: DeviceChoice[] }> = ({ s, patch, sound }) => {
  const stream = useStore((st) => st.stream)
  const { push } = useToast()
  const ffmpeg = stream?.ffmpeg
  const suggested = SUGGESTED_KBPS[s.resolution][s.fps]
  const atemSends = s.switcher === 'atem' && s.sender === 'atem'
  // A stream on air keeps the size, rate and sound it started with: a change waits for the next one.
  const next = stream?.run ? 'Applies to the next stream' : undefined
  return (
    <>
      <Card title="Destination">
        <SegRow
          label="Service"
          value={s.service}
          options={[
            { value: 'youtube', label: 'YouTube' },
            { value: 'custom', label: 'Custom server' }
          ]}
          onChange={(service) => patch({ service })}
        />
        {s.service === 'custom' && (
          <TextRow
            label="Server"
            value={s.serverUrl}
            placeholder="rtmps://live.example.com/app"
            width={300}
            // The settings keep only an RTMP or RTMPS address: anything else is said here, not dropped without a word.
            validate={(url) => (!url.trim() || coerceServerUrl(url) ? null : 'Use an rtmp:// or rtmps:// address')}
            onCommit={(serverUrl) => patch({ serverUrl: serverUrl.trim() })}
          />
        )}
        <KeyRow hasKey={s.hasKey} youtube={s.service === 'youtube'} />
      </Card>
      {atemSends && (
        <Card title="Quality">
          <NoteRow>Quality and sound are set on the ATEM</NoteRow>
        </Card>
      )}
      {!atemSends && (
      <>
      <Card title="Quality" desc={next}>
        <SegRow
          label="Resolution"
          value={s.resolution}
          options={[
            { value: '720p', label: '720p' },
            { value: '1080p', label: '1080p' }
          ]}
          onChange={(resolution) => patch({ resolution, videoKbps: SUGGESTED_KBPS[resolution][s.fps] })}
        />
        <SegRow
          label="Frame rate"
          value={String(s.fps) as '30' | '60'}
          options={[
            { value: '30', label: '30' },
            { value: '60', label: '60' }
          ]}
          onChange={(fps) => patch({ fps: Number(fps) as 30 | 60, videoKbps: SUGGESTED_KBPS[s.resolution][Number(fps) as 30 | 60] })}
        />
        <NumberRow
          label="Video bitrate"
          desc={`kbit/s · YouTube suggests ${suggested}`}
          value={s.videoKbps}
          min={VIDEO_KBPS.min}
          max={VIDEO_KBPS.max}
          onCommit={(videoKbps) => patch({ videoKbps })}
        />
      </Card>
      <Card title="Sound" desc={next}>
        <DeviceRow
          label="Input"
          list={sound}
          device={s.audioDevice}
          index={s.audioDeviceIndex}
          none="None"
          onChange={(audioDevice, audioDeviceIndex) => patch({ audioDevice, audioDeviceIndex })}
        />
      </Card>
      {/* Downloaded once, by itself with the first stream; nothing to see here after that. */}
      {ffmpeg?.state !== 'ready' && (
        <Card title="Encoder">
          <StatusRow
            label="Status"
            status={
              ffmpeg?.state === 'installing'
                ? `Downloading · ${ffmpeg.percent}%`
                : ffmpeg?.state === 'failed'
                  ? (ffmpeg.error ?? 'Download failed')
                  : 'Not installed'
            }
            tone={ffmpeg?.state === 'failed' ? 'bad' : 'idle'}
            button="Download"
            busy={ffmpeg?.state === 'installing'}
            onClick={() => void window.autosermon['stream:installEncoder']().catch((e) => push('error', errText(e)))}
          />
        </Card>
      )}
      </>
      )}
    </>
  )
}

/* ------------------------------------------------------------ Switcher */

const CamerasCard: React.FC<{ s: StreamSettings; patch: (p: Partial<StreamSettings>) => void; cameras: DeviceChoice[] }> = ({ s, patch, cameras }) => {
  const setCamera = (id: string, change: Partial<StreamSettings['cameras'][number]>): void =>
    patch({ cameras: s.cameras.map((c) => (c.id === id ? { ...c, ...change } : c)) })
  // The first plugged in that no camera has yet: of two identical ones, the second goes to the next camera.
  const free = inputDeviceOptions(cameras, { device: '' }).find((o) => !s.cameras.some((c) => inputDeviceValue(c) === o.value))
  return (
    <Card
      title="Cameras"
      actions={
        <Button
          size="sm"
          disabled={!free || s.cameras.length >= MAX_CAMERAS}
          title={!free ? 'Every camera plugged in is added' : undefined}
          onClick={() => free && patch({ cameras: [...s.cameras, { id: makeId(), name: `Camera ${s.cameras.length + 1}`, ...inputDeviceOf(free) }] })}
        >
          Add camera
        </Button>
      }
    >
      {s.cameras.length === 0 && <NoteRow>No cameras yet</NoteRow>}
      {s.cameras.map((c) => {
        const options = inputDeviceOptions(cameras, c)
        return (
          <div key={c.id} data-camera={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 14px', borderTop: '1px solid var(--border)' }}>
            <Input
              defaultValue={c.name}
              aria-label="Camera name"
              onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== c.name && setCamera(c.id, { name: e.target.value.trim() })}
              style={{ width: 160, height: 26 }}
            />
            <Select
              value={inputDeviceValue(c)}
              aria-label={`${c.name} device`}
              options={options}
              onChange={(e) => {
                const chosen = options.find((o) => o.value === e.target.value)
                if (chosen) setCamera(c.id, inputDeviceOf(chosen))
              }}
              style={{ flex: 1, maxWidth: 320 }}
            />
            <Button size="sm" onClick={() => patch({ cameras: s.cameras.filter((x) => x.id !== c.id) })}>
              Remove
            </Button>
          </div>
        )
      })}
    </Card>
  )
}

/**
 * The screen plugged into the ATEM for its graphics: keyed there on its
 * background colour, and taken straight to air while a look fills it.
 */
const GraphicsCard: React.FC<{ s: StreamSettings; patch: (p: Partial<StreamSettings>) => void; cameras: DeviceChoice[] }> = ({ s, patch, cameras }) => {
  const atem = useStore((st) => st.stream?.atem)
  const outputs = useStore((st) => st.program.outputs)
  const audience = outputs.filter((o) => !isStageOutput(o))
  const g = s.atem
  const set = (next: Partial<StreamSettings['atem']>): void => patch({ atem: { ...g, ...next } })
  const screen = audience.find((o) => o.id === g.graphicsOutputId) ?? null
  const connected = atem?.status === 'connected'
  const inputs = connected ? atem.inputs.filter((i) => i.kind === 'external') : []
  const chosen = g.graphicsInput
  const inputName = (chosen !== null && inputs.find((i) => i.id === chosen)?.long) || `input ${chosen}`
  const inputOptions = [
    { value: '', label: 'Choose…' },
    ...inputs.map((i) => ({ value: String(i.id), label: i.long || i.short || `Input ${i.id}` })),
    ...(chosen !== null && !inputs.some((i) => i.id === chosen) ? [{ value: String(chosen), label: `Input ${chosen}` }] : [])
  ]
  const needs = !screen?.background
    ? 'Needs a background color on the screen (Settings → Outputs)'
    : connected && chosen !== null && !keyedOnAir(atem, chosen)
      ? `Needs a key of ${inputName} on air`
      : 'Back to the key as the look goes'
  return (
    <Card title="Graphics">
      <SelectRow
        label="Screen"
        desc="Plugged into the ATEM, keyed on its background color"
        value={g.graphicsOutputId ?? ''}
        options={[{ value: '', label: 'None' }, ...audience.map((o) => ({ value: o.id, label: o.name }))]}
        onChange={(id) => set({ graphicsOutputId: id || null })}
      />
      {g.graphicsOutputId && (
        <>
          <SelectRow
            label="Input"
            desc="Where it comes in on the ATEM"
            value={chosen === null ? '' : String(chosen)}
            options={inputOptions}
            onChange={(v) => set({ graphicsInput: v ? Number(v) : null })}
          />
          <SwitchRow label="Cut to it for full-screen looks" desc={needs} checked={g.cutToGraphics} onChange={(cutToGraphics) => set({ cutToGraphics })} />
          {s.sender !== 'app' && (
            <DeviceRow
              label="Program"
              desc="Capture device carrying the ATEM’s program; never shown on this screen"
              list={cameras}
              device={g.programDevice}
              index={g.programDeviceIndex}
              none="None"
              onChange={(programDevice, programDeviceIndex) => set({ programDevice, programDeviceIndex })}
            />
          )}
        </>
      )}
    </Card>
  )
}

const SwitcherTab: React.FC<{ s: StreamSettings; patch: (p: Partial<StreamSettings>) => void; cameras: DeviceChoice[] }> = ({ s, patch, cameras }) => {
  const stream = useStore((st) => st.stream)
  const outputs = useStore((st) => st.program.outputs)
  const { push } = useToast()
  const atem = stream?.atem
  const audience = outputs.filter((o) => !isStageOutput(o))
  return (
    <>
      <Card title="Switcher">
        <SegRow
          label="Switch with"
          value={s.switcher}
          options={[
            { value: 'app', label: 'This computer' },
            { value: 'atem', label: 'ATEM' }
          ]}
          onChange={(switcher) => patch({ switcher, sender: switcher === 'app' ? 'app' : 'atem' })}
        />
      </Card>
      {s.switcher === 'app' ? (
        <>
          <CamerasCard s={s} patch={patch} cameras={cameras} />
          <Card title="Overlay">
            <SelectRow
              label="Screen"
              desc="Shown over the cameras"
              value={s.overlayOutputId ?? ''}
              options={[{ value: '', label: 'None' }, ...audience.map((o) => ({ value: o.id, label: o.name }))]}
              onChange={(id) => patch({ overlayOutputId: id || null })}
            />
          </Card>
        </>
      ) : (
        <>
          <Card title="ATEM">
            <TextRow label="Address" value={s.atem.address} placeholder="192.168.10.240" width={180} onCommit={(address) => patch({ atem: { ...s.atem, address } })} />
            <StatusRow
              label="Switcher"
              status={
                atem?.status === 'connected'
                  ? `${atem.model} · firmware ${atem.firmware}`
                  : atem?.status === 'connecting'
                    ? (atem.error ?? 'Connecting…')
                    : atem?.status === 'lost'
                      ? 'Connection lost'
                      : 'Not connected'
              }
              tone={atem?.status === 'connected' ? 'ok' : atem?.status === 'off' ? 'idle' : 'warn'}
              button={atem?.status === 'off' ? 'Connect' : 'Disconnect'}
              // No address is sent: an edited one was saved as the field lost focus, ahead of this
              // click, while this render may still hold the old one and would put it back.
              onClick={() =>
                void (atem?.status === 'off' ? window.autosermon['atem:connect']() : window.autosermon['atem:disconnect']()).catch((e) =>
                  push('error', errText(e))
                )
              }
            />
            <DeviceRow
              label="Multiview"
              desc="Capture device carrying the ATEM’s multiview"
              list={cameras}
              device={s.atem.multiviewDevice}
              index={s.atem.multiviewDeviceIndex}
              none="None"
              onChange={(multiviewDevice, multiviewDeviceIndex) => patch({ atem: { ...s.atem, multiviewDevice, multiviewDeviceIndex } })}
            />
          </Card>
          <GraphicsCard s={s} patch={patch} cameras={cameras} />
          <Card title="Sending">
            <SegRow
              label="Sent by"
              desc={s.sender === 'atem' && atem?.status === 'connected' && !atem.streaming ? 'This switcher cannot stream' : undefined}
              value={s.sender}
              options={[
                { value: 'atem', label: 'The ATEM', disabled: atem?.status === 'connected' && !atem.streaming },
                { value: 'app', label: 'This computer' }
              ]}
              onChange={(sender) => patch({ sender })}
            />
            {s.sender === 'app' && (
              <DeviceRow
                label="Program"
                desc="Capture device carrying the ATEM’s program"
                list={cameras}
                device={s.atem.programDevice}
                index={s.atem.programDeviceIndex}
                none="Choose…"
                onChange={(programDevice, programDeviceIndex) => patch({ atem: { ...s.atem, programDevice, programDeviceIndex } })}
              />
            )}
          </Card>
        </>
      )}
    </>
  )
}

/* --------------------------------------------------- Automatic switching */

const EVENT_LABEL: Record<StreamAppEvent, string> = {
  scripture: 'a verse goes up',
  song: 'a song starts',
  slides: 'a slide goes up',
  media: 'media starts',
  clear: 'the screens clear'
}

const ROLES: Array<{ value: StreamSourceKey; label: string }> = [
  { value: '@lead', label: 'the lead camera' },
  { value: '@media', label: 'the media feed' }
]

const small: React.CSSProperties = { height: 24, fontSize: 12 }

/** A saved choice no longer on offer, by its name. */
const missing = (name: string): string => (name.endsWith('(missing)') ? name : `${name} (missing)`)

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
      options={[...extra, ...sources, ...([...extra, ...sources].some((o) => o.value === value) ? [] : [{ value, label: missing(named(value)) }])]}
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
    sentence = (
      <>
        Nobody on {pick(rule.watch, (watch) => onChange({ ...rule, watch }), 'Camera watched')} for {num(rule.afterSeconds, (afterSeconds) => onChange({ ...rule, afterSeconds }), 'Seconds empty', 1, 600)}s: cut to{' '}
        {pick(rule.to, (to) => onChange({ ...rule, to }), 'Cut to')}, back after {num(rule.backSeconds, (backSeconds) => onChange({ ...rule, backSeconds }), 'Seconds back', 0, 600)}s
      </>
    )
  } else if (rule.kind === 'activity') {
    const current = rule.sources[0] ?? '@cameras'
    sentence = (
      <>
        Movement on{' '}
        {pick(current, (s) => onChange({ ...rule, sources: [s] }), 'Cameras watched', [{ value: '@cameras', label: 'any other camera' }])} (
        <Select
          value={rule.level}
          aria-label="How much movement"
          options={[
            { value: 'low', label: 'a little' },
            { value: 'medium', label: 'some' },
            { value: 'high', label: 'a lot' }
          ]}
          onChange={(e) => onChange({ ...rule, level: e.target.value as 'low' | 'medium' | 'high' })}
          style={{ ...small, width: 90 }}
        />
        ) for {num(rule.afterSeconds, (afterSeconds) => onChange({ ...rule, afterSeconds }), 'Seconds moving', 0, 120)}s: cut to it, for up to{' '}
        {num(rule.maxSeconds, (maxSeconds) => onChange({ ...rule, maxSeconds }), 'Longest shot', 2, 600)}s
      </>
    )
  } else {
    sentence = (
      <>
        When{' '}
        <Select
          value={rule.event}
          aria-label="Screen change"
          options={STREAM_EVENTS.map((e) => ({ value: e, label: EVENT_LABEL[e] }))}
          onChange={(e) => onChange({ ...rule, event: e.target.value as StreamAppEvent })}
          style={{ ...small, width: 140 }}
        />
        : cut to {pick(rule.to, (to) => onChange({ ...rule, to }), 'Cut to')} for {num(rule.holdSeconds, (holdSeconds) => onChange({ ...rule, holdSeconds }), 'Seconds held', 1, 3600)}s
      </>
    )
  }
  return (
    <div data-rule={rule.id} data-rule-kind={rule.kind} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderTop: '1px solid var(--border)', fontSize: 13 }}>
      <Toggle checked={rule.enabled} onChange={(enabled) => onChange({ ...rule, enabled })} title={rule.enabled ? 'On' : 'Off'} />
      <span style={{ flex: 1, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, opacity: rule.enabled ? 1 : 0.55 }}>{sentence}</span>
      <Button size="sm" icon disabled={index === 0} title="Move up" aria-label="Move up" onClick={() => onMove(-1)}>
        ↑
      </Button>
      <Button size="sm" icon disabled={index === count - 1} title="Move down" aria-label="Move down" onClick={() => onMove(1)}>
        ↓
      </Button>
      <Button size="sm" onClick={onRemove}>
        Remove
      </Button>
    </div>
  )
}

const AutoTab: React.FC<{ s: StreamSettings; patch: (p: Partial<StreamSettings>) => void }> = ({ s, patch }) => {
  const stream = useStore((st) => st.stream)
  const { provider: aiProvider } = useAiProvider()
  const aiConnected = aiProvider !== null
  const { menu, openUnder } = useMenu()
  const auto = s.auto
  const sources = useMemo(
    () => (stream?.sources ?? []).map((x) => ({ value: x.key, label: x.name })),
    [stream?.sources]
  )
  const setAuto = (p: Partial<StreamSettings['auto']>): void => patch({ auto: { ...auto, ...p } })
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
  const named = (key: StreamSourceKey | null): string =>
    key ? sourceName(key, { cameras: s.cameras, atemInputs: stream?.atem.inputs.map((i) => ({ id: i.id, name: i.long || i.short })) }) : ''
  return (
    <>
      <Card title="Automatic switching">
        <SegRow
          label="Mode"
          desc={auto.mode === 'assist' ? 'Puts its choice on Preview for you to take' : auto.mode === 'auto' ? 'Takes its choice to air' : undefined}
          value={auto.mode}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'assist', label: 'Assist' },
            { value: 'auto', label: 'Auto' }
          ]}
          onChange={(mode) => setAuto({ mode })}
        />
        <SegRow
          label="Vision"
          desc={auto.vision === 'offline' ? 'Detects people and movement on this computer' : 'Sends camera stills to your AI provider'}
          value={auto.vision}
          options={[
            { value: 'offline', label: 'Offline' },
            { value: 'online', label: 'Online', disabled: !aiConnected, title: aiConnected ? undefined : 'Connect an AI provider first' }
          ]}
          onChange={(vision) => setAuto({ vision })}
        />
        <SelectRow
          label="Lead camera"
          value={auto.lead ?? ''}
          options={[{ value: '', label: 'None' }, ...sources, ...(auto.lead && !sources.some((o) => o.value === auto.lead) ? [{ value: auto.lead, label: missing(named(auto.lead)) }] : [])]}
          onChange={(lead) => setAuto({ lead: lead || null })}
        />
        <SelectRow
          label="Media feed"
          desc="The source showing your slides"
          value={auto.media ?? ''}
          options={[{ value: '', label: 'None' }, ...sources, ...(auto.media && !sources.some((o) => o.value === auto.media) ? [{ value: auto.media, label: missing(named(auto.media)) }] : [])]}
          onChange={(media) => setAuto({ media: media || null })}
        />
        <NumberRow label="Shortest shot" desc="Seconds" value={auto.minShotSeconds} min={1} max={120} onCommit={(minShotSeconds) => setAuto({ minShotSeconds })} />
        <NumberRow label="Pause after a manual cut" desc="Seconds" value={auto.manualHoldSeconds} min={0} max={600} onCommit={(manualHoldSeconds) => setAuto({ manualHoldSeconds })} />
        <SegRow
          label="In Auto"
          value={auto.transition}
          options={[
            { value: 'auto', label: 'Transition' },
            { value: 'cut', label: 'Cut' }
          ]}
          onChange={(transition) => setAuto({ transition })}
        />
      </Card>
      <Card
        title="Rules"
        desc="Higher rules take priority"
        actions={
          <Button
            size="sm"
            disabled={auto.rules.length >= MAX_RULES}
            onClick={(e) =>
              openUnder(e, [
                { label: 'Cover an empty camera', onSelect: () => add('cover') },
                { label: 'Follow movement', onSelect: () => add('activity') },
                { label: 'Cut on screen changes', onSelect: () => add('event') }
              ])
            }
          >
            Add rule
          </Button>
        }
      >
        {auto.rules.length === 0 && <NoteRow>No rules: the lead camera stays on</NoteRow>}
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

export const StreamPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((st) => st.patchSettings)
  const { push } = useToast()
  const [tab, setTab] = useSettingsTab(TABS)
  const { cameras, sound } = useDevices()
  if (!settings) return <PageBusy />
  const s = settings.stream
  const patch = (p: Partial<StreamSettings>): void => {
    void patchSettings({ stream: p }).catch((err) => push('error', errText(err)))
  }
  return (
    <>
      <PageHead id="stream" />
      <PageTabs tabs={TABS} value={tab} onChange={setTab} />
      <Stack>
        {tab === 'Stream' && <StreamTab s={s} patch={patch} sound={sound} />}
        {tab === 'Switcher' && <SwitcherTab s={s} patch={patch} cameras={cameras} />}
        {tab === 'Automatic switching' && <AutoTab s={s} patch={patch} />}
      </Stack>
    </>
  )
}
