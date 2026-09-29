/**
 * HTML layer inspector. The source and CSS boxes write straight into the
 * layer, so the canvas re-renders as you type; Preview shows the layer on its
 * own so you can check it without hunting for it on the slide.
 */
import React, { useState } from 'react'
import type { Layer } from '@shared/types'
import { Badge, cx, Textarea } from '@/components/ui'
import s from './editor.module.css'
import { keyLabel } from '@/lib/chord'

export interface InspectorHtmlProps {
  layer: Layer | null
  onHtml: (html: string) => void
  onCss: (css: string) => void
  onDuplicate: () => void
  onDelete: () => void
  onAddHtml: () => void
}

export const InspectorHtml: React.FC<InspectorHtmlProps> = ({
  layer,
  onHtml,
  onCss,
  onDuplicate,
  onDelete,
  onAddHtml
}) => {
  const [mode, setMode] = useState<'preview' | 'source'>('source')

  if (!layer || layer.kind !== 'html') {
    return (
      <div className={s.emptyPanel}>
        <span className="mono" style={{ fontSize: 14 }}>
          &lt;/&gt;
        </span>
        <span>
          Select an HTML layer to edit its markup, or add one — handy for lower thirds, counters and anything the
          text tools cannot express.
        </span>
        <button type="button" className={s.textBtn} onClick={onAddHtml} title="Insert an HTML layer">
          Add HTML layer
        </button>
      </div>
    )
  }

  return (
    <>
      <div className={s.rowBetween}>
        <span style={{ fontWeight: 600, fontSize: 13 }} className="truncate">
          {layer.name}
        </span>
        <Badge mono>HTML</Badge>
      </div>

      <div className={s.group}>
        <button
          type="button"
          className={cx(s.groupBtn, mode === 'preview' && s.groupBtnOn)}
          title="Visual editing on the canvas"
          aria-pressed={mode === 'preview'}
          onClick={() => setMode('preview')}
        >
          Preview / edit
        </button>
        <button
          type="button"
          className={cx(s.groupBtn, mode === 'source' && s.groupBtnOn)}
          title="Edit exact markup"
          aria-pressed={mode === 'source'}
          onClick={() => setMode('source')}
        >
          Source
        </button>
      </div>

      {mode === 'preview' ? (
        <div className={s.section}>
          <div className={s.secLabel}>Preview</div>
          <div className={s.htmlPreview}>
            <div
              className={s.htmlPreviewInner}
              // Operator-authored markup for their own output — the documented
              // purpose of the HTML layer, rendered exactly as on the canvas.
              dangerouslySetInnerHTML={{ __html: `<style>${layer.css}</style>${layer.html}` }}
            />
          </div>
          <p className={s.note}>
            Drag and resize the layer on the canvas to place it. Switch to Source when you need exact markup control.
          </p>
        </div>
      ) : (
        <>
          <div className={s.section} style={{ gap: 6 }}>
            <div className={s.secLabel}>Source HTML</div>
            <p className={s.note}>
              Use Preview / edit above for visual placement. Use Source when you need exact markup control.
            </p>
            <Textarea
              className={s.code}
              value={layer.html}
              title="HTML source"
              onChange={(e) => onHtml(e.target.value)}
            />
          </div>
          <div className={s.section} style={{ gap: 6 }}>
            <div className={s.secLabel}>CSS</div>
            <Textarea
              className={cx(s.code, s.codeShort)}
              value={layer.css}
              placeholder="/* Optional CSS injected into the layer */"
              title="Layer CSS"
              onChange={(e) => onCss(e.target.value)}
            />
          </div>
        </>
      )}

      <div className={s.actions}>
        <button type="button" className={s.actionBtn} title={`Duplicate layer (${keyLabel('Mod+D')})`} onClick={onDuplicate}>
          Duplicate
        </button>
        <button type="button" className={cx(s.actionBtn, s.actionDanger)} title="Delete layer (Del)" onClick={onDelete}>
          Delete
        </button>
      </div>
    </>
  )
}
