/**
 * The panel, arranged as an ATEM Mini Extreme's: sound, Select bus, the keys,
 * recording and streaming along the top; camera and audio keys in a column
 * above each input; picture in picture, macros, effects and video out at the
 * right; the inputs with Cut, Auto and Fade to black along the bottom.
 *
 * Every key works on whichever switcher the page is on, and what a switcher
 * does not have is not there: an ATEM Mini has one key, this computer two.
 */
import { tr, trn, trx } from '@shared/i18n'
import { fixed } from '@shared/units'
import React, { useMemo, useState } from 'react'
import {
  APP_SOUND,
  DURATIONS,
  EFFECTS,
  GAIN_DB,
  KEY_TYPES,
  PIP_POSITIONS,
  pipPositionOf,
  type AudioChannel,
  type CameraControlId,
  type SwitcherSource
} from '@shared/switcher'
import type { StreamSourceKey } from '@shared/types'
import { ChevronIcon, cx } from '@/components/ui'
import { FaderBar, Key, type Lamp } from './controls'
import { MoveIcon, PatternIcon, PipIcon, UpIcon } from './icons'
import { LiveContext, inName, laidOut, nameOf, useLive, type PaletteId } from './live'
import { useRecording, useStreaming } from './output'
import css from './live.module.css'

/** The input positions a panel always has. */
const POSITIONS = 8
const DB_STEP = 1

/** A few keys under one name; the name opens what else can be set, or goes on to the next one there is. */
const Group: React.FC<React.PropsWithChildren<{ title: string; opens?: PaletteId; next?: { title: string; go: () => void }; className?: string }>> = ({
  title,
  opens,
  next,
  className,
  children
}) => {
  const { show } = useLive()
  return (
    <div className={cx(css.group, className)} role="group" aria-label={title}>
      {opens || next ? (
        <button type="button" className={css.groupTitle} title={next?.title} onMouseDown={(e) => e.preventDefault()} onClick={() => (next ? next.go() : show(opens!))}>
          {title}
          {next && <ChevronIcon dir="right" size={8} />}
        </button>
      ) : (
        <span className={css.groupTitle}>{title}</span>
      )}
      {children}
    </div>
  )
}

/*
 * What is printed on the keys (On, Off, AFV, CUT, FTB) is English in every
 * language, as on every ATEM's panel. Their names for a screen reader, the
 * tooltips and the names of the groups are in the app's.
 */

/* ------------------------------------------------------- along the top */

/** A microphone, or the headphones: on, off, up and down. */
const SoundGroup: React.FC<{ title: string; name: string; on: boolean | null; onSet: (on: boolean) => void; gainDb: number; onGain: (gainDb: number) => void }> = ({
  title,
  name,
  on,
  onSet,
  gainDb,
  onGain
}) => {
  const none = on === null
  const step = (by: number): void => onGain(Math.min(GAIN_DB.max, Math.max(GAIN_DB.min, gainDb + by)))
  return (
    <Group title={title} opens="audio" className={css.sound}>
      <Key lamp={on ? 'red' : null} disabled={none || undefined} title={name} onClick={() => onSet(true)}>
        On
      </Key>
      <Key repeat disabled={none || undefined} aria-label={tr('{name} louder', { name })} title={tr('{name} louder', { name })} onClick={() => step(DB_STEP)}>
        <UpIcon />
      </Key>
      <Key lamp={on === false ? 'white' : null} disabled={none || undefined} title={name} onClick={() => onSet(false)}>
        Off
      </Key>
      <Key repeat disabled={none || undefined} aria-label={tr('{name} quieter', { name })} title={tr('{name} quieter', { name })} onClick={() => step(-DB_STEP)}>
        <UpIcon down />
      </Key>
    </Group>
  )
}

/** Something Select bus can put a source in. */
interface Destination {
  id: string
  label: string
  title: string
  palette: PaletteId
  source: StreamSourceKey | null
  sources: readonly SwitcherSource[]
  choose: (source: StreamSourceKey) => void
}

const SHORT_TYPE: Record<string, string> = { luma: 'Lum', chroma: 'Chr', pattern: 'Ptn', dve: 'DVE' }

const useDestinations = (): Destination[] => {
  const { view, act } = useLive()
  return useMemo(() => {
    const sources = view.sources
    const out: Destination[] = []
    view.keys.forEach((k, i) => {
      const at = { palette: `key${i + 1}` as PaletteId, sources }
      // The first two keys have one for each of their types, as the hardware has them; any others take the type they are on.
      const types = i < 2 ? KEY_TYPES : [{ id: k.type, label: '' }]
      for (const t of types) {
        out.push({
          ...at,
          id: `key${i + 1}:${t.id}`,
          label: `K${i + 1} ${i < 2 ? SHORT_TYPE[t.id] : ''}`.trim(),
          title: t.label ? tr('Key {n} {type}', { n: i + 1, type: t.label }) : tr('Key {n}', { n: i + 1 }),
          source: k.type === t.id ? k.fill : null,
          choose: (fill) => act({ kind: 'key', key: i, set: { type: t.id, fill } })
        })
      }
    })
    view.dsks.forEach((k, i) =>
      out.push({ id: `dsk${i + 1}`, label: `DSK${i + 1}`, title: `DSK ${i + 1}`, palette: `dsk${i + 1}`, source: k.fill, sources, choose: (fill) => act({ kind: 'dsk', dsk: i, set: { fill } }) })
    )
    const t = view.transition
    out.push({ id: 'dip', label: 'Dip', title: tr('Dip source'), palette: 'transition', source: t.dip, sources, choose: (source) => act({ kind: 'dip', source }) })
    out.push({
      id: 'wipe',
      label: 'Wipe',
      title: tr('Wipe border source'),
      palette: 'transition',
      source: t.wipe.borderSource,
      sources,
      choose: (borderSource) => act({ kind: 'wipe', set: { borderSource } })
    })
    if (t.sting) {
      out.push({
        id: 'sting',
        label: 'Sting',
        title: tr('Sting player'),
        palette: 'transition',
        source: view.players[t.sting.player]?.source ?? null,
        sources: sources.filter((s) => view.players.some((p) => p.source === s.key)),
        choose: (source) => act({ kind: 'sting', set: { player: view.players.findIndex((p) => p.source === source) } })
      })
    }
    return out
  }, [view, act])
}

const SelectBus: React.FC<{ inputs: readonly SwitcherSource[]; others: readonly SwitcherSource[] }> = ({ inputs, others }) => {
  const { view, show } = useLive()
  const destinations = useDestinations()
  const [chosen, setChosen] = useState('')
  const bus = destinations.find((d) => d.id === chosen) ?? null
  const columns = Math.max(Math.max(POSITIONS, inputs.length) + others.length, destinations.length)
  const pick = (s: SwitcherSource | undefined, label: string): React.ReactNode => (
    <Key
      key={label}
      data-pick={s?.key}
      lamp={s && bus?.source === s.key ? 'white' : null}
      disabled={!s || !bus?.sources.some((x) => x.key === s.key) || undefined}
      title={s ? nameOf(view, s.key) : undefined}
      onClick={() => s && bus?.choose(s.key)}
    >
      {label}
    </Key>
  )
  return (
    <Group title={tr('Select bus')} className={css.bus}>
      <div className={css.busKeys} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {Array.from({ length: Math.max(POSITIONS, inputs.length) }, (_, i) => pick(inputs[i], String(i + 1)))}
        {others.map((s) => pick(s, s.short))}
      </div>
      <div className={css.busKeys} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {destinations.map((d) => (
          <Key
            key={d.id}
            data-destination={d.id}
            lamp={d.id === chosen ? 'white' : null}
            title={d.title}
            onClick={() => {
              setChosen(d.id === chosen ? '' : d.id)
              if (d.id !== chosen) show(d.palette)
            }}
          >
            {d.label}
          </Key>
        ))}
      </div>
    </Group>
  )
}

/** On above Off, for a key, a DSK, the recording and the stream. */
const OnOff: React.FC<{
  title: string
  opens: PaletteId
  on: boolean
  words?: [string, string]
  /** What the two are called, for a screen reader. */
  names: [string, string]
  busy?: boolean
  free?: boolean
  onSet: (on: boolean) => void
}> = ({
  title,
  opens,
  on,
  words = ['On', 'Off'],
  names,
  busy,
  free,
  onSet
}) => {
  // The recording and the stream are this computer's too, whether or not an ATEM is connected.
  const disabled = busy || (free ? false : undefined)
  return (
    <Group title={title} opens={opens} className={css.onOff}>
      <Key lamp={on ? 'red' : null} disabled={disabled} aria-label={names[0]} onClick={() => onSet(true)}>
        {words[0]}
      </Key>
      <Key lamp={on ? null : 'white'} disabled={disabled} aria-label={names[1]} onClick={() => onSet(false)}>
        {words[1]}
      </Key>
    </Group>
  )
}

/* --------------------------------------------------- above each input */

/** `now` is what it is called beside its value. */
const CAMERA_KEYS: ReadonlyArray<{ id: CameraControlId; label: string; short?: string; title: string; now: string }> = [
  { id: 'gain', label: 'Gain', get title() { return tr('Gain') }, get now() { return tr('Gain') } },
  { id: 'focus', label: 'Focus', short: 'Foc', get title() { return tr('Focus') }, get now() { return tr('Focus') } },
  { id: 'black', label: 'Black', short: 'Blk', get title() { return tr('Black level') }, get now() { return tr('Black') } },
  { id: 'shutter', label: 'Shut', get title() { return tr('Shutter') }, get now() { return tr('Shutter') } }
]

/** A word on a key, and its short form for a narrow one. */
const Word: React.FC<{ long: string; short?: string }> = ({ long, short }) =>
  short ? (
    <>
      <span className={css.long}>{long}</span>
      <span className={css.short}>{short}</span>
    </>
  ) : (
    <>{long}</>
  )

const CameraColumn: React.FC<{ source: SwitcherSource | undefined; control: CameraControlId; onControl: (control: CameraControlId) => void }> = ({ source, control, onControl }) => {
  const { view, act, pickCamera } = useLive()
  const has = source ? (view.cameras[source.key] ?? []) : []
  const now = has.find((c) => c.id === control)
  const step = (by: number): void => {
    if (source) act({ kind: 'camera', source: source.key, control, step: by })
  }
  const camera = source?.long ?? tr('No input')
  const name = (what: string): string => `${camera} ${inName(what)}`
  const value = now ? `${name(CAMERA_KEYS.find((k) => k.id === control)?.now ?? control)}: ${now.text}` : undefined
  return (
    <div className={css.column} role="group" aria-label={source ? tr('{source} camera', { source: source.long }) : tr('No camera')}>
      {CAMERA_KEYS.map((k) => (
        <Key
          key={k.id}
          lamp={source && control === k.id && has.length > 0 ? 'white' : null}
          disabled={!has.some((c) => c.id === k.id) || undefined}
          aria-label={name(k.title)}
          title={name(k.title)}
          onClick={() => {
            onControl(k.id)
            if (source) pickCamera(source.key)
          }}
        >
          <Word long={k.label} short={k.short} />
        </Key>
      ))}
      <Key repeat disabled={!now || undefined} aria-label={tr('{source} up', { source: camera })} title={value} onClick={() => step(1)}>
        <UpIcon />
      </Key>
      <Key repeat disabled={!now || undefined} aria-label={tr('{source} down', { source: camera })} title={value} onClick={() => step(-1)}>
        <UpIcon down />
      </Key>
    </div>
  )
}

const AudioColumn: React.FC<{ source: SwitcherSource | undefined; channel: AudioChannel | undefined }> = ({ source, channel }) => {
  const { act } = useLive()
  const none = !channel || undefined
  const name = source?.long ?? tr('No input')
  const title = channel ? `${name}: ${channel.name}` : source ? tr('{source}: no audio input', { source: name }) : undefined
  const set = (change: { mix?: AudioChannel['mix']; gainDb?: number }): void => {
    if (channel) act({ kind: 'audio', channel: channel.id, ...change })
  }
  const step = (by: number): void => {
    if (channel) set({ gainDb: Math.min(GAIN_DB.max, Math.max(GAIN_DB.min, channel.gainDb + by)) })
  }
  return (
    <div className={css.column} role="group" aria-label={tr('{name} audio', { name })}>
      <Key lamp={channel?.mix === 'afv' ? 'white' : null} disabled={none} title={title} onClick={() => set({ mix: 'afv' })}>
        AFV
      </Key>
      <Key disabled={none} aria-label={tr('{name} level reset', { name })} title={title} onClick={() => set({ gainDb: 0 })}>
        <Word long="Reset" short="Rst" />
      </Key>
      <Key lamp={channel?.mix === 'on' ? 'red' : null} disabled={none} title={title} onClick={() => set({ mix: 'on' })}>
        On
      </Key>
      <Key lamp={channel?.mix === 'off' ? 'white' : null} disabled={none} title={title} onClick={() => set({ mix: 'off' })}>
        Off
      </Key>
      <Key repeat disabled={none} aria-label={tr('{name} louder', { name })} title={title} onClick={() => step(DB_STEP)}>
        <UpIcon />
      </Key>
      <Key repeat disabled={none} aria-label={tr('{name} quieter', { name })} title={title} onClick={() => step(-DB_STEP)}>
        <UpIcon down />
      </Key>
    </div>
  )
}

/* --------------------------------------------------------- at the right */

const PictureInPicture: React.FC = () => {
  const { view, act } = useLive()
  const key = view.keys[0]
  if (!key) return null
  const on = key.onAir && key.type === 'dve'
  const at = pipPositionOf(key)
  return (
    <Group title={tr('Picture in picture')} opens="key1">
      <Key lamp={on ? 'red' : null} aria-label={tr('Picture in picture on')} onClick={() => act({ kind: 'pip', on: true })}>
        On
      </Key>
      <Key lamp={on ? null : 'white'} aria-label={tr('Picture in picture off')} onClick={() => act({ kind: 'pip', on: false })}>
        Off
      </Key>
      {PIP_POSITIONS.map((p) => (
        <Key key={p.id} lamp={at === p.id ? 'white' : null} aria-label={p.label} title={p.label} onClick={() => act({ kind: 'pip', position: p.id })}>
          <PipIcon position={p.id} />
        </Key>
      ))}
    </Group>
  )
}

const MACRO_KEYS = 6
/** An ATEM counts a rate in frames, so 0.5 s there can be 0.52. */
const NEAR_MS = 25

const Macros: React.FC = () => {
  const { view, act } = useLive()
  return (
    <Group title={tr('Macro')} opens="macros">
      {Array.from({ length: MACRO_KEYS }, (_, i) => {
        const m = view.macros[i]
        return (
          <Key key={i} data-macro={m?.id} lamp={m && view.macroRunning === m.id ? 'red' : null} disabled={!m || undefined} title={m?.name} onClick={() => m && act({ kind: 'macro', id: m.id })}>
            {i + 1}
          </Key>
        )
      })}
    </Group>
  )
}

const Durations: React.FC = () => {
  const { view, act } = useLive()
  return (
    <Group title={tr('Duration')} opens="transition">
      {DURATIONS.map((ms) => (
        <Key key={ms} lamp={Math.abs(view.transition.rateMs - ms) <= NEAR_MS ? 'white' : null} aria-label={trn(ms / 1000, '{n} second', '{n} seconds')} onClick={() => act({ kind: 'rate', ms })}>
          {fixed(ms / 1000, 1)}
        </Key>
      ))}
    </Group>
  )
}

/** The two effects with a word on their key rather than a picture. */
const EFFECT_CAPS: Record<string, string> = { mix: 'Mix', dip: 'Dip' }

const Effects: React.FC = () => {
  const { view, act } = useLive()
  const t = view.transition
  return (
    <Group title={tr('Effect')} opens="transition">
      {EFFECTS.map((e) => {
        const on = t.style === e.style && (e.pattern === undefined || t.wipe.pattern === e.pattern) && (e.move === undefined || t.dve?.move === e.move)
        return (
          <Key
            key={e.id}
            data-effect={e.id}
            lamp={on ? 'white' : null}
            disabled={(e.style === 'dve' && t.dve === null) || undefined}
            aria-label={e.label}
            title={e.label}
            onClick={() => act({ kind: 'style', style: e.style, pattern: e.pattern, move: e.move })}
          >
            {e.move ? <MoveIcon move={e.move} /> : e.pattern ? <PatternIcon pattern={e.pattern} /> : (EFFECT_CAPS[e.id] ?? e.label)}
          </Key>
        )
      })}
    </Group>
  )
}

/** Six rows of two, as the effects beside them. */
const OUT_KEYS = 12

/**
 * What an output carries: the inputs, then what the switcher makes. What is
 * left over is in the Outputs palette. This computer's outputs are its Live
 * screens, and with none the keys are there with nothing to press for.
 */
const VideoOut: React.FC = () => {
  const { view, act } = useLive()
  const [chosen, setChosen] = useState(0)
  const at = Math.max(0, Math.min(chosen, view.outs.length - 1))
  const out = view.outs[at]
  if (!out && view.kind === 'atem') return null
  const inputs = view.outSources.filter((s) => s.kind === 'input').slice(0, POSITIONS)
  const keys = [...inputs, ...view.outSources.filter((s) => s.kind !== 'input')].slice(0, OUT_KEYS)
  const several = view.outs.length > 1
  return (
    <Group
      title={several ? tr('Video out {n}', { n: at + 1 }) : tr('Video out')}
      opens="outputs"
      next={several ? { title: tr('Next output'), go: () => setChosen((at + 1) % view.outs.length) } : undefined}
    >
      {keys.map((s, i) => (
        <Key
          key={s.key}
          data-out={s.key}
          disabled={!out || undefined}
          lamp={out?.source === s.key ? 'white' : null}
          title={out ? `${out.name}: ${s.long}` : s.long}
          onClick={() => out && act({ kind: 'out', out: out.id, source: s.key })}
        >
          {i < inputs.length ? i + 1 : s.short}
        </Key>
      ))}
    </Group>
  )
}

/* --------------------------------------------------------- the two rows */

const BusRow: React.FC<{
  bus: 'program' | 'preview'
  inputs: readonly SwitcherSource[]
  others: readonly SwitcherSource[]
  positions: number
  onEmpty: (e: React.MouseEvent) => void
}> = ({ bus, inputs, others, positions, onEmpty }) => {
  const { view, state, act } = useLive()
  const on = view[bus]
  const moving = view.transition.active && !view.transition.preview
  const suggestion = bus === 'preview' ? state.auto.suggestion : null
  const lamp = (key: string): Lamp | null => (key !== on ? null : bus === 'program' || moving ? 'red' : 'green')
  const press = (key: string): void => act({ kind: bus, source: key })
  const key = (s: SwitcherSource, label: React.ReactNode, className?: string): React.ReactNode => (
    <Key
      key={s.key}
      data-bus={bus}
      data-source={s.key}
      lamp={lamp(s.key)}
      className={cx(className, suggestion?.source === s.key && css.suggested)}
      title={suggestion?.source === s.key ? `${s.long}: ${suggestion.reason}` : s.long}
      aria-label={bus === 'program' ? tr('Program {source}', { source: s.long }) : tr('Preview {source}', { source: s.long })}
      onClick={() => press(s.key)}
    >
      {label}
    </Key>
  )
  return (
    <>
      <span className={css.busName}>{bus === 'program' ? 'PGM' : 'PVW'}</span>
      {Array.from({ length: positions }, (_, i) => {
        const s = inputs[i]
        const label = (
          <>
            <b>{i + 1}</b>
            <small>{s?.short ?? ''}</small>
          </>
        )
        return s ? (
          key(s, label, css.big)
        ) : (
          <Key key={i} className={cx(css.big, css.empty)} title={tr('Add a camera')} disabled={view.kind === 'atem' || undefined} onClick={onEmpty}>
            {label}
          </Key>
        )
      })}
      <span className={css.space} />
      {others.map((s) => key(s, s.short))}
      <span className={css.space} />
    </>
  )
}

interface PanelProps {
  onEmpty: (e: React.MouseEvent) => void
  onRecord: (on: boolean) => void
  onStream: (on: boolean) => void
}

export const Panel: React.FC<PanelProps> = (props) => {
  const live = useLive()
  const laid = useMemo(() => laidOut(live), [live])
  return (
    <LiveContext.Provider value={laid}>
      <Keys {...props} />
    </LiveContext.Provider>
  )
}

const Keys: React.FC<PanelProps> = ({ onEmpty, onRecord, onStream }) => {
  const { view, act, show, off } = useLive()
  const recording = useRecording()
  const streaming = useStreaming()
  const [controls, setControls] = useState<Record<string, CameraControlId>>({})
  const inputs = view.sources.filter((s) => s.kind === 'input')
  const others = view.sources.filter((s) => s.kind !== 'input')
  const positions = Math.max(POSITIONS, inputs.length)
  const audio = view.audio
  const mics = (audio?.channels ?? []).filter((c) => c.source === null && c.id !== APP_SOUND)
  const phones = audio?.headphones ?? null
  const t = view.transition
  const columns = `var(--name) repeat(${positions}, minmax(var(--input), 1.4fr)) 2px repeat(${others.length}, minmax(var(--other), 0.8fr)) 2px repeat(3, minmax(var(--take), 1fr)) var(--bar)`

  const mic = (i: number): React.ReactNode => {
    const c = mics[i]
    return (
      <SoundGroup
        key={`mic${i}`}
        title={tr('Mic {n}', { n: i + 1 })}
        name={c?.name ?? tr('Mic {n}', { n: i + 1 })}
        on={c ? c.mix !== 'off' : null}
        gainDb={c?.gainDb ?? 0}
        onSet={(on) => c && act({ kind: 'audio', channel: c.id, mix: on ? 'on' : 'off' })}
        onGain={(gainDb) => c && act({ kind: 'audio', channel: c.id, gainDb })}
      />
    )
  }
  const crowded = mics.length > 1 || view.keys.length + view.dsks.length > 4
  return (
    <div className={css.panel} data-switcher={view.kind} data-off={off || undefined}>
      <div className={cx(css.strip, crowded && css.crowded)}>
        {mic(0)}
        {mics.length > 1 && mic(1)}
        <SoundGroup
          title={tr('Phones')}
          name={tr('Headphones')}
          on={phones ? phones.on : null}
          gainDb={phones?.gainDb ?? 0}
          onSet={(on) => act({ kind: 'headphones', on })}
          onGain={(gainDb) => act({ kind: 'headphones', gainDb })}
        />
        <SelectBus inputs={inputs} others={others} />
        {view.keys.map((k, i) => (
          <OnOff
            key={`key${i}`}
            title={tr('Key {n}', { n: i + 1 })}
            names={[tr('Key {n} On', { n: i + 1 }), tr('Key {n} Off', { n: i + 1 })]}
            opens={`key${i + 1}` as PaletteId}
            on={k.onAir}
            onSet={(on) => (on && !k.fill ? show(`key${i + 1}`) : act({ kind: 'keyOnAir', key: i, on }))}
          />
        ))}
        {view.dsks.map((k, i) => (
          <OnOff
            key={`dsk${i}`}
            title={`DSK ${i + 1}`}
            names={[tr('DSK {n} On', { n: i + 1 }), tr('DSK {n} Off', { n: i + 1 })]}
            opens={`dsk${i + 1}` as PaletteId}
            on={k.onAir}
            onSet={(on) => (on && !k.fill ? show(`dsk${i + 1}`) : act({ kind: 'dskOnAir', dsk: i, on }))}
          />
        ))}
        <OnOff title={trx('key', 'Record')} opens="recording" free words={['Rec', 'Stop']} names={[tr('Record Rec'), tr('Record Stop')]} on={recording.on} busy={recording.busy} onSet={onRecord} />
        <OnOff title={trx('key', 'Stream')} opens="streaming" free words={['On air', 'Off']} names={[tr('Stream On air'), tr('Stream Off')]} on={streaming.on} busy={streaming.busy} onSet={onStream} />
      </div>
      <div className={css.deck} style={{ gridTemplateColumns: columns }}>
        <button type="button" className={cx(css.busName, css.rowName)} onMouseDown={(e) => e.preventDefault()} onClick={() => show('camera')}>
          CAM
        </button>
        {Array.from({ length: positions }, (_, i) => {
          const s = inputs[i]
          return (
            <CameraColumn key={s?.key ?? i} source={s} control={(s && controls[s.key]) ?? 'gain'} onControl={(c) => s && setControls((was) => ({ ...was, [s.key]: c }))} />
          )
        })}
        <div className={css.right} style={{ gridColumn: `${positions + 2} / -1` }}>
          <PictureInPicture />
          <div className={css.stack}>
            <Macros />
            <Durations />
          </div>
          <Effects />
          <VideoOut />
        </div>
        <button type="button" className={cx(css.busName, css.rowName)} onMouseDown={(e) => e.preventDefault()} onClick={() => show('audio')}>
          AUD
        </button>
        {Array.from({ length: positions }, (_, i) => {
          const s = inputs[i]
          return <AudioColumn key={s?.key ?? i} source={s} channel={s && audio?.channels.find((c) => c.source === s.key)} />
        })}
        <div className={css.rows} style={{ gridColumn: '1 / -1', gridTemplateColumns: 'subgrid' }}>
          <BusRow bus="program" inputs={inputs} others={others} positions={positions} onEmpty={onEmpty} />
          <Key data-action="cut" className={css.take} disabled={!view.preview || undefined} onClick={() => act({ kind: 'cut' })}>
            CUT
          </Key>
          <Key data-action="auto" lamp={t.active ? 'red' : null} className={css.take} disabled={!view.preview || undefined} onClick={() => act({ kind: 'auto' })}>
            AUTO
          </Key>
          <Key
            data-action="ftb"
            lamp={view.fade.black || view.fade.active ? 'red' : null}
            className={cx(css.take, (view.fade.black || view.fade.active) && css.blink)}
            title={tr('Fade to black')}
            aria-label={tr('Fade to black')}
            onClick={() => act({ kind: 'fadeToBlack' })}
          >
            FTB
          </Key>
          <FaderBar position={t.position} onMove={(position) => act({ kind: 'position', position })} />
          <BusRow bus="preview" inputs={inputs} others={others} positions={positions} onEmpty={onEmpty} />
        </div>
      </div>
    </div>
  )
}

