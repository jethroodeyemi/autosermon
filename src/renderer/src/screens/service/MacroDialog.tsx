/**
 * A macro's settings and actions, opened from its tile's Edit…: its name,
 * colour and picture, whether it runs at startup, and the actions it runs in
 * order. Each change is saved as it is made, as the tile's own menu saves
 * them, so the dialog and the menu never hold different copies.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useState } from 'react'
import type { Id, Macro } from '@shared/types'
import { MACRO_COLORS, MACRO_ICONS } from '@shared/macros'
import { actionKey, describeSlideAction, newAction, type ActionDraft } from '@shared/slide-actions'
import { useStore } from '@/store'
import { Button, Input, Modal, cx, useMenu, useToast } from '@/components/ui'
import { awaitMediaPick } from '@/lib/mediaPick'
import { useActionChoices, useActionNames } from './slideActions'
import { MACRO_ICON_LABEL, MacroGlyph } from './macroIcons'
import m from './macros.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export const MacroDialog: React.FC<{
  macroId: Id | null
  onClose: () => void
  /** Stage message…, asked for by the tab's own prompt. */
  askStageMessage: (macroId: Id) => void
}> = ({ macroId, onClose, askStageMessage }) => {
  const macro = useStore((st) => (macroId ? st.macros.find((x) => x.id === macroId) : undefined))
  const saveMacro = useStore((st) => st.saveMacro)
  const triggerMacro = useStore((st) => st.triggerMacro)
  const setOverlay = useStore((st) => st.setOverlay)
  const names = useActionNames()
  const choices = useActionChoices()
  const { push } = useToast()
  const { menu, openUnder } = useMenu()
  const [name, setName] = useState(macro?.name ?? '')

  // The name as saved, whenever another macro is opened or the menu renames this one.
  useEffect(() => setName(macro?.name ?? ''), [macro?.id, macro?.name])

  // Gone while open (deleted from another window): nothing left to edit.
  useEffect(() => {
    if (macroId && !macro) onClose()
  }, [macroId, macro, onClose])

  /** Changes the macro as the library has it now and saves it. */
  const update = (mutate: (x: Macro) => Macro): void => {
    const latest = useStore.getState().macros.find((x) => x.id === macroId)
    if (!latest) return
    void saveMacro(mutate(latest)).catch((err: unknown) => push('error', tr('Could not save “{name}”. {reason}', { name: latest.name, reason: errorText(err) })))
  }

  const add = (draft: ActionDraft): void =>
    update((x) => {
      const action = newAction(draft)
      return x.actions.some((a) => actionKey(a) === actionKey(action)) ? x : { ...x, actions: [...x.actions, action] }
    })

  const commitName = (): void => {
    const next = name.trim()
    if (!macro || !next || next === macro.name) return setName(macro?.name ?? '')
    update((x) => ({ ...x, name: next }))
  }

  const move = (index: number, by: -1 | 1): void =>
    update((x) => {
      const list = x.actions.slice()
      const to = index + by
      if (to < 0 || to >= list.length) return x
      ;[list[index], list[to]] = [list[to], list[index]]
      return { ...x, actions: list }
    })

  return (
    <Modal
      open={macroId !== null && macro !== undefined}
      onClose={onClose}
      title={tr('Edit macro')}
      width={460}
      footer={
        <>
          <Button
            onClick={() =>
              macro && void triggerMacro(macro.id).catch((err: unknown) => push('error', tr('Could not run “{name}”. {reason}', { name: macro.name, reason: errorText(err) })))
            }
          >
            {tr('Run')}
          </Button>
          <span className="spacer" />
          <Button variant="primary" onClick={onClose}>
            {tr('Done')}
          </Button>
        </>
      }
    >
      {macro && (
        <div className={m.form} data-macro-dialog={macro.id}>
          <label className={m.form} style={{ gap: 6 }}>
            <span className={m.label}>{tr('Name')}</span>
            <Input
              size="md"
              value={name}
              aria-label={tr('Name')}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitName()
              }}
            />
          </label>

          <div className={m.form} style={{ gap: 6 }}>
            <span className={m.label}>{tr('Color')}</span>
            <div className={m.swatches} role="radiogroup" aria-label={tr('Color')}>
              {MACRO_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  role="radio"
                  aria-checked={macro.color === c.hex}
                  aria-label={c.label}
                  title={c.label}
                  className={cx(m.swatch, macro.color === c.hex && m.swatchOn)}
                  style={{ background: c.hex }}
                  onClick={() => update((x) => ({ ...x, color: c.hex }))}
                />
              ))}
            </div>
          </div>

          <div className={m.form} style={{ gap: 6 }}>
            <span className={m.label}>{tr('Icon')}</span>
            <div className={m.icons} role="radiogroup" aria-label={tr('Icon')}>
              {MACRO_ICONS.map((icon) => (
                <button
                  key={icon}
                  type="button"
                  role="radio"
                  aria-checked={macro.icon === icon}
                  aria-label={MACRO_ICON_LABEL[icon]}
                  title={MACRO_ICON_LABEL[icon]}
                  className={cx(m.iconPick, macro.icon === icon && m.iconPickOn)}
                  onClick={() => update((x) => ({ ...x, icon }))}
                >
                  <MacroGlyph icon={icon} size={16} />
                </button>
              ))}
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--fg)' }}>
            <input type="checkbox" checked={macro.startup} onChange={(e) => update((x) => ({ ...x, startup: e.target.checked }))} />
            {tr('Trigger on startup')}
          </label>

          <div className={m.form} style={{ gap: 6 }}>
            <span className={m.label}>{tr('Actions')}</span>
            <div className={m.actions} data-macro-actions={macro.actions.length}>
              {macro.actions.length === 0 ? (
                <span className={m.none}>{tr('None')}</span>
              ) : (
                macro.actions.map((a, i) => {
                  const label = describeSlideAction(a, names)
                  return (
                    <div key={a.id} className={m.action}>
                      <span className={m.actionText} title={label}>
                        {label}
                      </span>
                      <Button size="xs" variant="subtle" aria-label={tr('Move {label} up', { label })} title={tr('Move up')} disabled={i === 0} onClick={() => move(i, -1)}>
                        ↑
                      </Button>
                      <Button
                        size="xs"
                        variant="subtle"
                        aria-label={tr('Move {label} down', { label })}
                        title={tr('Move down')}
                        disabled={i === macro.actions.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        ↓
                      </Button>
                      <Button
                        size="xs"
                        variant="subtle"
                        aria-label={tr('Remove {label}', { label })}
                        title={tr('Remove')}
                        onClick={() => update((x) => ({ ...x, actions: x.actions.filter((b) => b.id !== a.id) }))}
                      >
                        ×
                      </Button>
                    </div>
                  )
                })
              )}
            </div>
            <div>
              <Button
                size="sm"
                onClick={(e) =>
                  openUnder(
                    e,
                    choices({
                      to: (draft) => () => add(draft),
                      pickMedia: () => {
                        awaitMediaPick((assetId) => add({ kind: 'media', assetId }))
                        setOverlay({ mediaModal: 'pick' })
                      },
                      askStageMessage: () => askStageMessage(macro.id),
                      clearsSlide: true,
                      macroId: macro.id
                    }),
                    220
                  )
                }
              >
                {tr('Add action')}
              </Button>
            </div>
          </div>
        </div>
      )}
      {menu}
    </Modal>
  )
}
