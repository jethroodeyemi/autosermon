/** One camera's controls: what the camera itself lets a computer set, and what is corrected in its picture. */
import React from 'react'
import { CAMERA_CONTROLS } from '@shared/switcher'
import { Button, Select } from '@/components/ui'
import { Line, Slider, percent } from '../controls'
import { useLive } from '../live'
import css from '../live.module.css'

export const CameraPalette: React.FC = () => {
  const { view, act, camera, pickCamera } = useLive()
  const cameras = view.sources.filter((s) => s.kind === 'input' && (view.cameras[s.key]?.length ?? 0) > 0)
  const source = cameras.find((s) => s.key === camera) ?? cameras[0]
  if (!source) return <span className={css.muted}>No cameras</span>
  const controls = view.cameras[source.key]
  return (
    <>
      <Line label="Camera">
        <Select aria-label="Camera" value={source.key} options={cameras.map((s) => ({ value: s.key, label: s.long }))} onChange={(e) => pickCamera(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
      </Line>
      {CAMERA_CONTROLS.map(({ id, label }) => {
        const c = controls.find((x) => x.id === id)
        if (!c) return null
        const auto = c.auto
        return (
          <Slider
            key={id}
            label={label}
            name={`${source.long} ${label.toLowerCase()}`}
            value={c.value}
            step={0.005}
            // What the camera calls it, until a hand is on it.
            show={(v) => (v === c.value ? c.text : percent(v))}
            onChange={(value) => act({ kind: 'camera', source: source.key, control: id, value })}
            after={
              auto === null ? null : (
                <Button
                  size="xs"
                  aria-label={`${source.long} ${label.toLowerCase()} auto`}
                  aria-pressed={auto}
                  className={auto ? css.chosen : undefined}
                  onClick={() => act({ kind: 'camera', source: source.key, control: id, auto: !auto })}
                >
                  Auto
                </Button>
              )
            }
          />
        )
      })}
      <div className={css.buttons}>
        <Button size="sm" onClick={() => act({ kind: 'cameraReset', source: source.key })}>
          Reset
        </Button>
      </div>
    </>
  )
}
