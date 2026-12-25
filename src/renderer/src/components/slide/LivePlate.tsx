/**
 * A Live screen where screens are pictured: named, not drawn. Drawing it
 * would open its cameras for a thumbnail.
 */
import { tr } from '@shared/i18n'
import React from 'react'

export const LivePlate: React.FC<{ width: number; height: number }> = ({ width, height }) => (
  <div
    data-live-plate=""
    style={{
      width,
      height,
      display: 'grid',
      placeItems: 'center',
      background: '#000',
      color: 'rgba(255,255,255,.45)',
      font: `500 ${Math.max(11, Math.round(width * 0.03))}px/1.4 system-ui, sans-serif`
    }}
  >
    {tr('Live')}
  </div>
)
