/**
 * HTML layer inspector. The source and CSS boxes write straight into the
 * layer, so the canvas re-renders as you type; Preview shows the layer on its
 * own so you can check it without hunting for it on the slide.
 */
import { tr } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useLayoutEffect, useRef, useState } from 'react'
import type { HtmlLayer, Layer } from '@shared/types'
import { Badge, cx, Textarea } from '@/components/ui'
import { HtmlLayerView } from '@/components/slide/SlideView'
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

/** The layer on its own, drawn exactly as on the canvas (the same scoped, scaled view) at the panel's width. */
const LayerPreview: React.FC<{ layer: HtmlLayer }> = ({ layer }) => {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    setWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const w = Math.max(1, layer.rect.w)
  const h = Math.max(1, layer.rect.h)
  return (
    <div ref={box} className={s.htmlPreview} style={{ aspectRatio: `${w} / ${h}` }} data-html-preview="">
      {width > 0 && <HtmlLayerView html={layer.html} css={layer.css} width={w} height={h} scale={width / w} zoom={layer.zoom} />}
    </div>
  )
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
          {'</>'}
        </span>
        <span>{tr('No HTML layer selected')}</span>
        <button type="button" className={s.textBtn} onClick={onAddHtml}>
          {tr('Add HTML layer')}
        </button>
      </div>
    )
  }

  return (
    <>
      <div className={s.rowBetween}>
        <span style={{ fontWeight: 600, fontSize: 13 }} className="truncate">
          {shownName(layer.name)}
        </span>
        <Badge mono>HTML</Badge>
      </div>

      <div className={s.group}>
        <button
          type="button"
          className={cx(s.groupBtn, mode === 'preview' && s.groupBtnOn)}
          aria-pressed={mode === 'preview'}
          onClick={() => setMode('preview')}
        >
          {tr('Preview')}
        </button>
        <button
          type="button"
          className={cx(s.groupBtn, mode === 'source' && s.groupBtnOn)}
          aria-pressed={mode === 'source'}
          onClick={() => setMode('source')}
        >
          {tr('Source')}
        </button>
      </div>

      {mode === 'preview' ? (
        <div className={s.section}>
          <div className={s.secLabel}>{tr('Preview')}</div>
          <LayerPreview layer={layer} />
        </div>
      ) : (
        <>
          <div className={s.section} style={{ gap: 6 }}>
            <div className={s.secLabel}>{tr('Source HTML')}</div>
            <Textarea
              className={s.code}
              value={layer.html}
              title={tr('HTML source')}
              onChange={(e) => onHtml(e.target.value)}
            />
          </div>
          <div className={s.section} style={{ gap: 6 }}>
            <div className={s.secLabel}>CSS</div>
            <Textarea
              className={cx(s.code, s.codeShort)}
              value={layer.css}
              placeholder={tr('/* Optional CSS */')}
              title={tr('Layer CSS')}
              onChange={(e) => onCss(e.target.value)}
            />
          </div>
        </>
      )}

      <div className={s.actions}>
        <button type="button" className={s.actionBtn} title={tr('Duplicate layer ({key})', { key: keyLabel('Mod+D') })} onClick={onDuplicate}>
          {tr('Duplicate')}
        </button>
        <button type="button" className={cx(s.actionBtn, s.actionDanger)} title={tr('Delete layer (Del)')} onClick={onDelete}>
          {tr('Delete')}
        </button>
      </div>
    </>
  )
}
