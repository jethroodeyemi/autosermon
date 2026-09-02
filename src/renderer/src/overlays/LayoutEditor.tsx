/**
 * Display layout editor.
 *
 * A full-screen overlay that edits the real DisplayLayout records in the store
 * — the "scripture" and "notes" targets — so whatever the operator arranges on
 * this stage is exactly what ProgramView paints on the projector. Edits happen
 * on a working copy; Save writes through store.saveLayout, Cancel throws the
 * copy away.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DisplayLayout, LayoutRegion, LayoutRegionKind, Rect, TextStyle } from '@shared/types'
import { CANVAS, defaultLayouts } from '@shared/defaults'
import { useStore } from '@/store'
import { PanelGroup, useLocalPanelSizes } from '@/components/layout/Panels'
import {
  Badge,
  Button,
  ConfirmDialog,
  Segmented,
  Spinner,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { RegionBox, type SnapState } from './layout/RegionBox'
import { LayoutInspector } from './layout/LayoutInspector'
import s from './layout/layout.module.css'

type Target = 'scripture' | 'notes'
type Drafts = Record<Target, DisplayLayout>

const TARGETS: Array<{ value: Target; label: string; title: string }> = [
  { value: 'scripture', label: 'Scripture', title: 'Edit the Scripture layout' },
  { value: 'notes', label: 'AI notes', title: 'Edit the AI notes layout' }
]

const REGION_LABEL: Record<LayoutRegionKind, string> = {
  scripture: 'Scripture text',
  reference: 'Reference',
  note: 'AI note',
  timer: 'Timer',
  message: 'Message'
}

/** The documented preset positions, in percent of the canvas. */
const PRESET_RECTS: Record<'lower' | 'full', Partial<Record<LayoutRegionKind, Rect>>> = {
  lower: {
    scripture: { x: 6, y: 60, w: 88, h: 24 },
    reference: { x: 6, y: 86, w: 88, h: 11 },
    note: { x: 6, y: 72, w: 88, h: 18 },
    timer: { x: 6, y: 60, w: 88, h: 24 },
    message: { x: 6, y: 60, w: 88, h: 24 }
  },
  full: {
    scripture: { x: 6, y: 30, w: 88, h: 40 },
    reference: { x: 6, y: 72, w: 88, h: 11 },
    note: { x: 6, y: 40, w: 88, h: 20 },
    timer: { x: 6, y: 30, w: 88, h: 40 },
    message: { x: 6, y: 30, w: 88, h: 40 }
  }
}

/** Sample content, so the operator arranges boxes around real-looking text. */
const SAMPLE_VERSE =
  'For God so loved the world that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.'
const SAMPLE_REF = 'John 3:16'
const SAMPLE_NOTE = 'Prayer changes the atmosphere.'

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

const layoutFor = (layouts: DisplayLayout[], target: Target): DisplayLayout => {
  const found = layouts.find((l) => l.target === target)
  if (found) return clone(found)
  const defs = defaultLayouts()
  return clone(defs.find((l) => l.target === target) ?? defs[0])
}

export const LayoutEditor: React.FC = () => {
  const open = useStore((st) => st.layoutOpen)
  if (!open) return null
  return <Editor />
}

const Editor: React.FC = () => {
  const layouts = useStore((st) => st.layouts)
  const themes = useStore((st) => st.themes)
  const media = useStore((st) => st.media)
  const panels = useStore((st) => st.settings?.panels)
  const translation = useStore((st) => st.translation)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const saveLayout = useStore((st) => st.saveLayout)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const refreshLibrary = useStore((st) => st.refreshLibrary)

  const toast = useToast()
  const { menu, openAt } = useMenu()

  const [drafts, setDrafts] = useState<Drafts>(() => ({
    scripture: layoutFor(layouts, 'scripture'),
    notes: layoutFor(layouts, 'notes')
  }))
  const baseline = useRef<Drafts | null>(null)
  if (baseline.current === null) baseline.current = clone(drafts)

  const [target, setTarget] = useState<Target>('scripture')
  const [kinds, setKinds] = useState<Record<Target, LayoutRegionKind>>({
    scripture: 'scripture',
    notes: 'note'
  })
  const [snap, setSnap] = useState<SnapState>({ v: false, h: false })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const [assetUrl, setAssetUrl] = useState<string | null>(null)
  const [fadeKey, setFadeKey] = useState(0)

  const layout = drafts[target]
  const regionKind = kinds[target]
  const region = layout.regions.find((r) => r.kind === regionKind) ?? layout.regions[0] ?? null

  /* ------------------------------------------------------- geometry */

  const stageRef = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 })

  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return undefined
    const read = (): void => setStageSize({ w: el.clientWidth, h: el.clientHeight })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const scale = stageSize.w > 0 ? stageSize.w / CANVAS.width : 0.5

  /* -------------------------------------------------------- editing */

  const setLayout = useCallback(
    (mutate: (l: DisplayLayout) => DisplayLayout): void => {
      setDrafts((d) =>
        target === 'scripture'
          ? { ...d, scripture: mutate(d.scripture) }
          : { ...d, notes: mutate(d.notes) }
      )
    },
    [target]
  )

  const setStyle = useCallback(
    (patch: Partial<TextStyle>): void => {
      setLayout((l) => ({
        ...l,
        regions: l.regions.map((r) => (r.kind === regionKind ? { ...r, style: { ...r.style, ...patch } } : r))
      }))
    },
    [setLayout, regionKind]
  )

  const setRect = useCallback(
    (kind: LayoutRegionKind, rect: Rect): void => {
      setLayout((l) => ({
        ...l,
        preset: 'custom',
        regions: l.regions.map((r) => (r.kind === kind ? { ...r, rect } : r))
      }))
    },
    [setLayout]
  )

  const applyPreset = useCallback(
    (preset: 'lower' | 'full'): void => {
      setLayout((l) => ({
        ...l,
        preset,
        regions: l.regions.map((r) => ({ ...r, rect: PRESET_RECTS[preset][r.kind] ?? r.rect }))
      }))
    },
    [setLayout]
  )

  const setRegionKind = (kind: LayoutRegionKind): void =>
    setKinds((prev) => (target === 'scripture' ? { ...prev, scripture: kind } : { ...prev, notes: kind }))

  const nudge = (dx: number, dy: number): void => {
    if (!region) return
    const r = region.rect
    setRect(region.kind, {
      ...r,
      x: clamp(r.x + dx, 0, 100 - r.w),
      y: clamp(r.y + dy, 0, 100 - r.h)
    })
  }

  const resetTarget = (): void => {
    const def = defaultLayouts().find((l) => l.target === target)
    if (!def) return
    setLayout((l) => ({ ...clone(def), id: l.id, name: l.name }))
    setFadeKey((k) => k + 1)
    toast.push('info', `${target === 'scripture' ? 'Scripture' : 'AI notes'} layout reset to the default`)
  }

  /* ---------------------------------------------------- dirty state */

  const isDirty = (t: Target): boolean =>
    JSON.stringify(drafts[t]) !== JSON.stringify(baseline.current?.[t])
  const anyDirty = isDirty('scripture') || isDirty('notes')

  const close = useCallback((): void => setOverlay({ layoutOpen: false }), [setOverlay])

  const requestClose = (): void => {
    if (anyDirty) setConfirmOpen(true)
    else close()
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      const dirty = (['scripture', 'notes'] as Target[]).filter(isDirty)
      if (dirty.length === 0) {
        toast.push('info', 'No layout changes to save')
        close()
        return
      }
      for (const t of dirty) await saveLayout(drafts[t])
      baseline.current = clone(drafts)
      toast.push('success', dirty.length > 1 ? 'Both display layouts saved' : 'Display layout saved')
      close()
    } catch (err) {
      setError(
        `The layout could not be saved. ${err instanceof Error ? err.message : 'Please try again.'}`.trim()
      )
    } finally {
      setSaving(false)
    }
  }

  /* ------------------------------------------------------- keyboard */

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyRef.current = (e: KeyboardEvent): void => {
    const el = e.target as HTMLElement | null
    const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
    // A menu, dialog or popover owns the keyboard while it is open.
    const blocked =
      popoverOpen || confirmOpen || document.querySelector('[role="menu"],[role="dialog"]') !== null

    if (e.key === 'Escape') {
      if (blocked) return
      e.preventDefault()
      e.stopPropagation()
      requestClose()
      return
    }
    if (typing || blocked) return
    const step = e.shiftKey ? 5 : 1
    const delta =
      e.key === 'ArrowLeft'
        ? [-step, 0]
        : e.key === 'ArrowRight'
          ? [step, 0]
          : e.key === 'ArrowUp'
            ? [0, -step]
            : e.key === 'ArrowDown'
              ? [0, step]
              : null
    if (!delta) return
    e.preventDefault()
    e.stopPropagation()
    nudge(delta[0], delta[1])
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => keyRef.current(e)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  /* ---------------------------------------------------------- media */

  useEffect(() => {
    let alive = true
    const bg = layout.background
    if ((bg.type === 'image' || bg.type === 'video') && bg.assetId) {
      window.autosermon['media:url'](bg.assetId)
        .then((url) => {
          if (alive) setAssetUrl(url)
        })
        .catch(() => {
          if (alive) setAssetUrl(null)
        })
    } else {
      setAssetUrl(null)
    }
    return () => {
      alive = false
    }
  }, [layout.background.assetId, layout.background.type]) // eslint-disable-line react-hooks/exhaustive-deps

  const importMedia = async (): Promise<void> => {
    setImporting(true)
    try {
      const added = await window.autosermon['media:import']()
      await refreshLibrary()
      const want = layout.background.type === 'video' ? 'video' : 'image'
      const first = added.find((a) => a.kind === want)
      if (first) setLayout((l) => ({ ...l, background: { ...l.background, assetId: first.id } }))
      else if (added.length === 0) toast.push('info', 'Nothing was imported')
      else toast.push('warn', `The imported file is not ${want === 'video' ? 'a video' : 'an image'}`)
    } catch (err) {
      toast.push('error', `Could not import media. ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setImporting(false)
    }
  }

  /* --------------------------------------------------------- render */

  const onPopoverChange = useCallback((v: boolean) => setPopoverOpen(v), [])

  const regionMenu = (r: LayoutRegion): MenuItemSpec[] => [
    { label: REGION_LABEL[r.kind], header: true },
    {
      label: 'Center horizontally',
      onSelect: () => setRect(r.kind, { ...r.rect, x: (100 - r.rect.w) / 2 })
    },
    {
      label: 'Center vertically',
      onSelect: () => setRect(r.kind, { ...r.rect, y: (100 - r.rect.h) / 2 })
    },
    { label: 'Fill the width', onSelect: () => setRect(r.kind, { ...r.rect, x: 6, w: 88 }) },
    {
      label: 'Reset to the preset position',
      onSelect: () => {
        const preset = layout.preset === 'lower' ? 'lower' : 'full'
        setRect(r.kind, PRESET_RECTS[preset][r.kind] ?? r.rect)
      }
    },
    { sep: true },
    {
      label: r.visible ? 'Hide this region' : 'Show this region',
      onSelect: () =>
        setLayout((l) => ({
          ...l,
          regions: l.regions.map((x) => (x.kind === r.kind ? { ...x, visible: !x.visible } : x))
        }))
    }
  ]

  const stageMenu: MenuItemSpec[] = [
    { label: 'Lower third preset', onSelect: () => applyPreset('lower') },
    { label: 'Full screen / center preset', onSelect: () => applyPreset('full') },
    { sep: true },
    { label: 'Reset to the default layout', onSelect: resetTarget },
    { label: 'Audience display settings…', onSelect: () => setSettingsPage('display') }
  ]

  const bg = layout.background
  const needsMedia = (bg.type === 'image' || bg.type === 'video') && !assetUrl
  const dim = bg.dim ?? 0

  const fill: React.CSSProperties =
    bg.type === 'image' && assetUrl
      ? {
          backgroundImage: `url("${assetUrl}")`,
          backgroundSize: bg.fit === 'contain' ? 'contain' : bg.fit === 'fill' ? '100% 100%' : 'cover',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
          backgroundColor: '#000'
        }
      : { background: bg.type === 'video' ? '#000' : bg.value || '#000' }

  const baseFor = (r: LayoutRegion): number => {
    if (r.style.fontSize !== null) return Math.max(6, r.style.fontSize * scale)
    const ratio = r.kind === 'scripture' ? 0.075 : r.kind === 'reference' ? 0.045 : r.kind === 'note' ? 0.05 : 0.06
    return Math.max(8, (stageSize.h || 480) * ratio)
  }

  const sampleFor = (r: LayoutRegion): React.ReactNode => {
    switch (r.kind) {
      case 'scripture':
        return (
          <span>
            {layout.showVerseNumber && layout.verseNumberStyle !== 'hidden' ? (
              layout.verseNumberStyle === 'superscript' ? (
                <sup style={{ fontSize: '.5em', color: '#a1a1a1', marginRight: '.3em' }}>16</sup>
              ) : (
                <span style={{ color: '#a1a1a1', marginRight: '.35em' }}>16</span>
              )
            ) : null}
            {SAMPLE_VERSE}
          </span>
        )
      case 'reference':
        return (
          <span>
            {SAMPLE_REF}
            {layout.showTranslationName ? ` (${translation})` : ''}
          </span>
        )
      case 'note':
        return (
          <span>
            {layout.showNoteType && (
              <span style={{ opacity: 0.6, marginRight: '.5em', textTransform: 'uppercase', fontSize: '.6em' }}>
                point
              </span>
            )}
            {SAMPLE_NOTE}
          </span>
        )
      case 'timer':
        return <span className="mono">05:00</span>
      default:
        return <span>Sample message</span>
    }
  }

  const { initialSizes, onSizes } = useLocalPanelSizes('layout', panels, savePanelSizes, ['inspector'])

  return (
    <div className={s.overlay} data-screen-label="Display layout editor">
      <header className={s.header}>
        <Button variant="subtle" title="Back (Esc)" onClick={requestClose}>
          ← Back
        </Button>
        <span className={s.title}>Display layout</span>
        {anyDirty && <Badge title="This layout has unsaved changes">Unsaved</Badge>}
        <span className="spacer" />
        <Segmented value={target} options={TARGETS} onChange={setTarget} />
        <span className="spacer" />
        <Button variant="subtle" title="Reset to the default layout" onClick={resetTarget}>
          Reset
        </Button>
        <Button variant="subtle" title="Discard changes" onClick={requestClose}>
          Cancel
        </Button>
        <Button variant="primary" title="Save layout" disabled={saving} onClick={() => void save()}>
          {saving ? <Spinner /> : null}
          {saving ? 'Saving…' : 'Save layout'}
        </Button>
      </header>

      {error && (
        <div className={s.errorBar} role="alert">
          <span style={{ flex: 1 }}>{error}</span>
          <Button size="md" variant="subtle" onClick={() => void save()}>
            Try again
          </Button>
          <Button size="md" variant="subtle" icon title="Dismiss" onClick={() => setError(null)}>
            ×
          </Button>
        </div>
      )}

      <PanelGroup
        id="layout"
        panels={[
          { id: 'stage', flex: true },
          { id: 'inspector', defaultSize: 320, minSize: 260, maxSize: 560 }
        ]}
        initialSizes={initialSizes}
        onSizes={onSizes}
      >
        <section className={s.stageWrap}>
          <div
            ref={stageRef}
            className={s.stage}
            style={fill}
            onContextMenu={(e) => openAt(e, stageMenu)}
          >
            {bg.type === 'video' && assetUrl && (
              <video
                className={s.stageVideo}
                src={assetUrl}
                autoPlay
                loop={bg.loop !== false}
                muted={bg.muted !== false}
                playsInline
                style={{ objectFit: bg.fit === 'contain' ? 'contain' : bg.fit === 'fill' ? 'fill' : 'cover' }}
              />
            )}
            {dim > 0 && <div className={s.stageDim} style={{ opacity: dim }} />}
            {needsMedia && (
              <span className={s.stageEmpty}>
                No {bg.type} chosen — pick one under Background
              </span>
            )}

            {layout.regions.map((r) => (
              <RegionBox
                key={r.kind}
                region={r}
                label={REGION_LABEL[r.kind]}
                selected={r.kind === regionKind}
                base={baseFor(r)}
                scale={scale}
                stage={stageRef.current}
                onSelect={() => setRegionKind(r.kind)}
                onChange={(rect) => setRect(r.kind, rect)}
                onSnap={setSnap}
                onContextMenu={(e) => openAt(e, regionMenu(r))}
              >
                <span
                  key={`${fadeKey}-${layout.showVerseNumber}-${layout.verseNumberStyle}-${layout.showTranslationName}-${layout.showNoteType}`}
                  className={layout.fadeOnChange ? 'fade-in' : undefined}
                >
                  {sampleFor(r)}
                </span>
              </RegionBox>
            ))}

            {snap.v && <span className={s.guideV} />}
            {snap.h && <span className={s.guideH} />}
          </div>

          <p className={s.caption}>
            Drag boxes to reposition · handles to resize · click a box to edit its style
            {region && (
              <span className={s.captionKeys}>
                {'  '}
                {`x ${Math.round(region.rect.x)}% y ${Math.round(region.rect.y)}% w ${Math.round(
                  region.rect.w
                )}% h ${Math.round(region.rect.h)}%`}
              </span>
            )}
          </p>
        </section>

        <LayoutInspector
          layout={layout}
          regionKind={region ? region.kind : regionKind}
          regionOptions={layout.regions.map((r) => ({
            value: r.kind,
            label: REGION_LABEL[r.kind],
            title: `Style the ${REGION_LABEL[r.kind].toLowerCase()}`
          }))}
          onRegionKind={setRegionKind}
          onLayout={setLayout}
          onStyle={setStyle}
          onPreset={applyPreset}
          themes={themes}
          media={media}
          importing={importing}
          onImportMedia={() => void importMedia()}
          onSettingsPage={(page) => {
            close()
            setSettingsPage(page)
          }}
          onPopoverChange={onPopoverChange}
        />
      </PanelGroup>

      <ConfirmDialog
        open={confirmOpen}
        title="Discard layout changes?"
        message="The changes you made to this display layout have not been saved. Discard them and close the editor?"
        confirmLabel="Discard"
        danger
        onConfirm={close}
        onClose={() => setConfirmOpen(false)}
      />

      {menu}
    </div>
  )
}
