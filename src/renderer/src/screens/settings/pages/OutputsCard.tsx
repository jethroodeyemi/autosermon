/**
 * The audience surfaces, and what each one looks like.
 *
 * A church rarely has one screen. A main projector faces the congregation, a
 * stage display faces the platform, a television sits in the foyer — the same
 * moment of the service on all of them, rarely looking the same. So the
 * content is decided once in the Program panel and everything about
 * appearance lives here, per output.
 *
 * Removing the last output is refused: an app with no surface has nothing to
 * put a service on, and the button that would do it is the one an operator
 * reaches for by accident.
 */
import { tr, trx } from '@shared/i18n'
import React, { useEffect, useRef, useState } from 'react'
import type { DisplayInfo, Output, OutputRole, Rect, ScreenSplit, ScreenTarget, SlideCanvas, StreamSourceKey } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { displayColor } from '@shared/display-colors'
import { SCREEN_SPLITS, freePart, partsOverlap, SIDE_MIN, sizeOf, sizeText, targetRect } from '@shared/sizes'
import { isAudienceOutput, isLiveOutput, isStageOutput, stageLayoutFor } from '@shared/stage'
import { liveScreenSources } from '@shared/switcher'
import { Badge, Button, Card, Row, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { SizeSelect } from '@/components/SizePicker'
import { settledValue } from '@/overlays/editor/numberDraft'
import { useStore } from '@/store'
import { NoteRow, SegRow, SelectRow, SwitchRow } from '../SettingsScreen'
import c from '../settings.module.css'

/**
 * The name field, typed locally and committed when the operator is done.
 *
 * It used to send program:updateOutput on every keystroke. Each one published a
 * new ProgramState, and the input was controlled from that state, so a fast
 * typist watched characters drop and the caret jump as the round trips landed
 * out of order. Now it holds its own text while focused and commits on blur or
 * Enter; Escape puts back what was there.
 */
const OutputName: React.FC<{ id: string; name: string; onCommit: (name: string) => void }> = ({
  id,
  name,
  onCommit
}) => {
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? name

  const commit = (): void => {
    const next = (draft ?? '').trim()
    setDraft(null)
    if (draft !== null && next && next !== name) onCommit(next)
  }

  return (
    <input
      className={c.outputName}
      value={value}
      aria-label={tr('Name of {name}', { name })}
      data-output-name={id}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          setDraft(null)
          e.currentTarget.blur()
        }
      }}
    />
  )
}

/**
 * The screen's own background colour, committed once per pick, not per pixel.
 *
 * A native colour swatch fires its `input`/onChange on every drag tick while
 * the picker is open — dozens of `program:updateOutput` calls, each one
 * publishing a new ProgramState to every window and writing settings, for
 * one choice. The swatch still tracks the pointer live (the browser paints
 * that on its own); only the commit is held for the picker's own `change`
 * event, which fires once, when it closes.
 */
const OutputBackground: React.FC<{ id: string; name: string; value: string | null; onCommit: (hex: string) => void }> = ({
  id,
  name,
  value,
  onCommit
}) => {
  const [draft, setDraft] = useState(value ?? '#000000')
  useEffect(() => setDraft(value ?? '#000000'), [value])
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const commit = (): void => onCommit(el.value)
    el.addEventListener('change', commit)
    return () => el.removeEventListener('change', commit)
  }, [onCommit])

  return (
    <input
      ref={ref}
      type="color"
      aria-label={tr('{name} background', { name })}
      data-output-background={id}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      style={{
        width: 28,
        height: 24,
        padding: 0,
        border: '1px solid var(--border-strong)',
        borderRadius: 'var(--r)',
        background: 'transparent',
        cursor: 'pointer'
      }}
    />
  )
}

/** A choice with the screens it is already used by, when there are any. */
const withScreens = (name: string, screens: string): string => (screens ? tr('{name} — on {screens}', { name, screens }) : name)

const px = (n: number): string => `${n * 100}%`

/** A placeholder's or an unplugged screen's tile: a frame of its own shape. */
const ScreenShape: React.FC<{ size: SlideCanvas }> = ({ size }) => {
  const wide = (size.width * CANVAS.height) / (size.height * CANVAS.width)
  return (
    <span className={c.monitorFrame}>
      <span className={c.monitorScreen} style={{ width: px(Math.min(1, wide)), aspectRatio: `${size.width} / ${size.height}` }} />
    </span>
  )
}

/** A pixel count, applied on Enter or on leaving it: each change moves the output's window. */
const PixelField: React.FC<{ label: string; value: number; min: number; max: number; onCommit: (n: number) => void }> = ({
  label,
  value,
  min,
  max,
  onCommit
}) => {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label className={c.partField}>
      {label}
      <input
        className={c.partInput}
        inputMode="numeric"
        aria-label={label}
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const n = draft === null ? null : settledValue(draft, { min, max })
          setDraft(null)
          if (n !== null && Math.round(n) !== value) onCommit(Math.round(n))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') setDraft(null)
        }}
      />
    </label>
  )
}

/** The part of its monitor an output uses, typed: a monitor behind an LED processor that shows only a corner of it. */
const CustomPart: React.FC<{ rect: Rect; monitor: SlideCanvas; onChange: (rect: Rect) => void }> = ({ rect, monitor, onChange }) => {
  const field = (label: string, key: keyof Rect, min: number, max: number): React.ReactNode => (
    <PixelField label={label} value={rect[key]} min={min} max={max} onCommit={(n) => onChange({ ...rect, [key]: n })} />
  )
  return (
    <span className={c.partFields}>
      {field('X', 'x', 0, monitor.width - rect.w)}
      {field('Y', 'y', 0, monitor.height - rect.h)}
      {field(tr('Width'), 'w', SIDE_MIN, monitor.width - rect.x)}
      {field(tr('Height'), 'h', SIDE_MIN, monitor.height - rect.y)}
    </span>
  )
}

/**
 * The monitors laid out as the computer arranges them, scaled to fit: each in
 * its colour with its number, the screen it drives, or the parts of it several
 * use, and LIVE while one is up. Monitors in the same place (mirrored) are set
 * a little apart to show both.
 */
const DisplayMap: React.FC<{
  displays: DisplayInfo[]
  outputs: Output[]
  live: boolean
  onMenu: (e: React.MouseEvent, driver: Output, label: string) => void
}> = ({ displays, outputs, live, onMenu }) => {
  const placed = displays.map((d, i) => {
    const same = displays.slice(0, i).filter((o) => o.bounds.x === d.bounds.x && o.bounds.y === d.bounds.y).length
    return { d, i, x: d.bounds.x + same * d.bounds.width * 0.12, y: d.bounds.y + same * d.bounds.height * 0.12 }
  })
  const left = Math.min(...placed.map((p) => p.x))
  const top = Math.min(...placed.map((p) => p.y))
  const width = Math.max(...placed.map((p) => p.x + p.d.bounds.width)) - left
  const height = Math.max(...placed.map((p) => p.y + p.d.bounds.height)) - top
  return (
    <div className={c.displayMap} data-display-map="">
      <div className={c.displayMapArea} style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, ${Math.round((200 * width) / height)}px)` }}>
        {placed.map(({ d, i, x, y }) => {
          const drivers = outputs.filter((o) => !o.windowed && o.displayId === d.id)
          // Outputs on parts of it are drawn where they are; one that takes all of it names it.
          const parts = drivers.some((o) => o.target)
          const driver = parts ? null : (drivers[0] ?? null)
          const color = displayColor(i)
          const label = tr('Display {number}', { number: i + 1 })
          // The computer's own name for it, unless that is only its number too.
          const name = `${label}${d.label !== label && d.label !== `Display ${i + 1}` ? ` · ${d.label}` : ''} · ${sizeText(d.size)}`
          return (
            <div
              key={d.id}
              className={c.displayMapScreen}
              data-display={d.id}
              data-display-color={color}
              title={driver ? tr('{name} — right-click for options', { name }) : name}
              style={{
                left: `${((x - left) / width) * 100}%`,
                top: `${((y - top) / height) * 100}%`,
                width: `${(d.bounds.width / width) * 100}%`,
                height: `${(d.bounds.height / height) * 100}%`,
                borderColor: color,
                background: `color-mix(in srgb, ${color} 22%, var(--surface))`
              }}
              onContextMenu={(e) => driver && onMenu(e, driver, label)}
            >
              <span className={c.displayMapNumber} style={{ color }}>
                {i + 1}
              </span>
              {!parts && <span className={c.displayMapName}>{driver ? driver.name : tr('Not used')}</span>}
              <span className={c.displayMapRes}>
                {sizeText(d.size)}
                {d.operator ? ` · ${tr('this screen')}` : d.primary ? ` · ${tr('primary')}` : ''}
              </span>
              {parts &&
                drivers.map((o) => {
                  const at = targetRect(o.target, d.size)
                  return (
                    <span
                      key={o.id}
                      className={c.displayMapPart}
                      data-display-part={o.id}
                      title={tr('{name} — right-click for options', { name: `${o.name} · ${sizeText({ width: at.w, height: at.h })}` })}
                      style={{
                        left: px(at.x / d.size.width),
                        top: px(at.y / d.size.height),
                        width: px(at.w / d.size.width),
                        height: px(at.h / d.size.height),
                        borderColor: color
                      }}
                      onContextMenu={(e) => onMenu(e, o, o.name)}
                    >
                      <span className={c.displayMapName}>{o.name}</span>
                    </span>
                  )
                })}
              {(parts ? drivers.some((o) => o.enabled) : driver?.enabled) && live && <span className={c.displayMapLive}>{tr('LIVE')}</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/**
 * An output's picture: a placeholder's size is chosen; a monitor's is its own,
 * or the part of it the output uses, as ProPresenter's Output Target and
 * Alignment.
 */
const SizeRows: React.FC<{
  output: Output
  /** Its monitor, when it is connected to one. */
  display: DisplayInfo | null
  onPart: (o: Output, display: DisplayInfo, target: ScreenTarget) => string
  onPatch: (next: Partial<Output>) => void
}> = ({ output: o, display, onPart, onPatch }) => {
  if (o.windowed)
    return (
      <Row label={tr('Size')}>
        <SizeSelect title={tr('Size')} value={sizeOf(o)} onChange={(size) => onPatch({ size })} />
      </Row>
    )
  if (!display) return null
  const target = o.target ?? null
  const split = SCREEN_SPLITS.find((x) => x.split === target?.split)
  const part = target && target.split !== 'custom' ? target.part : 0
  const choose = (v: string): void => {
    if (v === 'full') onPatch({ target: null })
    else if (v === 'custom') {
      const at = targetRect(target, display.size)
      onPatch({ target: { split: 'custom', rect: at } })
    } else {
      const next = SCREEN_SPLITS.find((x) => x.split === v)!
      // The first part of it no other output is on, so choosing a split takes nothing from them.
      const free = next.parts.findIndex((_, i) => onPart(o, display, { split: next.split, part: i }) === '')
      onPatch({ target: { split: v as ScreenSplit, part: Math.max(0, free) } })
    }
  }
  return (
    <>
      <SelectRow
        label={tr('Output target')}
        value={target?.split ?? 'full'}
        onChange={choose}
        options={[
          { value: 'full', label: withScreens(tr('Full'), target ? onPart(o, display, { split: 'custom', rect: targetRect(null, display.size) }) : '') },
          ...SCREEN_SPLITS.map((x) => ({ value: x.split, label: x.label })),
          { value: 'custom', label: tr('Custom') }
        ]}
      />
      {split && (
        <SelectRow
          label={tr('Alignment')}
          value={String(part)}
          onChange={(v) => onPatch({ target: { split: split.split, part: Number(v) } })}
          options={split.parts.map((name, i) => ({
            value: String(i),
            label: withScreens(name, i === part ? '' : onPart(o, display, { split: split.split, part: i }))
          }))}
        />
      )}
      {target?.split === 'custom' && (
        <Row label={tr('Position')}>
          <CustomPart rect={target.rect} monitor={display.size} onChange={(rect) => onPatch({ target: { split: 'custom', rect } })} />
        </Row>
      )}
      <Row label={tr('Size')}>
        <span className={c.sizeText}>{sizeText(sizeOf(o))}</span>
      </Row>
    </>
  )
}

/** What a Live screen shows of the switcher. */
const LiveSourceRow: React.FC<{ output: Output; onChange: (source: StreamSourceKey) => void }> = ({ output, onChange }) => {
  const sources = liveScreenSources(useStore((st) => st.stream?.switcher))
  const value = output.liveSource ?? 'program'
  return (
    <SelectRow
      label={tr('Source')}
      value={value}
      onChange={onChange}
      options={[
        ...sources.map((s) => ({ value: s.key, label: s.long })),
        ...(sources.some((s) => s.key === value) ? [] : [{ value, label: tr('Not available') }])
      ]}
    />
  )
}

export const OutputsCard: React.FC = () => {
  const program = useStore((st) => st.program)
  const displays = useStore((st) => st.displays)
  const stageLayouts = useStore((st) => st.stageLayouts)
  const openStageEditor = useStore((st) => st.openStageEditor)
  const { push } = useToast()
  const { menu, openAt } = useMenu()

  const [busy, setBusy] = useState(false)

  /*
   * An install that has never been configured has no outputs until the main
   * process is asked for them, which is also what creates the first one. The
   * answer arrives as a program:state event, so nothing is stored from here.
   */
  useEffect(() => {
    if (program.outputs.length === 0) void window.autosermon['program:outputs']()
  }, [program.outputs.length])

  const run = async (what: string, fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      push('error', `${what} ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setBusy(false)
    }
  }

  const patch = (id: string, next: Partial<Output>): Promise<void> =>
    run(tr('Could not change that output.'), () => window.autosermon['program:updateOutput'](id, next))

  /** The other outputs on a display. */
  const othersOn = (display: DisplayInfo, o: Output | null): Output[] =>
    program.outputs.filter((x) => x.id !== o?.id && !x.windowed && x.displayId === display.id)
  /** The part of a display another output could take, when the ones on it leave any. */
  const freeOn = (display: DisplayInfo, o: Output | null): ScreenTarget | null =>
    freePart(othersOn(display, o).map((x) => x.target), display.size)
  const roomOn = displays.find((d) => freeOn(d, null) !== null) ?? null
  /** An output on a monitor others use parts of: it can be removed, since the monitor still has them. */
  const shares = (o: Output): boolean => {
    const display = displays.find((d) => !o.windowed && d.id === o.displayId)
    return display !== undefined && othersOn(display, o).length > 0
  }
  /** Who already shows on the part of its monitor an output would take: they give it up. */
  const onPart = (o: Output, display: DisplayInfo, target: ScreenTarget): string => {
    return othersOn(display, o).filter((x) => partsOverlap(x.target, target, display.size)).map((x) => x.name).join(', ')
  }

  /** A screen whose monitor is unplugged: it keeps its settings and waits for it. */
  const disconnected = (o: Output): boolean => !o.windowed && o.displayId !== null && !displays.some((d) => d.id === o.displayId)

  /** Right-click on a screen: a stage screen's layout, on or off, and Remove where there is no monitor. */
  const surfaceMenu = (o: Output, label: string): MenuItemSpec[] => [
    ...(isStageOutput(o)
      ? [
          {
            label: tr('Edit “{name}” stage layout…', { name: label }),
            onSelect: () => openStageEditor(stageLayoutFor(stageLayouts, o)?.id ?? null, o.id)
          },
          { sep: true }
        ]
      : []),
    {
      label: o.enabled ? tr('Turn off') : tr('Turn on'),
      onSelect: () => void patch(o.id, { enabled: !o.enabled })
    },
    ...(o.windowed || disconnected(o) || shares(o)
      ? [
          { sep: true },
          {
            label: o.windowed ? tr('Remove placeholder') : tr('Remove screen'),
            danger: true,
            onSelect: () => void run(tr('Could not remove that output.'), () => window.autosermon['program:removeOutput'](o.id))
          }
        ]
      : [])
  ]

  return (
    <Card
      title={tr('Display')}
      actions={
        <>
          {/* ProPresenter's Identify: each monitor shows its number, colour and name, to match the wall to the map. */}
          <Button
            size="sm"
            variant="subtle"
            disabled={busy || displays.length === 0}
            title={tr('Show a number on each monitor')}
            onClick={() => void run(tr('Could not identify the screens.'), () => window.autosermon['program:identifyScreens']())}
          >
            {tr('Identify')}
          </Button>
          {/*
            There is no "add screen": a screen is a monitor, and you add one of
            those by plugging it in. A placeholder is the only output an
            operator creates — a window with nothing behind it, driven by
            whatever theme is attached to it.
          */}
          {/* Part of a monitor other outputs leave free: a second output on it (Output target). */}
          {roomOn && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(tr('Could not add an output.'), () => window.autosermon['program:addOutput']('', roomOn.id))
              }
            >
              {tr('Add output')}
            </Button>
          )}
          <Button
            size="sm"
            disabled={busy}
            title={tr('Add a screen without a monitor')}
            onClick={() =>
              void run(tr('Could not add a placeholder.'), () =>
                window.autosermon['program:addOutput'](
                  tr('Placeholder {number}', { number: program.outputs.filter((o) => o.windowed).length + 1 }),
                  null,
                  { windowed: true }
                )
              )
            }
          >
            {tr('Add placeholder')}
          </Button>
        </>
      }
    >
      {/*
        Monitors and placeholders, together, because they are the same thing to
        the operator: a surface the program can be sent to. A monitor arrives
        by being plugged in; a placeholder by being made here. Right-click
        either to turn it on or off.
      */}
      {/*
        The monitors as the computer has them arranged, each in its colour, the
        colour Identify shows on it (12 Oct): a row of equal tiles said nothing
        about which was the one on the left of the stage.
      */}
      {displays.length > 0 && (
        <DisplayMap
          displays={displays}
          outputs={program.outputs}
          live={program.live}
          onMenu={(e, driver, label) => openAt(e, surfaceMenu(driver, label))}
        />
      )}
      <div className={c.monitors}>

        {program.outputs.filter(disconnected).map((o) => (
          <div
            key={o.id}
            className={c.monitor}
            data-output={o.id}
            data-disconnected=""
            onContextMenu={(e) => openAt(e, surfaceMenu(o, o.name))}
            title={tr('{name} — right-click for options', { name: o.name })}
          >
            <span className={c.monitorTop}>
              <Badge>{tr('Disconnected')}</Badge>
              <span />
            </span>
            <ScreenShape size={sizeOf(o)} />
            <span className={c.monitorName}>{o.monitor?.label ? `${o.name} · ${o.monitor.label}` : o.name}</span>
            <span className={c.monitorRes}>{sizeText(sizeOf(o))}</span>
          </div>
        ))}

        {program.outputs
          .filter((o) => o.windowed)
          .map((o) => (
            <div
              key={o.id}
              className={o.enabled ? `${c.monitor} ${c.monitorOn}` : c.monitor}
              data-output={o.id}
              onContextMenu={(e) => openAt(e, surfaceMenu(o, o.name))}
              title={tr('{name} — right-click for options', { name: o.name })}
            >
              <span className={c.monitorTop}>
                <Badge>{tr('Placeholder')}</Badge>
                {o.enabled && program.live ? <Badge>{trx('on air', 'Live')}</Badge> : null}
              </span>
              <ScreenShape size={sizeOf(o)} />
              <span className={c.monitorName}>{o.name}</span>
              <span className={c.monitorRes}>{sizeText(sizeOf(o))}</span>
            </div>
          ))}
      </div>

      {program.outputs.length === 0 && (
        <NoteRow>{tr('Setting up the first output…')}</NoteRow>
      )}

      {program.outputs.map((o) => (
        <div
          key={o.id}
          className={c.outputBlock}
          data-output={o.id}
          onContextMenu={(e) =>
            /*
              The same menu as the screen's tile. Neither offers to remove a
              monitor: the main process refuses that, and a monitor's output
              comes back the moment the screen is seen again.
            */
            openAt(e, surfaceMenu(o, o.name))
          }
        >
          <div className={c.outputHead}>
            <OutputName
              id={o.id}
              name={o.name}
              onCommit={(name) => void patch(o.id, { name })}
            />
            {/*
              Only a placeholder, or one of several outputs on a monitor, can
              be removed. A monitor's only output exists because the monitor
              does — deleting it would have it back the moment the screen was
              seen again — so the way to stop using one is to switch it off,
              or unplug it.
            */}
            {(o.windowed || shares(o)) && (
              <Button
                size="sm"
                disabled={busy}
                title={tr('Remove {name}', { name: o.name })}
                onClick={() =>
                  void run(tr('Could not remove that output.'), () =>
                    window.autosermon['program:removeOutput'](o.id)
                  )
                }
              >
                {tr('Remove')}
              </Button>
            )}
          </div>

          <SwitchRow
            label={tr('Enabled')}
            checked={o.enabled}
            onChange={(enabled) => void patch(o.id, { enabled })}
          />

          <SelectRow
            label={tr('Display')}
            value={o.windowed ? 'window' : o.displayId === null ? 'auto' : String(o.displayId)}
            onChange={(v) =>
              void patch(
                o.id,
                v === 'window'
                  ? { windowed: true }
                  : { windowed: false, displayId: v === 'auto' ? null : Number(v) }
              )
            }
            options={[
              // "Whichever is free" and "a window I place" are different
              // answers. They shared the value null once, which is how
              // "No output display" turned the projector into a small window.
              { value: 'auto', label: tr('Pick automatically') },
              { value: 'window', label: tr('Movable window') },
              // Every connected monitor, including ones another output is
              // already on: picking it takes it over, the way dragging a
              // screen's settings onto another monitor would.
              ...displays.map((d) => {
                // The output it would be taken from: none when it has a part free.
                const others = d.id === o.displayId || freeOn(d, o) ? [] : othersOn(d, o)
                return {
                  value: String(d.id),
                  label: withScreens(d.primary ? tr('{name} (this screen)', { name: d.label }) : d.label, others.map((x) => x.name).join(', '))
                }
              }),
              // An unplugged monitor keeps its output, which waits for it.
              ...(!o.windowed && o.displayId !== null && !displays.some((d) => d.id === o.displayId)
                ? [{ value: String(o.displayId), label: tr('Disconnected') }]
                : [])
            ]}
          />
          {!o.windowed && o.displayId === null && displays.length > 0 && (
            <NoteRow tone="warn">{tr('No free display')}</NoteRow>
          )}
          <SizeRows
            output={o}
            display={displays.find((d) => !o.windowed && d.id === o.displayId) ?? null}
            onPart={onPart}
            onPatch={(next) => void patch(o.id, next)}
          />

          {/*
            Who the screen faces. An audience screen paints the program through
            its theme; a stage screen faces the platform and paints a stage
            layout; a Live screen has the switcher's picture. Nothing is
            switched for the operator: every screen starts as Audience.
          */}
          <SegRow<OutputRole>
            label={tr('Type')}
            value={o.role ?? 'audience'}
            onChange={(role) => void patch(o.id, { role })}
            options={[
              { value: 'audience', label: tr('Audience') },
              { value: 'stage', label: tr('Stage') },
              { value: 'live', label: trx('page', 'Live') }
            ]}
          />
          {isLiveOutput(o) && <LiveSourceRow output={o} onChange={(liveSource) => void patch(o.id, { liveSource })} />}

          {isStageOutput(o) && (
            <SelectRow
              label={tr('Stage layout')}
              value={stageLayoutFor(stageLayouts, o)?.id ?? ''}
              onChange={(stageLayoutId) => void patch(o.id, { stageLayoutId: stageLayoutId || null })}
              options={
                stageLayouts.length
                  ? stageLayouts.map((l) => ({ value: l.id, label: l.name }))
                  : [{ value: '', label: tr('No stage layouts') }]
              }
            />
          )}
          {isAudienceOutput(o) && (
            /*
              The screen's own colour, behind everything: a livestream's
              green lives here, so any theme can go on any screen.
            */
            <Row label={tr('Background')}>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <OutputBackground
                  id={o.id}
                  name={o.name}
                  value={o.background ?? null}
                  onCommit={(background) => void patch(o.id, { background })}
                />
                {o.background ? (
                  <Button size="xs" variant="subtle" onClick={() => void patch(o.id, { background: null })}>
                    {tr('Clear')}
                  </Button>
                ) : (
                  <span style={{ fontSize: 12, color: 'var(--fg-muted)' }}>{tr('Black')}</span>
                )}
              </span>
            </Row>
          )}
        </div>
      ))}
      {menu}
    </Card>
  )
}
