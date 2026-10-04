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
import React, { useEffect, useRef, useState } from 'react'
import type { DisplayLayout, Output, OutputRole } from '@shared/types'
import { isStageOutput, stageLayoutFor } from '@shared/stage'
import { Badge, Button, Card, Row, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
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
      aria-label={`Name of ${name}`}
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
      aria-label={`${name} background`}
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

export const OutputsCard: React.FC = () => {
  const program = useStore((st) => st.program)
  const displays = useStore((st) => st.displays)
  const layouts = useStore((st) => st.layouts)
  const themes = useStore((st) => st.themes)
  const stageLayouts = useStore((st) => st.stageLayouts)
  const openStageEditor = useStore((st) => st.openStageEditor)
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const setOverlay = useStore((st) => st.setOverlay)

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
    run('Could not change that output.', () => window.autosermon['program:updateOutput'](id, next))

  /** The output currently driving a display, if any. */
  const driverOf = (displayId: number): Output | undefined =>
    program.outputs.find((o) => !o.windowed && o.displayId === displayId)

  /** A screen whose monitor is unplugged: it keeps its settings and waits for it. */
  const disconnected = (o: Output): boolean => !o.windowed && o.displayId !== null && !displays.some((d) => d.id === o.displayId)

  /** The theme currently painting an output, for the tile's caption; a stage screen's layout. */
  const themeNameFor = (o: Output): string =>
    isStageOutput(o)
      ? (stageLayoutFor(stageLayouts, o)?.name ?? 'Stage')
      : (themes.find((t) => t.id === o.themeId)?.name ?? 'As designed')

  /** Right-click on a monitor or a placeholder: design it, or switch it off. */
  const surfaceMenu = (o: Output | null, label: string): MenuItemSpec[] => [
    isStageOutput(o)
      ? {
          label: `Edit “${label}” stage layout…`,
          onSelect: () => openStageEditor(stageLayoutFor(stageLayouts, o)?.id ?? null, o?.id ?? null)
        }
      : {
          label: `Edit “${label}” scripture theme…`,
          onSelect: () => setOverlay({ layoutOpen: true, layoutOutputId: o?.id ?? null })
        },
    ...(o
      ? ([
          { sep: true },
          {
            label: o.enabled ? 'Turn off' : 'Turn on',
            onSelect: () => void patch(o.id, { enabled: !o.enabled })
          },
          {
            label: o.blackout ? 'End blackout' : 'Black out',
            onSelect: () => void patch(o.id, { blackout: !o.blackout })
          },
          ...(o.windowed || disconnected(o)
            ? [
                { sep: true },
                {
                  label: o.windowed ? 'Remove placeholder' : 'Remove screen',
                  danger: true,
                  onSelect: () =>
                    void run('Could not remove that output.', () =>
                      window.autosermon['program:removeOutput'](o.id)
                    )
                }
              ]
            : [])
        ] satisfies MenuItemSpec[])
      : [])
  ]

  const layoutsFor = (target: 'scripture' | 'notes'): DisplayLayout[] =>
    layouts.filter((l) => l.target === target)

  return (
    <Card
      title="Display"
      actions={
        <>
          {/*
            The rig almost every church has, in one press.
            Stage, back screen, livestream and audience is where operators end
            up anyway, and getting there by hand is four placeholders, four
            themes and eight layouts chosen from menus. Existing screens are
            matched by name, so pressing it twice is not eight screens.
          */}
          <Button
            size="sm"
            variant="subtle"
            disabled={busy}
            title="Adds stage, confidence monitor, livestream and audience screens"
            onClick={() =>
              void run('Could not set up the sample screens.', () =>
                window.autosermon['program:setupScreens']()
              )
            }
          >
            Set up sample screens
          </Button>
          {/*
            There is no "add screen": a screen is a monitor, and you add one of
            those by plugging it in. A placeholder is the only output an
            operator creates — a window with nothing behind it, driven by
            whatever theme is attached to it.
          */}
          <Button
            size="sm"
            disabled={busy}
            title="A window with no monitor behind it"
            onClick={() =>
              void run('Could not add a placeholder.', () =>
                window.autosermon['program:addOutput'](
                  `Placeholder ${program.outputs.filter((o) => o.windowed).length + 1}`,
                  null,
                  { windowed: true }
                )
              )
            }
          >
            Add placeholder
          </Button>
        </>
      }
    >
      {/*
        Monitors and placeholders, together, because they are the same thing to
        the operator: a surface the program can be sent to. A monitor arrives
        by being plugged in; a placeholder by being made here. Right-click
        either to design what it shows.
      */}
      <div className={c.monitors}>
        {displays.map((d, i) => {
          const driver = program.outputs.find((o) => !o.windowed && o.displayId === d.id)
          return (
            <div
              key={`d-${d.id}`}
              className={driver ? `${c.monitor} ${c.monitorOn}` : c.monitor}
              data-display={d.id}
              onContextMenu={(e) => openAt(e, surfaceMenu(driver ?? null, `Display ${i + 1}`))}
              title={`Display ${i + 1} — right-click for options`}
            >
              <span className={c.monitorTop}>
                {d.primary ? <Badge>Primary</Badge> : <span />}
                {driver ? <Badge title={`Driven by “${driver.name}”`}>{driver.name}</Badge> : null}
              </span>
              <span className={c.monitorScreen}>{driver?.enabled && program.live ? 'LIVE' : ''}</span>
              {/* The OS often names a monitor "Display 1" too; do not say it twice. */}
              <span className={c.monitorName}>
                {d.label === `Display ${i + 1}` ? d.label : `Display ${i + 1} · ${d.label}`}
              </span>
              <span className={c.monitorRes}>
                {d.bounds.width}×{d.bounds.height} · {Math.round(d.scaleFactor * 100)}%
              </span>
            </div>
          )
        })}

        {program.outputs.filter(disconnected).map((o) => (
          <div
            key={o.id}
            className={c.monitor}
            data-output={o.id}
            data-disconnected=""
            onContextMenu={(e) => openAt(e, surfaceMenu(o, o.name))}
            title={`${o.name} — right-click for options`}
          >
            <span className={c.monitorTop}>
              <Badge>Disconnected</Badge>
              <span />
            </span>
            <span className={c.monitorScreen} />
            <span className={c.monitorName}>{o.monitor?.label ? `${o.name} · ${o.monitor.label}` : o.name}</span>
            <span className={c.monitorRes}>{o.monitor ? `${o.monitor.width}×${o.monitor.height}` : themeNameFor(o)}</span>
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
              title={`${o.name} — right-click for options`}
            >
              <span className={c.monitorTop}>
                <Badge>Placeholder</Badge>
                {o.enabled && program.live ? <Badge>Live</Badge> : null}
              </span>
              <span className={c.monitorScreen} />
              <span className={c.monitorName}>{o.name}</span>
              <span className={c.monitorRes}>{themeNameFor(o)}</span>
            </div>
          ))}
      </div>

      {program.outputs.length === 0 && (
        <NoteRow>Setting up the first output…</NoteRow>
      )}

      {program.outputs.map((o) => (
        <div
          key={o.id}
          className={c.outputBlock}
          data-output={o.id}
          /* Right-click a screen to design it, as the slide list does. */
          onContextMenu={(e) =>
            /*
              The same menu as the screen's tile, so both open the editor on
              this screen's theme, and neither offers to remove a monitor —
              the main process refuses that, and a monitor's output comes back
              the moment the screen is seen again.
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
              Only a placeholder can be removed. A monitor's output exists
              because the monitor does — deleting it would have it back the
              moment the screen was seen again — so the way to stop using one
              is to switch it off, or unplug it.
            */}
            {o.windowed && (
              <Button
                size="sm"
                disabled={busy}
                title={`Remove ${o.name}`}
                onClick={() =>
                  void run('Could not remove that output.', () =>
                    window.autosermon['program:removeOutput'](o.id)
                  )
                }
              >
                Remove
              </Button>
            )}
          </div>

          <SwitchRow
            label="Enabled"
            checked={o.enabled}
            onChange={(enabled) => void patch(o.id, { enabled })}
          />

          <SelectRow
            label="Display"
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
              { value: 'auto', label: 'Pick automatically' },
              { value: 'window', label: 'Movable window' },
              // Every connected monitor, including ones another output is
              // already on: picking it takes it over, the way dragging a
              // screen's settings onto another monitor would.
              ...displays.map((d) => {
                const other = d.id !== o.displayId ? driverOf(d.id) : undefined
                return {
                  value: String(d.id),
                  label: `${d.label}${d.primary ? ' (this screen)' : ''}${other ? ` — on ${other.name}` : ''}`
                }
              }),
              // An unplugged monitor keeps its output, which waits for it.
              ...(!o.windowed && o.displayId !== null && !displays.some((d) => d.id === o.displayId)
                ? [{ value: String(o.displayId), label: 'Disconnected' }]
                : [])
            ]}
          />
          {!o.windowed && o.displayId === null && displays.length > 0 && (
            <NoteRow tone="warn">No free display</NoteRow>
          )}

          {/*
            Who the screen faces. An audience screen paints the program through
            its theme; a stage screen faces the platform and paints a stage
            layout. Nothing is switched for the operator: every screen starts
            as Audience.
          */}
          <SegRow<OutputRole>
            label="Type"
            value={isStageOutput(o) ? 'stage' : 'audience'}
            onChange={(role) => void patch(o.id, { role })}
            options={[
              { value: 'audience', label: 'Audience' },
              { value: 'stage', label: 'Stage' }
            ]}
          />

          {isStageOutput(o) ? (
            <SelectRow
              label="Stage layout"
              value={stageLayoutFor(stageLayouts, o)?.id ?? ''}
              onChange={(stageLayoutId) => void patch(o.id, { stageLayoutId: stageLayoutId || null })}
              options={
                stageLayouts.length
                  ? stageLayouts.map((l) => ({ value: l.id, label: l.name }))
                  : [{ value: '', label: 'No stage layouts' }]
              }
            />
          ) : (
            <>
              {/*
                The screen's own colour, behind everything: a livestream's
                green lives here, so any theme can go on any screen.
              */}
              <Row label="Background">
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <OutputBackground
                    id={o.id}
                    name={o.name}
                    value={o.background ?? null}
                    onCommit={(background) => void patch(o.id, { background })}
                  />
                  {o.background ? (
                    <Button size="xs" variant="subtle" onClick={() => void patch(o.id, { background: null })}>
                      Clear
                    </Button>
                  ) : (
                    <span style={{ fontSize: 12, color: 'var(--fg-muted)' }}>Black</span>
                  )}
                </span>
              </Row>

              <SwitchRow
                label="Timer on this screen"
                checked={o.showTimer}
                onChange={(showTimer) => void patch(o.id, { showTimer })}
              />
            </>
          )}

          <SwitchRow
            label="Blackout this screen"
            checked={o.blackout}
            onChange={(blackout) => void patch(o.id, { blackout })}
          />
        </div>
      ))}
      {menu}
    </Card>
  )
}
