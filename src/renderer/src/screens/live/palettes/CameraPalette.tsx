/** One camera's controls: what the camera itself lets a computer set, and what is corrected in its picture. */
import { tr } from '@shared/i18n'
import React from 'react'
import { CAMERA_CONTROLS } from '@shared/switcher'
import { Button, Select } from '@/components/ui'
import { Line, Slider, percent } from '../controls'
import { inName, useLive } from '../live'
import css from '../live.module.css'

export const CameraPalette: React.FC = () => {
  const { view, act, camera, pickCamera } = useLive()
  const cameras = view.sources.filter((s) => s.kind === 'input' && (view.cameras[s.key]?.length ?? 0) > 0)
  const source = cameras.find((s) => s.key === camera) ?? cameras[0]
  if (!source) return <span className={css.muted}>{tr('No cameras')}</span>
  const controls = view.cameras[source.key]
  return (
    <>
      <Line label={tr('Camera')}>
        <Select aria-label={tr('Camera')} value={source.key} options={cameras.map((s) => ({ value: s.key, label: s.long }))} onChange={(e) => pickCamera(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
      </Line>
      {CAMERA_CONTROLS.map(({ id, label }) => {
        const c = controls.find((x) => x.id === id)
        if (!c) return null
        const auto = c.auto
        return (
          <Slider
            key={id}
            label={label}
            name={`${source.long} ${inName(label)}`}
            value={c.value}
            step={0.005}
            // What the camera calls it, until a hand is on it.
            show={(v) => (v === c.value ? c.text : percent(v))}
            onChange={(value) => act({ kind: 'camera', source: source.key, control: id, value })}
            after={
              auto === null ? null : (
                <Button
                  size="xs"
                  aria-label={tr('{source} {control} auto', { source: source.long, control: inName(label) })}
                  aria-pressed={auto}
                  className={auto ? css.chosen : undefined}
                  onClick={() => act({ kind: 'camera', source: source.key, control: id, auto: !auto })}
                >
                  {tr('Auto')}
                </Button>
              )
            }
          />
        )
      })}
      <div className={css.buttons}>
        <Button size="sm" onClick={() => act({ kind: 'cameraReset', source: source.key })}>
          {tr('Reset')}
        </Button>
      </div>
    </>
  )
}
