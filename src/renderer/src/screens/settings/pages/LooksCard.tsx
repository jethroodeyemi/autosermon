/**
 * Looks: what each audience screen shows, saved under a name — ProPresenter's
 * Looks, as a matrix.
 *
 * Screens across the top; the program's layers down the side, top of the
 * stack first as they are drawn, then the themes each screen sets slides,
 * scripture and AI notes in, each chosen from its category. Under the
 * scripture theme, which of its text boxes take the verse and the reference,
 * and under the AI notes theme the note and its label, as ProPresenter's
 * Bible panel maps a theme's boxes. A church keeps a look for the sermon, one
 * for worship with the livestream's lyrics as a lower third, one for the
 * announcements; switching is one click here, in the program panel, the
 * Output menu, or a slide's Look action.
 *
 * Editing the live look changes the screens at once; editing another changes
 * only that look until it is used.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useRef, useState } from 'react'
import type { Look, LookScreen, Output, OutputLayers, Theme } from '@shared/types'
import { copyName } from '@shared/copy-name'
import { lookScreenOf } from '@shared/looks'
import { coerceOutputLayers } from '@shared/props'
import { makeId } from '@shared/defaults'
import { isAudienceOutput, isStageOutput } from '@shared/stage'
import { notesThemeOf, scriptureThemeOf } from '@shared/scripture-themes'
import { noteBoxesIn, verseBoxesIn } from '@shared/verse-slide'
import { useStore } from '@/store'
import { Button, Card, ConfirmDialog, PromptDialog, Select, useToast } from '@/components/ui'
import { BoxSelect, ThemeSelect } from '@/components/ThemePicker'
import { NoteRow, useSettings } from '../SettingsScreen'

const rows = (): Array<[keyof OutputLayers, string]> => [
  ['messages', tr('Messages')],
  ['props', tr('Props')],
  ['slides', tr('Slides')],
  ['media', tr('Media')],
  ['videoInput', tr('Video input')]
]

const cell: React.CSSProperties = { padding: '7px 10px', textAlign: 'center', borderTop: '1px solid var(--border)' }
const rowHead: React.CSSProperties = { ...cell, textAlign: 'left', fontWeight: 500, whiteSpace: 'nowrap' }
// A theme's boxes sit under it, without a rule between: they belong to the row above.
const subCell: React.CSSProperties = { ...cell, borderTop: 0, paddingTop: 0 }
const subHead: React.CSSProperties = { ...subCell, textAlign: 'left', fontWeight: 400, whiteSpace: 'nowrap', paddingLeft: 22, color: 'var(--fg-muted)' }
const PICKER: React.CSSProperties = { width: 160 }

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

  const fail = (say: (reason: string) => string) => (err: unknown): void =>
    push('error', say(err instanceof Error ? err.message : '').trim())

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
    void run.catch(fail((reason) => tr('Could not change {name}. {reason}', { name, reason })))
  }

  const use = (id: string): void => {
    void window.autosermon['program:applyLook'](id).catch(fail((reason) => tr('Could not switch looks. {reason}', { reason })))
  }

  /*
   * Each theme chosen from its category (ThemePicker.tsx). Choosing another
   * scripture or AI notes theme maps its boxes afresh: the boxes chosen were
   * the last theme's.
   */
  const themeSelect = (o: Output, key: 'themeId' | 'scriptureLayoutId' | 'notesLayoutId', label: string, none: string): React.ReactNode => (
    <ThemeSelect
      value={screenOf(o)[key]}
      none={none}
      title={tr('{label} on {name}', { label, name: o.name })}
      aria-label={tr('{label} on {name}', { label, name: o.name })}
      data-look-theme={key}
      data-screen={o.id}
      style={PICKER}
      onChange={(id) =>
        setScreen(
          o,
          key === 'scriptureLayoutId'
            ? { scriptureLayoutId: id, scriptureBoxes: null }
            : key === 'notesLayoutId'
              ? { notesLayoutId: id, notesBoxes: null }
              : { themeId: id }
        )
      }
    />
  )

  /** The themes a screen sets verses and notes in: its own in this look, else the defaults above. */
  const verseThemeOf = (o: Output): Theme => scriptureThemeOf(themes, screenOf(o).scriptureLayoutId, settings?.display.scriptureLayoutId)
  const noteThemeOf = (o: Output): Theme => notesThemeOf(themes, screenOf(o).notesLayoutId, settings?.display.notesLayoutId)

  type BoxKey = 'verse' | 'reference' | 'note' | 'label'
  const BOX_LABEL: Record<BoxKey, string> = { verse: tr('Verse'), reference: tr('Reference'), note: tr('Note'), label: tr('Label') }
  /*
   * One of the theme's text boxes, shown on a picture of it. A reference
   * with no box of its own goes under the verse, in the verse's box, so
   * that is what its menu shows; choosing the verse's box puts it there.
   */
  const boxSelect = (o: Output, key: BoxKey): React.ReactNode => {
    const screen = screenOf(o)
    const common = {
      title: tr('{label} on {name}', { label: BOX_LABEL[key], name: o.name }),
      'aria-label': tr('{label} on {name}', { label: BOX_LABEL[key], name: o.name }),
      'data-look-box': key,
      'data-screen': o.id,
      style: PICKER
    }
    if (key === 'verse' || key === 'reference') {
      const theme = verseThemeOf(o)
      const into = verseBoxesIn(theme, screen.scriptureBoxes)
      return key === 'verse' ? (
        <BoxSelect
          {...common}
          theme={theme}
          shown={into.verse}
          onChange={(verse) => setScreen(o, (s) => ({ scriptureBoxes: { ...s.scriptureBoxes, verse: verse ?? undefined } }))}
        />
      ) : (
        <BoxSelect
          {...common}
          theme={theme}
          shown={into.reference === null ? null : (into.reference ?? into.verse)}
          allowNone
          onChange={(reference) => setScreen(o, (s) => ({ scriptureBoxes: { ...s.scriptureBoxes, reference } }))}
        />
      )
    }
    const theme = noteThemeOf(o)
    const into = noteBoxesIn(theme, screen.notesBoxes)
    return key === 'note' ? (
      <BoxSelect
        {...common}
        theme={theme}
        shown={into.note}
        onChange={(note) => setScreen(o, (s) => ({ notesBoxes: { ...s.notesBoxes, note: note ?? undefined } }))}
      />
    ) : (
      <BoxSelect
        {...common}
        theme={theme}
        shown={into.label}
        allowNone
        omit={into.note.id}
        onChange={(label) => setScreen(o, (s) => ({ notesBoxes: { ...s.notesBoxes, label } }))}
      />
    )
  }

  /** A row of the matrix: a cell per screen, a dash on one that paints its stage layout or the switcher's picture. */
  const matrixRow = (key: string, label: string, sub: boolean, body: (o: Output) => React.ReactNode): React.ReactNode => (
    <tr key={key}>
      <th scope="row" style={sub ? subHead : rowHead}>
        {label}
      </th>
      {outputs.map((o) =>
        !isAudienceOutput(o) ? (
          <td key={o.id} style={{ ...(sub ? subCell : cell), color: 'var(--fg-faint)' }} title={isStageOutput(o) ? tr('Stage screen') : tr('Live screen')}>
            {sub ? '' : '–'}
          </td>
        ) : (
          <td key={o.id} style={sub ? subCell : cell}>
            {body(o)}
          </td>
        )
      )}
    </tr>
  )

  return (
    <Card
      title={tr('Looks')}
      actions={
        <>
          <Button size="sm" onClick={() => setNaming({ mode: 'new', look: null })}>
            {tr('New look')}
          </Button>
        </>
      }
    >
      {outputs.length === 0 || !look ? (
        <NoteRow>{tr('Setting up the first output…')}</NoteRow>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px 0', flexWrap: 'wrap' }}>
            <Select
              value={look.id}
              title={tr('Look')}
              aria-label={tr('Look')}
              data-look-picker=""
              onChange={(e) => setShownId(e.target.value)}
              options={looks.map((l) => ({ value: l.id, label: l.id === liveLookId ? tr('{name} (live)', { name: l.name }) : l.name }))}
              style={{ maxWidth: 240 }}
            />
            {/* The live one says so in the list itself: "(live)". */}
            {!live && (
              <Button size="sm" variant="primary" onClick={() => use(look.id)}>
                {tr('Use this look')}
              </Button>
            )}
            <span style={{ flex: 1 }} />
            <Button size="sm" onClick={() => setNaming({ mode: 'rename', look })}>
              {tr('Rename')}
            </Button>
            <Button size="sm" onClick={() => setNaming({ mode: 'duplicate', look })}>
              {tr('Duplicate')}
            </Button>
            <Button size="sm" disabled={looks.length < 2} title={looks.length < 2 ? tr('At least one look is required') : undefined} onClick={() => setRemoving(look)}>
              {tr('Remove')}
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
                {rows().map(([layer, label]) => (
                  <tr key={layer}>
                    <th scope="row" style={rowHead}>
                      {label}
                    </th>
                    {outputs.map((o) =>
                      // A stage screen paints its stage layout and a Live screen the switcher's picture, not the program's layers.
                      !isAudienceOutput(o) ? (
                        <td key={o.id} style={{ ...cell, color: 'var(--fg-faint)' }} title={isStageOutput(o) ? tr('Stage screen') : tr('Live screen')}>
                          –
                        </td>
                      ) : (
                        <td key={o.id} style={cell}>
                          <input
                            type="checkbox"
                            checked={screenOf(o).layers[layer]}
                            aria-label={tr('{label} on {name}', { label, name: o.name })}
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
                {matrixRow('themeId', tr('Theme'), false, (o) => themeSelect(o, 'themeId', tr('Theme'), tr('As designed')))}
                {matrixRow('scriptureLayoutId', tr('Scripture theme'), false, (o) => themeSelect(o, 'scriptureLayoutId', tr('Scripture theme'), tr('Default')))}
                {matrixRow('verse', BOX_LABEL.verse, true, (o) => boxSelect(o, 'verse'))}
                {matrixRow('reference', BOX_LABEL.reference, true, (o) => boxSelect(o, 'reference'))}
                {matrixRow('notesLayoutId', tr('AI notes theme'), false, (o) => themeSelect(o, 'notesLayoutId', tr('AI notes theme'), tr('Default')))}
                {matrixRow('note', BOX_LABEL.note, true, (o) => boxSelect(o, 'note'))}
                {matrixRow('label', BOX_LABEL.label, true, (o) => boxSelect(o, 'label'))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <PromptDialog
        open={naming !== null}
        title={naming?.mode === 'rename' ? tr('Rename look') : naming?.mode === 'duplicate' ? tr('Duplicate look') : tr('New look')}
        label={tr('Name')}
        defaultValue={naming?.mode === 'rename' ? (naming.look?.name ?? '') : naming?.mode === 'duplicate' ? copyName(naming.look?.name ?? tr('Look'), looks.map((l) => l.name)) : ''}
        placeholder={tr('Worship')}
        confirmLabel={naming?.mode === 'rename' ? tr('Rename') : tr('Create')}
        onClose={() => setNaming(null)}
        onSubmit={(name) => {
          const n = naming
          if (!n) return
          if (n.mode === 'rename' && n.look) {
            void window.autosermon['program:saveLook']({ ...n.look, name }).catch(fail((reason) => tr('Could not rename the look. {reason}', { reason })))
            return
          }
          // A new look starts from the screens as they are; a duplicate from the look it copies.
          const made =
            n.mode === 'duplicate' && n.look
              ? window.autosermon['program:saveLook']({ ...n.look, id: makeId(), name })
              : window.autosermon['program:newLook'](name)
          void made.then((l) => setShownId(l.id)).catch(fail((reason) => tr('Could not make the look. {reason}', { reason })))
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        title={tr('Remove “{name}”?', { name: removing?.name ?? '' })}
        message={removing?.id === liveLookId ? tr('This look is live') : undefined}
        confirmLabel={tr('Remove')}
        danger
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const r = removing
          if (!r) return
          void window.autosermon['program:removeLook'](r.id)
            .then(() => setShownId(null))
            .catch(fail((reason) => tr('Could not remove the look. {reason}', { reason })))
        }}
      />
    </Card>
  )
}
