/**
 * Text import templates.
 *
 * The list plus its header actions; editing hands off to TemplateEditor, which
 * replaces the whole page exactly as the design does.
 */
import { tr, trn } from '@shared/i18n'
import React, { useEffect, useState } from 'react'
import type { MenuItemSpec } from '@/components/ui'
import type { TextTemplate } from '@shared/types'
import { copyName } from '@shared/copy-name'
import { useStore } from '@/store'
import { newId } from '@/lib/id'
import { Button, Card, ConfirmDialog, Empty, Spinner, useMenu, useToast } from '@/components/ui'
import { PageHead, Stack } from '../SettingsScreen'
import { PROCESSING, TemplateEditor } from './TemplateEditor'
import c from '../settings.module.css'

export const blankTemplate = (over: Partial<TextTemplate> = {}): TextTemplate => {
  const now = Date.now()
  return {
    id: newId(),
    name: tr('New template'),
    initials: 'Nt',
    color: '#22c55e',
    processing: 'simple',
    simpleSplit: 'paragraph',
    everyN: 2,
    regex: '^(Verse|Chorus|Bridge)\\s*\\d*',
    javascript: '// return an array of slide strings\nexport default (text) => text.split(/\\n\\s*\\n/)',
    aiPrompt:
      'Split the text into presentation slides.\n- Use “highlights” for dates, times, place names, proper nouns, scripture references, and numbers — each phrase must appear exactly as in that slide’s body text.\n- Slide count is driven by length: long sources yield more slides; never merge unrelated paragraphs into one slide.',
    // Follows the operator's default provider rather than pinning one.
    aiProvider: '',
    aiModel: '',
    layouts: [1, 2],
    scripture: { autoLoad: false, translation: 'KJV', verseNumbers: 'superscript' },
    createdAt: now,
    updatedAt: now,
    ...over
  }
}

export const TemplatesPage: React.FC = () => {
  const templates = useStore((s) => s.templates)
  const saveTemplate = useStore((s) => s.saveTemplate)
  const deleteTemplate = useStore((s) => s.deleteTemplate)
  const refreshLibrary = useStore((s) => s.refreshLibrary)
  const { push } = useToast()
  const { menu, openAt } = useMenu()

  const templateEditId = useStore((s) => s.templateEditId)
  const [editingId, setEditingId] = useState<string | null>(templateEditId)
  // A template asked for while another is open waits on that editor's discard question.
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [checked, setChecked] = useState<string[]>([])
  const [deleting, setDeleting] = useState<TextTemplate | null>(null)
  const [busy, setBusy] = useState(false)

  const editing = templates.find((t) => t.id === editingId) ?? null

  // A template picked in the command palette opens in its editor, here or on the way in.
  useEffect(() => {
    if (templateEditId === null) return
    if (editing && editing.id !== templateEditId) setPendingId(templateEditId)
    else setEditingId(templateEditId)
    useStore.setState({ templateEditId: null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateEditId])

  const create = async (): Promise<void> => {
    const tpl = blankTemplate()
    await saveTemplate(tpl)
    setEditingId(tpl.id)
  }

  const duplicate = async (t: TextTemplate): Promise<void> => {
    await saveTemplate(blankTemplate({ ...t, id: newId(), name: copyName(t.name, templates.map((other) => other.name)) }))
    push('success', tr('Duplicated “{name}”.', { name: t.name }))
  }

  const exportIds = async (ids: string[]): Promise<void> => {
    if (ids.length === 0) {
      push('warn', tr('Nothing selected to export.'))
      return
    }
    try {
      // Main names the file and its size when it is written.
      await window.autosermon['doc:export']('template', ids)
    } catch (err) {
      push('error', tr('Export failed. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    }
  }

  const importTemplates = async (): Promise<void> => {
    setBusy(true)
    try {
      // Asks for template files only, and a picker that was closed is not an error.
      const picked = await window.autosermon['doc:openDialog']([{ name: tr('Text import templates'), extensions: ['astpl'] }], true)
      if (picked.canceled || picked.paths.length === 0) return
      const res = await window.autosermon['doc:import'](picked.paths)
      if (res.ok) {
        // What an import can add, and only the items it made: main's own event brings anything else it touched.
        await refreshLibrary(['items', 'folders', 'playlists', 'schedules', 'themes', 'themeCategories', 'templates', 'trash'], res.created.items)
        push('success', trn(res.created.templates.length, 'Imported {n} template.', 'Imported {n} templates.'))
      } else if (res.error && res.error !== 'Cancelled') {
        push('error', res.error)
      }
    } catch (err) {
      push('error', tr('Import failed. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(false)
    }
  }

  if (editing) {
    return (
      <TemplateEditor
        // Its own editor for each: nothing of one is left in the next.
        key={editing.id}
        template={editing}
        onClose={() => {
          setEditingId(null)
          setPendingId(null)
        }}
        switchTo={pendingId}
        onSwitch={(go) => {
          if (go && pendingId) setEditingId(pendingId)
          setPendingId(null)
        }}
      />
    )
  }

  const rowMenu = (t: TextTemplate): MenuItemSpec[] => [
    { label: tr('Edit template'), onSelect: () => setEditingId(t.id) },
    { label: tr('Duplicate'), onSelect: () => void duplicate(t) },
    { label: tr('Export'), onSelect: () => void exportIds([t.id]) },
    { sep: true },
    { label: tr('Delete'), danger: true, onSelect: () => setDeleting(t) }
  ]

  return (
    <>
      <PageHead
        id="templates"
        actions={
          <>
            <Button onClick={() => void exportIds(templates.map((t) => t.id))}>
              {tr('Export all')}
            </Button>
            <Button
              variant={checked.length ? 'default' : 'subtle'}
              disabled={checked.length === 0}
              onClick={() => void exportIds(checked)}
            >
              {tr('Export selected')}
            </Button>
            <Button onClick={() => void importTemplates()} disabled={busy}>
              {busy ? <Spinner /> : null}
              {tr('Import')}
            </Button>
            <Button variant="primary" onClick={() => void create()}>
              {tr('+ Add template')}
            </Button>
          </>
        }
      />
      <Stack>
        <Card title={tr('Templates')}>
          {templates.length === 0 ? (
            <div style={{ padding: '16px 20px' }}>
              <Empty dashed>
                {tr('No templates yet')}
                <Button variant="primary" size="sm" onClick={() => void create()}>
                  {tr('+ Add template')}
                </Button>
              </Empty>
            </div>
          ) : (
            templates.map((t) => (
              <div
                key={t.id}
                className={c.tplRow}
                title={tr('Right-click for options')}
                onContextMenu={(e) => openAt(e, rowMenu(t))}
              >
                <input
                  type="checkbox"
                  checked={checked.includes(t.id)}
                  aria-label={tr('Select {name}', { name: t.name })}
                  title={tr('Select {name} for export', { name: t.name })}
                  onChange={(e) =>
                    setChecked((prev) => (e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id)))
                  }
                />
                <span className={c.tplTile} style={{ background: t.color }} aria-hidden>
                  {t.glyph || t.initials}
                </span>
                <span className={c.tplName}>{t.name}</span>
                <span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>{PROCESSING.find((p) => p.value === t.processing)?.label ?? t.processing}</span>
                <Button size="sm" variant="subtle" onClick={() => setEditingId(t.id)}>
                  {tr('Edit')}
                </Button>
                <Button
                  size="sm"
                  icon
                  variant="subtle"
                  onClick={() => setDeleting(t)}
                  title={tr('Delete {name}', { name: t.name })}
                  aria-label={tr('Delete {name}', { name: t.name })}
                >
                  ×
                </Button>
              </div>
            ))
          )}
        </Card>
      </Stack>

      <ConfirmDialog
        open={deleting !== null}
        title={tr('Delete “{name}”?', { name: deleting?.name ?? '' })}
        danger
        confirmLabel={tr('Delete')}
        onConfirm={() => {
          if (deleting) {
            void deleteTemplate(deleting.id)
            setChecked((prev) => prev.filter((x) => x !== deleting.id))
          }
        }}
        onClose={() => setDeleting(null)}
      />

      {menu}
    </>
  )
}
