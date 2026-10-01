/**
 * Which layers each screen paints: ProPresenter's Looks, as a matrix.
 *
 * Screens across the top, the program's layers down the side, top of the
 * stack first as they are drawn. A livestream that wants the lower third
 * without the background video, or a stage screen without the props, is a
 * box unticked here.
 */
import React from 'react'
import type { Output, OutputLayers } from '@shared/types'
import { coerceOutputLayers } from '@shared/props'
import { isStageOutput } from '@shared/stage'
import { useStore } from '@/store'
import { Card, useToast } from '@/components/ui'
import { NoteRow } from '../SettingsScreen'

const ROWS: Array<[keyof OutputLayers, string]> = [
  ['messages', 'Messages'],
  ['props', 'Props'],
  ['slides', 'Slides'],
  ['media', 'Media']
]

const cell: React.CSSProperties = { padding: '7px 10px', textAlign: 'center', borderTop: '1px solid var(--border)' }

export const LayersCard: React.FC = () => {
  const outputs = useStore((st) => st.program.outputs)
  const { push } = useToast()

  const set = (o: Output, layer: keyof OutputLayers, on: boolean): void => {
    void window.autosermon['program:updateOutput'](o.id, { layers: { ...coerceOutputLayers(o.layers), [layer]: on } }).catch(
      (err: unknown) => push('error', `Could not change ${o.name}. ${err instanceof Error ? err.message : ''}`.trim())
    )
  }

  return (
    <Card title="Layers" desc="Slides includes scripture and AI notes">
      {outputs.length === 0 ? (
        <NoteRow>Setting up the first output…</NoteRow>
      ) : (
        <div style={{ overflowX: 'auto', padding: '4px 14px 12px' }}>
          <table data-layers-matrix="" style={{ borderCollapse: 'collapse', fontSize: 13, minWidth: '100%' }}>
            <thead>
              <tr>
                <th />
                {outputs.map((o) => (
                  <th
                    key={o.id}
                    scope="col"
                    style={{ ...cell, borderTop: 0, fontWeight: 500, color: 'var(--fg-muted)', whiteSpace: 'nowrap' }}
                  >
                    {o.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([layer, label]) => (
                <tr key={layer}>
                  <th scope="row" style={{ ...cell, textAlign: 'left', fontWeight: 500, whiteSpace: 'nowrap' }}>
                    {label}
                  </th>
                  {outputs.map((o) =>
                    // A stage screen paints its stage layout, not the program's layers.
                    isStageOutput(o) ? (
                      <td key={o.id} style={{ ...cell, color: 'var(--fg-faint)' }} title="Stage screen">
                        –
                      </td>
                    ) : (
                      <td key={o.id} style={cell}>
                        <input
                          type="checkbox"
                          checked={coerceOutputLayers(o.layers)[layer]}
                          aria-label={`${label} on ${o.name}`}
                          data-layer={layer}
                          data-output={o.id}
                          onChange={(e) => set(o, layer, e.target.checked)}
                        />
                      </td>
                    )
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
