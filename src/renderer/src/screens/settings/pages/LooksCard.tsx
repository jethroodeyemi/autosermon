/**
 * Looks: what each audience screen shows, saved under a name — ProPresenter's
 * Looks, as a matrix.
 *
 * Screens across the top; the program's layers down the side, top of the
 * stack first as they are drawn, then the themes each screen sets slides,
 * scripture and AI notes in. A church keeps a look for the sermon, one for
 * worship with the livestream's lyrics as a lower third, one for the
 * announcements; switching is one click here, in the program panel, the
 * Output menu, or a slide's Look action.
 *
 * Editing the live look changes the screens at once; editing another changes
 * only that look until it is used.
 */
import React, { useEffect, useRef, useState } from 'react'
import type { Look, LookScreen, Output, OutputLayers } from '@shared/types'
import { lookScreenOf } from '@shared/looks'
import { coerceOutputLayers } from '@shared/props'
import { makeId } from '@shared/defaults'
import { isStageOutput } from '@shared/stage'
import { useStore } from '@/store'
import { Button, Card, ConfirmDialog, PromptDialog, Select, useToast } from '@/components/ui'
import { NoteRow, useSettings } from '../SettingsScreen'

const ROWS: Array<[keyof OutputLayers, string]> = [
  ['messages', 'Messages'],
  ['props', 'Props'],
  ['slides', 'Slides'],
  ['media', 'Media'],
  ['videoInput', 'Video input']
]

const cell: React.CSSProperties = { padding: '7px 10px', textAlign: 'center', borderTop: '1px solid var(--border)' }
const rowHead: React.CSSProperties = { ...cell, textAlign: 'left', fontWeight: 500, whiteSpace: 'nowrap' }

type Naming = { mode: 'new' | 'duplicate' | 'rename'; look: Look | null } | null

/*
 * The screen as the look has it, or as it is now when the look was made
 * before it. A look saved before the video input layer has no switch for it,
 * which the screens read as on; it is read the same way here, or the box
 * showed off for a layer on the wall and the first click changed nothing.
 */
const screenIn = (look: Look | null, o: Output): LookScreen => {
  const screen = look?.screens[o.id]
  return screen ? { ...screen, layers: coerceOutputLayers(screen.layers) } : lookScreenOf(o)
}

export const LooksCard: React.FC = () => {
  const settings = useSettings()
  const outputs = useStore((st) => st.program.outputs)
  const themes = useStore((st) => st.themes)
  const layouts = useStore((st) => st.layouts)
  const { push } = useToast()
  const looks = settings?.display.looks ?? []
  const liveLookId = settings?.display.liveLookId ?? null
  const [shownId, setShownId] = useState<string | null>(null)
  const [naming, setNaming] = useState<Naming>(null)
  const [removing, setRemoving] = useState<Look | null>(null)

  // The first look is made from the screens the first time it is asked for.
  useEffect(() => {
    if (looks.length === 0) void window.autosermon['program:looks']().catch(() => undefined)
  }, [looks.length])

  const look = looks.find((l) => l.id === shownId) ?? looks.find((l) => l.id === liveLookId) ?? looks[0] ?? null
  const live = look !== null && look.id === liveLookId

  const fail = (what: string) => (err: unknown): void =>
    push('error', `Could not ${what}. ${err instanceof Error ? err.message : ''}`.trim())

  const screenOf = (o: Output): LookScreen => screenIn(look, o)

  /*
   * One checkbox at a time, on the result of the one before it: two changes
   * made before the first save returned both built their patch from the same
   * stale screen (the store only hears of a save once the main process
   * answers *and* broadcasts it back, which a second save does not wait
   * for), so the second save sent the first's change back out as it was
   * before. `patch` is a function of the screen it lands on, not a value
   * read from the screen on screen at click time, so a layers patch merges
   * against what the save before it just wrote, not what was on screen when
   * both boxes were clicked.
   */
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const chained = useRef<Look | null>(null)
  const pending = useRef(0)
  const setScreen = (o: Output, patch: Partial<LookScreen> | ((current: LookScreen) => Partial<LookScreen>)): void => {
    if (!look) return
    const name = look.name
    const fallback = look
    pending.current++
    const run = queue.current.then(async () => {
      const base = chained.current ?? fallback
      const screen = screenIn(base, o)
      const applied = typeof patch === 'function' ? patch(screen) : patch
      const next: Look = { ...base, screens: { ...base.screens, [o.id]: { ...screen, ...applied } } }
      const saved = await window.autosermon['program:saveLook'](next)
      chained.current = saved
      return saved
    })
    queue.current = run.catch(() => undefined).finally(() => {
      if (--pending.current === 0) chained.current = null
    })
    void run.catch(fail(`change ${name}`))
  }

  const use = (id: string): void => {
    void window.autosermon['program:applyLook'](id).catch(fail('switch looks'))
  }

  /*
   * Verses and AI notes can also be set in a slide theme
   * (shared/verse-slide.ts): a camera beside the words, a panel behind them.
   * The slide themes follow the layouts under a heading of their own.
   */
  type Choice = { id: string; name: string; active?: boolean; disabled?: boolean }
  const withSlideThemes = (list: Choice[]): Choice[] => [
    ...list,
    ...(themes.length > 0 ? [{ id: '__slide-themes__', name: 'Slide themes', disabled: true }, ...themes] : [])
  ]
  const scripture = withSlideThemes(layouts.filter((l) => l.target === 'scripture'))
  const notes = withSlideThemes(layouts.filter((l) => l.target === 'notes'))
  const themeSelect = (
    o: Output,
    key: 'themeId' | 'scriptureLayoutId' | 'notesLayoutId',
    label: string,
    none: string,
    choices: Array<{ id: string; name: string; active?: boolean; disabled?: boolean }>
  ): React.ReactNode => {
    const value = screenOf(o)[key]
    const known = value !== null && choices.some((c) => c.id === value && !c.disabled)
    return (
      <Select
        value={known ? (value as string) : ''}
        title={`${label} on ${o.name}`}
        aria-label={`${label} on ${o.name}`}
        data-look-theme={key}
        data-screen={o.id}
        onChange={(e) => setScreen(o, { [key]: e.target.value || null })}
        options={[
          { value: '', label: none },
          ...choices
            .filter((c) => c.active !== false || c.id === value)
            .map((c) => ({ value: c.id, label: c.name, disabled: c.disabled }))
        ]}
        style={{ maxWidth: 160 }}
      />
    )
  }

  return (
    <Card
      title="Looks"
      desc="Slides include scripture and AI notes"
      actions={
        <>
          <Button size="sm" onClick={() => setNaming({ mode: 'new', look: null })}>
            New look
          </Button>
        </>
      }
    >
      {outputs.length === 0 || !look ? (
        <NoteRow>Setting up the first output…</NoteRow>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px 0', flexWrap: 'wrap' }}>
            <Select
              value={look.id}
              title="Look"
              aria-label="Look"
              data-look-picker=""
              onChange={(e) => setShownId(e.target.value)}
              options={looks.map((l) => ({ value: l.id, label: l.id === liveLookId ? `${l.name} (live)` : l.name }))}
              style={{ maxWidth: 240 }}
            />
            {/* The live one says so in the list itself: "(live)". */}
            {!live && (
              <Button size="sm" variant="primary" onClick={() => use(look.id)}>
                Use this look
              </Button>
            )}
            <span style={{ flex: 1 }} />
            <Button size="sm" onClick={() => setNaming({ mode: 'rename', look })}>
              Rename
            </Button>
            <Button size="sm" onClick={() => setNaming({ mode: 'duplicate', look })}>
              Duplicate
            </Button>
            <Button size="sm" disabled={looks.length < 2} title={looks.length < 2 ? 'The screens need one look' : undefined} onClick={() => setRemoving(look)}>
              Remove
            </Button>
          </div>
          <div style={{ overflowX: 'auto', padding: '4px 14px 12px' }}>
            <table data-layers-matrix="" data-look={look.id} style={{ borderCollapse: 'collapse', fontSize: 13, minWidth: '100%' }}>
              <thead>
                <tr>
                  <th />
                  {outputs.map((o) => (
                    <th key={o.id} scope="col" style={{ ...cell, borderTop: 0, fontWeight: 500, color: 'var(--fg-muted)', whiteSpace: 'nowrap' }}>
                      {o.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map(([layer, label]) => (
                  <tr key={layer}>
                    <th scope="row" style={rowHead}>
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
                            checked={screenOf(o).layers[layer]}
                            aria-label={`${label} on ${o.name}`}
                            data-layer={layer}
                            data-screen={o.id}
                            onChange={(e) => {
                              const checked = e.target.checked
                              setScreen(o, (current) => ({ layers: { ...current.layers, [layer]: checked } }))
                            }}
                          />
                        </td>
                      )
                    )}
                  </tr>
                ))}
                {(
                  [
                    ['themeId', 'Slide theme', 'As designed', themes],
                    ['scriptureLayoutId', 'Scripture theme', 'Default', scripture],
                    ['notesLayoutId', 'AI notes theme', 'Default', notes]
                  ] as const
                ).map(([key, label, none, choices]) => (
                  <tr key={key}>
                    <th scope="row" style={rowHead}>
                      {label}
                    </th>
                    {outputs.map((o) =>
                      isStageOutput(o) ? (
                        <td key={o.id} style={{ ...cell, color: 'var(--fg-faint)' }} title="Stage screen">
                          –
                        </td>
                      ) : (
                        <td key={o.id} style={cell}>
                          {themeSelect(o, key, label, none, choices as Array<{ id: string; name: string; active?: boolean; disabled?: boolean }>)}
                        </td>
                      )
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <PromptDialog
        open={naming !== null}
        title={naming?.mode === 'rename' ? 'Rename look' : naming?.mode === 'duplicate' ? 'Duplicate look' : 'New look'}
        label="Name"
        defaultValue={naming?.mode === 'rename' ? (naming.look?.name ?? '') : naming?.mode === 'duplicate' ? `${naming.look?.name ?? 'Look'} copy` : ''}
        placeholder="Worship"
        confirmLabel={naming?.mode === 'rename' ? 'Rename' : 'Create'}
        onClose={() => setNaming(null)}
        onSubmit={(name) => {
          const n = naming
          if (!n) return
          if (n.mode === 'rename' && n.look) {
            void window.autosermon['program:saveLook']({ ...n.look, name }).catch(fail('rename the look'))
            return
          }
          // A new look starts from the screens as they are; a duplicate from the look it copies.
          const made =
            n.mode === 'duplicate' && n.look
              ? window.autosermon['program:saveLook']({ ...n.look, id: makeId(), name })
              : window.autosermon['program:newLook'](name)
          void made.then((l) => setShownId(l.id)).catch(fail('make the look'))
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        title={`Remove “${removing?.name ?? ''}”?`}
        message={removing?.id === liveLookId ? 'The screens switch to the first look left.' : undefined}
        confirmLabel="Remove"
        danger
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const r = removing
          if (!r) return
          void window.autosermon['program:removeLook'](r.id)
            .then(() => setShownId(null))
            .catch(fail('remove the look'))
        }}
      />
    </Card>
  )
}
