/**
 * Live AI notes for the sidebar.
 *
 * While the sermon is transcribed the assistant distils it into short, quotable
 * notes; each one can be pushed straight to the program output or starred for
 * the follow-up. Off by default, so the panel doubles as the pitch for turning
 * it on.
 */
import React, { useCallback, useState } from 'react'
import type { AiNote, Id } from '@shared/types'
import { useStore } from '@/store'
import { effectiveAiProvider } from '@/hooks/useAiProvider'
import { HELD_BACK, heldBack } from '@/lib/heldNotes'
import { Button, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import s from './service.module.css'
import { keyLabel } from '@/lib/chord'

const NOTE_LABEL: Record<AiNote['type'], string> = {
  point: 'Point',
  quote: 'Quote',
  application: 'Application',
  summary: 'Summary'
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
  const [starred, setStarred] = useState<Set<Id>>(new Set())

  // The provider the notes will actually use: the chosen one, else the first
  // connected one. Unknown until the list is read, and then not warned about.
  const providerReady = providers.length === 0 || effectiveAiProvider(providers, defaultProvider) !== null

  const toggle = useCallback(() => {
    void patchSettings({ bible: { aiNotes: { enabled: !enabled } } })
  }, [enabled, patchSettings])

  const send = useCallback(
    (note: AiNote) => {
      void goLive({ type: 'note', note }, null)
      push('success', 'Note sent to the program output.')
    },
    [goLive, push]
  )

  const star = useCallback((id: Id) => {
    setStarred((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const noteMenu = useCallback(
    (note: AiNote): MenuItemSpec[] => [
      { label: 'Send to output', onSelect: () => send(note) },
      {
        label: 'Copy text',
        right: keyLabel('Mod+C'),
        onSelect: () => {
          void window.autosermon['system:clipboardWrite'](note.text)
          push('info', 'Note copied.')
        }
      },
      { label: starred.has(note.id) ? 'Remove star' : 'Star note', onSelect: () => star(note.id) },
      { sep: true },
      { label: 'Bible & AI settings', onSelect: () => setSettingsPage('bible') }
    ],
    [push, send, setSettingsPage, star, starred]
  )

  return (
    <div className={s.notesTab}>
      <div className={s.sectionHead} style={{ padding: '0 4px' }}>
        <span className="label">AI notes</span>
        <span className={s.pill}>{enabled ? 'On' : 'Off'}</span>
      </div>

      {!enabled ? (
        <div className={s.dashed}>
          <p className={s.dashedText}>Turn the sermon into short notes you can send live</p>
          <Button size="md" onClick={toggle}>
            Enable AI notes
          </Button>
        </div>
      ) : !providerReady ? (
        <div className={s.dashed}>
          <p className={s.dashedText}>AI notes need an AI provider</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button size="md" variant="primary" onClick={() => setSettingsPage('ai')}>
              Set up AI provider
            </Button>
            <Button size="md" variant="subtle" onClick={toggle}>
              Disable
            </Button>
          </div>
        </div>
      ) : notes.length === 0 ? (
        <div className={s.dashed}>
          <p className={s.dashedText}>{listening ? 'Listening…' : 'No notes yet'}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            {!listening && (
              <Button size="md" variant="primary" onClick={() => void toggleTranscription()}>
                Start transcription
              </Button>
            )}
            <Button size="md" variant="subtle" onClick={toggle}>
              Disable AI notes
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className={s.notesList}>
            {notes.map((note) => {
              const isStarred = starred.has(note.id) || note.starred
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
                      <span className={s.noteHeld} title="Not sent to screens automatically">
                        {HELD_BACK}
                      </span>
                    )}
                    <button
                      type="button"
                      className={cx(s.starBtn, isStarred && s.starOn)}
                      title={isStarred ? 'Remove star' : 'Star note'}
                      aria-pressed={isStarred}
                      onClick={() => star(note.id)}
                    >
                      {isStarred ? '★' : '☆'}
                    </button>
                    <span className="spacer" />
                    <Button variant="golive" onClick={() => send(note)}>
                      Send to output
                    </Button>
                  </div>
                </article>
              )
            })}
          </div>
          <Button size="xs" variant="subtle" onClick={toggle}>
            Disable AI notes
          </Button>
        </>
      )}

      {menu}
    </div>
  )
}
