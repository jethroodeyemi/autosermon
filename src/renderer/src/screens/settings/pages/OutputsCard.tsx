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
import React, { useEffect, useState } from 'react'
import type { DisplayInfo, DisplayLayout, Output } from '@shared/types'
import { Badge, Button, Card, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { useStore } from '@/store'
import { NoteRow, SelectRow, SwitchRow } from '../SettingsScreen'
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

export const OutputsCard: React.FC = () => {
  const program = useStore((st) => st.program)
  const displays = useStore((st) => st.displays)
  const layouts = useStore((st) => st.layouts)
  const themes = useStore((st) => st.themes)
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

  /** Displays not already driven by another output, plus this one's own. */
  const free = (self: Output): DisplayInfo[] =>
    displays.filter(
      (d) =>
        d.id === self.displayId ||
        !program.outputs.some((o) => !o.windowed && o.displayId === d.id)
    )

  /** The theme currently painting an output, for the tile's caption. */
  const themeNameFor = (o: Output): string =>
    themes.find((t) => t.id === o.themeId)?.name ?? 'As authored'

  /** Right-click on a monitor or a placeholder: design it, or switch it off. */
  const surfaceMenu = (o: Output | null, label: string): MenuItemSpec[] => [
    {
      label: `Edit “${label}” theme…`,
      onSelect: () => setOverlay({ layoutOpen: true, layoutOutputId: o?.id ?? null })
    },
    ...(o
      ? ([
          { sep: true },
          {
            label: o.enabled ? 'Turn this off' : 'Turn this on',
            onSelect: () => void patch(o.id, { enabled: !o.enabled })
          },
          {
            label: o.blackout ? 'End blackout' : 'Black out this one',
            onSelect: () => void patch(o.id, { blackout: !o.blackout })
          },
          ...(o.windowed
            ? [
                { sep: true },
                {
                  label: 'Remove this placeholder',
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
      desc="Every screen this computer has, and every placeholder you have made."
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
            title="Stage, back screen, livestream and audience — each with a theme and layouts designed for it"
            onClick={() =>
              void run('Could not set up the four screens.', () =>
                window.autosermon['program:setupScreens']()
              )
            }
          >
            Set up four screens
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
            title="A window with no monitor behind it — design it however you like"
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
              title={`Display ${i + 1} — right-click to design what it shows`}
            >
              <span className={c.monitorTop}>
                {d.primary ? <Badge>Primary</Badge> : <span />}
                {driver ? <Badge title={`Driven by “${driver.name}”`}>{driver.name}</Badge> : null}
              </span>
              <span className={c.monitorScreen}>{driver && program.live ? 'LIVE' : ''}</span>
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

        {program.outputs
          .filter((o) => o.windowed)
          .map((o) => (
            <div
              key={o.id}
              className={o.enabled ? `${c.monitor} ${c.monitorOn}` : c.monitor}
              data-output={o.id}
              onContextMenu={(e) => openAt(e, surfaceMenu(o, o.name))}
              title={`${o.name} — right-click to design what it shows`}
            >
              <span className={c.monitorTop}>
                <Badge>Placeholder</Badge>
                {o.enabled && program.live ? <Badge title="Showing now">Live</Badge> : null}
              </span>
              <span className={c.monitorScreen} />
              <span className={c.monitorName}>{o.name}</span>
              <span className={c.monitorRes}>{themeNameFor(o)}</span>
            </div>
          ))}
      </div>

      {program.outputs.length === 0 && (
        <NoteRow>Setting up the first output. If this stays here, no display is reachable.</NoteRow>
      )}

      {program.outputs.map((o) => (
        <div
          key={o.id}
          className={c.outputBlock}
          data-output={o.id}
          /* Right-click a screen to design it, as the slide list does. */
          onContextMenu={(e) =>
            openAt(e, [
              {
                label: `Edit “${o.name}” theme…`,
                onSelect: () => setOverlay({ layoutOpen: true })
              },
              { sep: true },
              {
                label: o.enabled ? 'Turn this screen off' : 'Turn this screen on',
                onSelect: () => void patch(o.id, { enabled: !o.enabled })
              },
              {
                label: o.blackout ? 'End blackout' : 'Black out this screen',
                onSelect: () => void patch(o.id, { blackout: !o.blackout })
              },
              { sep: true },
              {
                label: 'Remove this screen',
                disabled: program.outputs.length <= 1,
                onSelect: () =>
                  void run('Could not remove that output.', () =>
                    window.autosermon['program:removeOutput'](o.id)
                  )
              }
            ])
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
            desc="Off keeps this output configured without lighting it up."
            checked={o.enabled}
            onChange={(enabled) => void patch(o.id, { enabled })}
          />

          <SelectRow
            label="Display"
            desc="A whole monitor, a window you place yourself, or whichever screen is free."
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
              ...free(o).map((d) => ({
                value: String(d.id),
                label: `${d.label}${d.primary ? ' (this screen)' : ''}`
              }))
            ]}
          />


          <SwitchRow
            label="Timer on this screen"
            desc="A stage display usually wants the countdown; the congregation usually does not."
            checked={o.showTimer}
            onChange={(showTimer) => void patch(o.id, { showTimer })}
          />

          <SwitchRow
            label="Blackout this screen"
            desc="Cuts this output alone. The Program panel's blackout cuts every one."
            checked={o.blackout}
            onChange={(blackout) => void patch(o.id, { blackout })}
          />
        </div>
      ))}
      {menu}
    </Card>
  )
}
