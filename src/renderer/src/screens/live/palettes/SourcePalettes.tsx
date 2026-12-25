/** The switcher's own pictures and where they go: the super source, the media players, the colors, the outputs, and its macros. */
import React, { useMemo, useState } from 'react'
import { isBrowsable } from '@shared/media'
import { SUPER_LAYOUTS } from '@shared/switcher'
import { useStore } from '@/store'
import { Button, ColorField, PromptDialog, Segmented, cx } from '@/components/ui'
import { SearchSelect, type SearchOption } from '@/components/ui/SearchSelect'
import { IconChoice, Line, SourceSelect, Switch } from '../controls'
import { LayoutIcon } from '../icons'
import { useLive } from '../live'
import { BorderRows, BoxRows, Sub } from './parts'
import css from '../live.module.css'

export const SuperPalette: React.FC = () => {
  const { view, act } = useLive()
  const [chosen, setChosen] = useState('0')
  const s = view.super
  if (!s) return null
  const i = Math.min(Number(chosen), s.boxes.length - 1)
  const box = s.boxes[i]
  const name = `Box ${i + 1}`
  // It cannot show itself.
  const sources = view.sources.filter((x) => x.kind !== 'super')
  return (
    <>
      <IconChoice name="Layout" columns={5} value={null} options={SUPER_LAYOUTS.map((l) => ({ id: l.id, label: l.label, icon: <LayoutIcon layout={l.id} /> }))} onChange={(layout) => act({ kind: 'super', set: { layout } })} />
      <Segmented fill size="sm" value={String(i)} options={s.boxes.map((_, n) => ({ value: String(n), label: `Box ${n + 1}` }))} onChange={setChosen} />
      <Switch label="Show" name={`${name} show`} on={box.on} onChange={(on) => act({ kind: 'superBox', box: i, set: { on } })} />
      <Line label="Source">
        <SourceSelect name={`${name} source`} value={box.source} sources={sources} none={view.kind === 'app' ? 'None' : undefined} onChange={(source) => act({ kind: 'superBox', box: i, set: { source } })} />
      </Line>
      <BoxRows name={name} box={box} onChange={(set) => act({ kind: 'superBox', box: i, set })} />
      <Sub>All boxes</Sub>
      <Line label="Background">
        <SourceSelect name="Super source background" value={s.background} sources={sources} none={view.kind === 'app' ? 'None' : undefined} onChange={(background) => act({ kind: 'super', set: { background } })} />
      </Line>
      <BorderRows name="Super source" border={s.border} onChange={(border) => act({ kind: 'super', set: { border } })} />
    </>
  )
}

export const PlayersPalette: React.FC = () => {
  const { view, act, run } = useLive()
  const media = useStore((s) => s.media)
  const atem = view.pool !== null
  const options = useMemo((): SearchOption[] => {
    // An ATEM's players show what is in its media pool: a picture of the library is put there when it is chosen.
    const files = media.filter((m) => (m.kind === 'image' || (m.kind === 'video' && !atem)) && isBrowsable(m))
    return [
      ...(view.pool ?? []).map((p) => ({ value: p.id, label: p.name, group: 'Media pool' })),
      ...files.map((m) => ({ value: m.id, label: m.name, group: atem ? 'Media' : m.kind === 'video' ? 'Videos' : 'Pictures' }))
    ].sort((a, b) => (a.group === b.group ? 0 : a.group === 'Media pool' ? -1 : b.group === 'Media pool' ? 1 : a.group < b.group ? -1 : 1))
  }, [media, view.pool, atem])
  return (
    <>
      {view.players.map((p, i) => {
        const name = `Media player ${i + 1}`
        // The one it holds is offered even when the library no longer lists it.
        const all = p.media && !options.some((o) => o.value === p.media?.id) ? [{ value: p.media.id, label: p.media.name }, ...options] : options
        return (
          <React.Fragment key={p.source}>
            <Sub>{name}</Sub>
            <Line label="Media">
              <span style={{ flex: 1, minWidth: 0 }}>
                <SearchSelect
                  size="sm"
                  aria-label={`${name} media`}
                  value={p.media?.id ?? ''}
                  options={all}
                  none={atem ? undefined : { value: '', label: 'None' }}
                  onChange={(id) => void run(() => window.autosermon['stream:command']({ kind: 'player', player: i, media: id || null }))}
                />
              </span>
            </Line>
            {p.clip && (
              <>
                <div className={css.buttons}>
                  <Button size="sm" onClick={() => act({ kind: 'player', player: i, playing: !p.playing })}>
                    {p.playing ? 'Pause' : 'Play'}
                  </Button>
                  <Button size="sm" onClick={() => act({ kind: 'player', player: i, begin: true })}>
                    Restart
                  </Button>
                </div>
                <Switch label="Loop" name={`${name} loop`} on={p.loop} onChange={(loop) => act({ kind: 'player', player: i, loop })} />
              </>
            )}
          </React.Fragment>
        )
      })}
    </>
  )
}

export const ColorsPalette: React.FC = () => {
  const { view, act } = useLive()
  return (
    <>
      {view.colors.map((c, i) => (
        <Line key={c.source} label={`Color ${i + 1}`}>
          <ColorField value={c.color} title={`Color ${i + 1}`} width={84} onChange={(value) => act({ kind: 'color', color: i, value })} />
        </Line>
      ))}
    </>
  )
}

/** An ATEM's outputs, or this computer's: its Live screens (Settings → Outputs). */
export const OutputsPalette: React.FC = () => {
  const { view, act } = useLive()
  return (
    <>
      {view.outs.length === 0 && <span className={css.muted}>No Live screens</span>}
      {view.outs.map((o) => (
        <Line key={o.id} label={o.name}>
          <SourceSelect name={o.name} value={o.source} sources={view.outSources} onChange={(source) => source && act({ kind: 'out', out: o.id, source })} />
        </Line>
      ))}
    </>
  )
}

/** The slots an ATEM has for macros; a new one is recorded into the first with nothing in it. */
const MACRO_SLOTS = 100

export const MacrosPalette: React.FC = () => {
  const { view, act } = useLive()
  const [naming, setNaming] = useState(false)
  const atem = view.kind === 'atem'
  const free = atem ? Array.from({ length: MACRO_SLOTS }, (_, i) => String(i)).find((id) => !view.macros.some((m) => m.id === id)) : undefined
  return (
    <>
      {view.macros.length === 0 && view.macroRecording === null && <span className={css.muted}>No macros</span>}
      <div className={css.buttons}>
        {view.macros.map((m) => (
          <Button key={m.id} size="sm" title={m.name} className={cx(view.macroRunning === m.id && css.lit)} onClick={() => act({ kind: 'macro', id: m.id })}>
            {m.name}
          </Button>
        ))}
      </div>
      {atem && (
        <div className={css.buttons}>
          {view.macroRecording === null ? (
            <Button size="sm" disabled={free === undefined || view.macroRunning !== null} onClick={() => setNaming(true)}>
              Record macro…
            </Button>
          ) : (
            <Button size="sm" className={css.lit} onClick={() => act({ kind: 'macroRecordStop' })}>
              Stop recording
            </Button>
          )}
          {view.macroRunning !== null && (
            <Button size="sm" onClick={() => act({ kind: 'macroStop' })}>
              Stop
            </Button>
          )}
        </div>
      )}
      <PromptDialog
        open={naming}
        title="Record macro"
        label="Name"
        confirmLabel="Record"
        defaultValue={free === undefined ? '' : `Macro ${Number(free) + 1}`}
        onSubmit={(name) => free !== undefined && act({ kind: 'macroRecord', id: free, name })}
        onClose={() => setNaming(false)}
      />
    </>
  )
}
