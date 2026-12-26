/**
 * Live AI notes for the sidebar.
 *
 * While the sermon is transcribed the assistant distils it into short, quotable
 * notes; each one can be pushed straight to the program output or starred for
 * the follow-up. Off by default, so the panel doubles as the pitch for turning
 * it on.
 */
import { tr } from '@shared/i18n'
import React, { useCallback } from 'react'
import type { AiNote, Id } from '@shared/types'
import { useStore } from '@/store'
import { effectiveAiProvider } from '@/hooks/useAiProvider'
import { heldBackLabel, heldBack } from '@/lib/heldNotes'
import { Button, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import s from './service.module.css'

const NOTE_LABEL: Record<AiNote['type'], string> = {
  get point() { return tr('Point') },
  get quote() { return tr('Quote') },
  get application() { return tr('Application') },
  get summary() { return tr('Summary') }
}

export const AiNotesPanel: React.FC = () => {
  const notes = useStore((st) => st.aiNotes)
  const enabled = useStore((st) => st.settings?.bible.aiNotes.enabled ?? false)
  const providers = useStore((st) => st.aiProviders)
  const defaultProvider = useStore((st) => st.settings?.ai.defaultProvider)
  const listening = useStore((st) => st.transcription.state === 'listening')
  const patchSettings = useStore((st) => st.patchSettings)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const goLive = useStore((st) => st.goLive)
  const toggleTranscription = useStore((st) => st.toggleTranscription)

  const { menu, openAt } = useMenu()
  const { push } = useToast()

  // The provider the notes will actually use: the chosen one, else the first
  // connected one. Unknown until the list is read, and then not warned about.
  const providerReady = providers.length === 0 || effectiveAiProvider(providers, defaultProvider) !== null

  const toggle = useCallback(() => {
    void patchSettings({ bible: { aiNotes: { enabled: !enabled } } })
  }, [enabled, patchSettings])

  const send = useCallback(
    async (note: AiNote) => {
      try {
        await goLive({ type: 'note', note }, null)
        push('success', tr('Note sent to the output.'))
      } catch (err) {
        push('error', tr('Could not send the note to the output. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [goLive, push]
  )

  /*
   * Starred on the note itself, in the store — the same field the Bible
   * screen's Detected panel reads and writes — not in state local to this
   * panel. Local state lost the star the moment the sidebar switched tabs,
   * and the assistant, which reads `aiNotes` from the store, never saw it
   * starred at all.
   */
  const star = useCallback((id: Id) => {
    useStore.setState((st) => ({
      aiNotes: st.aiNotes.map((n) => (n.id === id ? { ...n, starred: !n.starred } : n))
    }))
  }, [])

  const copyText = useCallback(
    async (text: string) => {
      try {
        await window.autosermon['system:clipboardWrite'](text)
        push('success', tr('Note copied.'))
      } catch {
        push('error', tr('Could not write to the clipboard.'))
      }
    },
    [push]
  )

  const noteMenu = useCallback(
    (note: AiNote): MenuItemSpec[] => [
      { label: tr('Send to output'), onSelect: () => void send(note) },
      // No shortcut beside it: a note card takes no keys, so Ctrl+C would copy nothing.
      { label: tr('Copy text'), onSelect: () => void copyText(note.text) },
      { label: note.starred ? tr('Remove star') : tr('Star note'), onSelect: () => star(note.id) },
      { sep: true },
      { label: tr('Bible & AI settings'), onSelect: () => setSettingsPage('bible') }
    ],
    [copyText, send, setSettingsPage, star]
  )

  return (
    <div className={s.notesTab}>
      <div className={s.sectionHead} style={{ padding: '0 4px' }}>
        <span className="label">{tr('AI notes')}</span>
        <span className={s.pill}>{enabled ? tr('On') : tr('Off')}</span>
      </div>

      {!enabled ? (
        <div className={s.dashed}>
          <p className={s.dashedText}>{tr('Notes from the sermon to send live')}</p>
          <Button size="md" onClick={toggle}>
            {tr('Enable AI notes')}
          </Button>
        </div>
      ) : !providerReady ? (
        <div className={s.dashed}>
          <p className={s.dashedText}>{tr('AI notes need an AI provider')}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button size="md" variant="primary" onClick={() => setSettingsPage('ai')}>
              {tr('Set up AI provider')}
            </Button>
            <Button size="md" variant="subtle" onClick={toggle}>
              {tr('Disable')}
            </Button>
          </div>
        </div>
      ) : notes.length === 0 ? (
        <div className={s.dashed}>
          <p className={s.dashedText}>{listening ? tr('Listening…') : tr('No notes yet')}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            {!listening && (
              <Button size="md" variant="primary" onClick={() => void toggleTranscription()}>
                {tr('Start transcription')}
              </Button>
            )}
            <Button size="md" variant="subtle" onClick={toggle}>
              {tr('Disable AI notes')}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className={s.notesList}>
            {notes.map((note) => {
              const isStarred = note.starred
              return (
                <article
                  key={note.id}
                  className={s.noteCard}
                  onContextMenu={(e) => openAt(e, noteMenu(note))}
                >
                  <p className={s.noteText}>{note.text}</p>
                  <div className={s.noteFoot}>
                    <span className={s.noteType}>{NOTE_LABEL[note.type]}</span>
                    {/*
                      Send to output is one click, and every note here offered
                      it identically — including the ones the app has already
                      refused to send itself.
                    */}
                    {heldBack(note) && (
                      <span className={s.noteHeld} title={tr('Not sent to screens automatically')}>
                        {heldBackLabel()}
                      </span>
                    )}
                    <button
                      type="button"
                      className={cx(s.starBtn, isStarred && s.starOn)}
                      title={isStarred ? tr('Remove star') : tr('Star note')}
                      aria-label={isStarred ? tr('Remove star') : tr('Star note')}
                      aria-pressed={isStarred}
                      onClick={() => star(note.id)}
                    >
                      {isStarred ? '★' : '☆'}
                    </button>
                    <span className="spacer" />
                    <Button variant="golive" onClick={() => void send(note)}>
                      {tr('Send to output')}
                    </Button>
                  </div>
                </article>
              )
            })}
          </div>
          <Button size="xs" variant="subtle" onClick={toggle}>
            {tr('Disable AI notes')}
          </Button>
        </>
      )}

      {menu}
    </div>
  )
}
