/**
 * Recovered drafts: unsaved editor changes kept from before, offered back.
 *
 * An editor keeps its unsaved draft on disk as it changes (SlideEditor, main
 * services/app.ts), so a crash or a power cut in the middle of an edit loses
 * nothing. The next start lists what was kept: Open takes the operator into
 * the editor with the changes restored, Discard lets one go. Later leaves
 * them, and each is offered again under the editor's header when its
 * document is opened. A draft whose item, theme or prop has since been
 * deleted is let go without asking.
 */
import React, { useEffect, useRef, useState } from 'react'
import { useStore } from '@/store'
import { Button, Modal } from '@/components/ui'
import type { EditorDraftRecord, ItemKind } from '@shared/types'
import s from './overlays.module.css'

const ITEM_KIND: Record<ItemKind, string> = {
  song: 'Song',
  presentation: 'Presentation',
  scripture: 'Scripture',
  media: 'Media',
  assets: 'Assets'
}

const when = (at: number): string => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

export const DraftRecoveryModal: React.FC = () => {
  const ready = useStore((st) => st.ready)
  const open = useStore((st) => st.draftRecoveryOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const [drafts, setDrafts] = useState<EditorDraftRecord[]>([])
  const checked = useRef(false)

  /** What a draft is of, from the library as it is now; null when that is gone. */
  const kindOf = (d: EditorDraftRecord): string | null => {
    const st = useStore.getState()
    if (d.kind === 'item') {
      const item = st.items.find((i) => i.id === d.id)
      return item ? ITEM_KIND[item.kind] : null
    }
    if (d.kind === 'theme') return st.themes.some((t) => t.id === d.id) ? 'Theme' : null
    if (d.kind === 'prop') return st.props.some((p) => p.id === d.id) ? 'Prop' : null
    return st.messageThemes.some((t) => t.id === d.id) ? 'Message theme' : null
  }

  /** The drafts still worth offering; the ones whose document is gone are let go. */
  const load = async (): Promise<EditorDraftRecord[]> => {
    const all = await window.autosermon['editor:drafts']().catch(() => [] as EditorDraftRecord[])
    const live = all.filter((d) => kindOf(d) !== null)
    for (const d of all) {
      if (!live.includes(d)) void window.autosermon['editor:dropDraft'](d.key).catch(() => undefined)
    }
    setDrafts(live)
    return live
  }

  // Once the library is in, the first time: opened only when something was kept.
  useEffect(() => {
    if (!ready || checked.current) return
    checked.current = true
    void load().then((live) => {
      if (live.length > 0) setOverlay({ draftRecoveryOpen: true })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  // Opened from elsewhere (the assistant): the list as it is now.
  useEffect(() => {
    if (open && checked.current) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const close = (): void => setOverlay({ draftRecoveryOpen: false })

  const reopen = (d: EditorDraftRecord): void => {
    const st = useStore.getState()
    close()
    // The editor restores it as it opens (SlideEditor's draft recovery).
    setOverlay({ recoverDraftKey: d.key })
    if (d.kind === 'item') st.openEditor(d.id)
    else if (d.kind === 'theme') st.openThemeEditor(d.id)
    else st.openOverlayEditor(d.kind, d.id)
  }

  const discard = async (keys: string[]): Promise<void> => {
    await Promise.all(keys.map((k) => window.autosermon['editor:dropDraft'](k).catch(() => undefined)))
    const left = drafts.filter((d) => !keys.includes(d.key))
    setDrafts(left)
    if (left.length === 0) close()
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Recovered changes"
      sub="Changes that were not saved before AutoSermon closed"
      width={520}
      footer={
        <>
          {drafts.length > 1 && (
            <Button variant="danger" onClick={() => void discard(drafts.map((d) => d.key))}>
              Discard all
            </Button>
          )}
          <div className="spacer" />
          <Button onClick={close}>{drafts.length > 0 ? 'Later' : 'Close'}</Button>
        </>
      }
    >
      {drafts.length === 0 ? (
        <p className={s.recoverEmpty}>No unsaved changes were kept.</p>
      ) : (
        <ul className={s.recoverList} aria-label="Recovered changes">
          {drafts.map((d) => (
            <li key={d.key} className={s.recoverRow} data-draft={d.key}>
              <div className={s.recoverWhat}>
                <span className={s.recoverName}>{d.name}</span>
                <span className={s.recoverMeta}>
                  {kindOf(d)} · {when(d.at)}
                </span>
              </div>
              <Button size="sm" onClick={() => void discard([d.key])} aria-label={`Discard ${d.name}`}>
                Discard
              </Button>
              <Button size="sm" variant="primary" onClick={() => reopen(d)} aria-label={`Open ${d.name}`}>
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
