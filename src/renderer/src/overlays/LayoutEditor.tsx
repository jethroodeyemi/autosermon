/**
 * Output theme editor.
 *
 * A full-screen overlay that edits the real DisplayLayout records in the store
 * — the "scripture" and "notes" targets — so whatever the operator arranges on
 * this stage is exactly what ProgramView paints on the projector. Edits happen
 * on a working copy; Save writes through store.saveLayout, Cancel throws the
 * copy away.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DisplayLayout, LayoutRegion, LayoutRegionKind, Rect, TextStyle ,
  Output
} from '@shared/types'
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
import { regionFontBase } from '@/lib/fit'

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

/**
 * The layout one output paints a content family with.
 *
 * Most outputs inherit the shared default; an output that has been given its
 * own carries the id. Resolution is the same order ProgramView uses, so the
 * editor and the screen cannot show different things.
 */
const layoutFor = (layouts: DisplayLayout[], target: Target, output: Output | null): DisplayLayout => {
  const wanted = output ? (target === 'scripture' ? output.scriptureLayoutId : output.notesLayoutId) : null
  if (wanted) {
    const own = layouts.find((l) => l.id === wanted)
    if (own) return clone(own)
  }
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

  /*
   * A library of themes, not one look per screen.
   *
   * The rail used to list the screens, which meant a theme could only ever
   * belong to the screen it was made on. A church wants the other way round:
   * a handful of looks kept side by side — a plain one, a Christmas one, a
   * stage one — and any of them put on any screen, changed at any time. So
   * the rail is the themes, and a theme is attached to screens rather than
   * owned by one.
   */
  const outputs = useStore((st) => st.program.outputs)
  const displays = useStore((st) => st.displays)

  const [target, setTarget] = useState<Target>('scripture')
  /** Themes for the family being edited, newest additions last. */
  const family = layouts.filter((l) => l.target === target)
  /*
   * Opened from a screen, the editor lands on that screen's theme.
   *
   * Editing "Display 2" from Settings is a shortcut into this editor, not a
   * different one — so the theme it is already wearing is the one in view.
   */
  const openedFor = useStore((st) => st.layoutOutputId)
  const [themeId, setThemeId] = useState<string | null>(() => {
    const from = outputs.find((o) => o.id === openedFor)
    return from?.scriptureLayoutId ?? family[0]?.id ?? null
  })

  const themeOf = (id: string | null, t: Target): DisplayLayout => {
    const found = layouts.find((l) => l.id === id && l.target === t)
    if (found) return clone(found)
    const first = layouts.find((l) => l.target === t)
    if (first) return clone(first)
    const defs = defaultLayouts()
    return clone(defs.find((l) => l.target === t) ?? defs[0])
  }

  const [draft, setDraft] = useState<DisplayLayout>(() => themeOf(themeId, 'scripture'))
  const baseline = useRef<DisplayLayout | null>(null)
  if (baseline.current === null) baseline.current = clone(draft)

  /** Load a theme into the editor, discarding nothing that was saved. */
  const openTheme = (id: string | null, t: Target = target): void => {
    const next = themeOf(id, t)
    setThemeId(next.id)
    setTarget(t)
    setDraft(next)
    baseline.current = clone(next)
  }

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

  /** The outputs a theme is currently painting. */
  const attachedTo = (id: string): Output[] =>
    outputs.filter((o) => (target === 'scripture' ? o.scriptureLayoutId : o.notesLayoutId) === id)

  /** Put a theme on an output, or take it off and fall back to the default. */
  const attach = async (id: string, outputId: string, on: boolean): Promise<void> => {
    const field = target === 'scripture' ? 'scriptureLayoutId' : 'notesLayoutId'
    await window.autosermon['program:updateOutput'](outputId, { [field]: on ? id : null })
  }

  /** A new theme starts as a copy of this one, which is how looks evolve. */
  const addTheme = async (): Promise<void> => {
    const copy: DisplayLayout = {
      ...clone(draft),
      id: `layout-${Date.now().toString(36)}`,
      name: `${draft.name} copy`
    }
    await saveLayout(copy)
    await refreshLibrary()
    openTheme(copy.id)
  }

  const themeMenu = (l: DisplayLayout): MenuItemSpec[] => [
    { label: 'Attach to', header: true },
    ...outputs.map((o) => ({
      label: o.name,
      checked: (target === 'scripture' ? o.scriptureLayoutId : o.notesLayoutId) === l.id,
      onSelect: () =>
        void attach(
          l.id,
          o.id,
          (target === 'scripture' ? o.scriptureLayoutId : o.notesLayoutId) !== l.id
        )
    })),
    { sep: true },
    { label: 'Duplicate', onSelect: () => void addTheme() },
    {
      label: 'Delete',
      danger: true,
      // The last theme of a family cannot go: something has to paint scripture.
      disabled: family.length <= 1,
      onSelect: () => void removeTheme(l)
    }
  ]

  /**
   * Deletes a theme, and hands back whatever was wearing it.
   *
   * An output pointed at a theme that no longer exists would fall through to
   * the shared default anyway, but leaving the dangling id behind means the
   * card still shows a look that is gone. So the outputs are released first.
   */
  const removeTheme = async (l: DisplayLayout): Promise<void> => {
    if (family.length <= 1) return
    const field = target === 'scripture' ? 'scriptureLayoutId' : 'notesLayoutId'
    for (const o of attachedTo(l.id)) {
      await window.autosermon['program:updateOutput'](o.id, { [field]: null })
    }
    await window.autosermon['library:deleteLayout'](l.id)
    await refreshLibrary()
    if (themeId === l.id) openTheme(family.find((x) => x.id !== l.id)?.id ?? null)
    toast.push('info', `“${l.name}” deleted`)
  }

  const layout = draft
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
      setDraft((d) => mutate(d))
    },
    []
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

  const anyDirty = JSON.stringify(draft) !== JSON.stringify(baseline.current)

  const close = useCallback((): void => setOverlay({ layoutOpen: false }), [setOverlay])

  const requestClose = (): void => {
    if (anyDirty) setConfirmOpen(true)
    else close()
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      if (!anyDirty) {
        toast.push('info', 'No changes to save')
        close()
        return
      }
      await saveLayout(draft)
      baseline.current = clone(draft)
      toast.push('success', `“${draft.name}” saved`)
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
    { label: 'Output settings…', onSelect: () => setSettingsPage('display') }
  ]

  const bg = layout.background
  const needsMedia = (bg.type === 'image' || bg.type === 'video') && !assetUrl
  const dim = bg.dim ?? 0

  /*
   * The stage promises to be exactly what the projector paints, so "no fill"
   * has to preview as nothing. Rendering it as black would tell the operator
   * their theme covers the media layer when it does not.
   */
  const fill: React.CSSProperties =
    bg.type === 'none' || bg.value === 'transparent'
      ? {}
      : bg.type === 'image' && assetUrl
      ? {
          backgroundImage: `url("${assetUrl}")`,
          backgroundSize: bg.fit === 'contain' ? 'contain' : bg.fit === 'fill' ? '100% 100%' : 'cover',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
          backgroundColor: '#000'
        }
      : { background: bg.type === 'video' ? '#000' : bg.value || '#000' }

  const baseFor = (r: LayoutRegion): number => regionFontBase(r, stageSize.h || 480, scale)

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
    <div className={s.overlay} data-screen-label="Output theme editor">
      <header className={s.header}>
        <Button variant="subtle" title="Back (Esc)" onClick={requestClose}>
          ← Back
        </Button>
        <span className={s.title}>Output theme</span>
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
        <Button variant="primary" title="Save theme" disabled={saving} onClick={() => void save()}>
          {saving ? <Spinner /> : null}
          {saving ? 'Saving…' : 'Save theme'}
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
          { id: 'screens', defaultSize: 190, minSize: 150, maxSize: 300 },
          { id: 'stage', flex: true },
          { id: 'inspector', defaultSize: 320, minSize: 260, maxSize: 560 }
        ]}
        initialSizes={initialSizes}
        onSizes={onSizes}
      >
        {/*
          The screens, as a rail. Each entry is one output — the same list the
          Program panel and Settings › Outputs show — because every screen can
          look different and this is where that is decided.
        */}
        {/*
          The themes, as a rail. A church keeps a few looks side by side — a
          plain one, a Christmas one, a stage one — and puts whichever it wants
          on whichever screen. The rail used to list the screens, which meant a
          look belonged to the screen it was made on and could not be reused.
        */}
        <aside className={s.screens} aria-label="Themes">
          <div className={s.screensHeadRow}>
            <span className={s.screensHead}>THEMES ({family.length})</span>
            <button
              type="button"
              className={s.themeAdd}
              title="Duplicate this theme as a new one"
              onClick={() => void addTheme()}
            >
              +
            </button>
          </div>
          {family.map((l) => {
            const on = attachedTo(l.id)
            return (
              <button
                key={l.id}
                type="button"
                className={l.id === themeId ? s.screenOn : s.screen}
                aria-pressed={l.id === themeId}
                title={
                  on.length
                    ? `${l.name} — on ${on.map((o) => o.name).join(', ')}`
                    : `${l.name} — not attached to anything yet`
                }
                onClick={() => openTheme(l.id)}
                onContextMenu={(e) => openAt(e, themeMenu(l))}
              >
                <span className={s.screenName}>{l.name}</span>
                <span className={s.screenSub}>
                  {on.length ? on.map((o) => o.name).join(', ') : 'Not in use'}
                </span>
              </button>
            )
          })}
        </aside>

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
          attachments={outputs.map((o) => ({
            id: o.id,
            name: o.name,
            kind: o.windowed ? ('placeholder' as const) : ('display' as const),
            on: (target === 'scripture' ? o.scriptureLayoutId : o.notesLayoutId) === draft.id
          }))}
          onAttach={(outputId, on) => void attach(draft.id, outputId, on)}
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
          media={media}
          importing={importing}
          onImportMedia={() => void importMedia()}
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
