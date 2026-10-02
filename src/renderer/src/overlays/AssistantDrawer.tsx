/**
 * The AI assistant drawer.
 *
 * Opens on Shift+A (or the header's Assistant tab) beside whatever screen the
 * operator is on, so a question never costs them their place in the service.
 * The assistant can do what the operator can do through the app; the drawer
 * shows its work as it goes (a step line while it runs, a log of what it did
 * under each reply, each line opening what it made), asks before anything is
 * deleted or put on the screens unasked (a Confirm/Cancel card), takes files
 * (the paperclip, or dropped onto the drawer), and can be stopped.
 */
import React, { useEffect, useRef, useState } from 'react'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { effectiveAiProvider } from '@/hooks/useAiProvider'
import { useStore, type AssistantMessage } from '@/store'
import { CLOUD_AI_LIVE } from '@shared/cloud'
import type { AssistantAttachment } from '@shared/types'
import { useLocalPanelSizes } from '@/components/layout/Panels'
import { Button, Dot, Spinner, Textarea, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { openAssistantTarget } from './assistant/windowActions'
import s from './assistant/assistant.module.css'
import { keyLabel } from '@/lib/chord'

const MIN_WIDTH = 320
const MAX_WIDTH = 720
const DEFAULT_WIDTH = 380

const CHIPS = ['Make a prop with our logo', 'Create a schedule for Sunday', 'Start a 5-minute countdown']

/** What the paperclip offers: media, presentations and documents. */
const ACCEPT = [
  'image/*',
  'video/*',
  'audio/*',
  '.pptx,.ppt,.ppsx,.pps,.key,.pro,.pro6',
  '.txt,.md,.pdf,.docx,.doc,.rtf,.csv,.json,.xml,.srt,.lrc,.chordpro',
  '.asitem,.assvc,.astheme,.astpl,.assched,.aslayout,.asbak,.asbible'
].join(',')

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

const kindLabel = (a: AssistantAttachment): string =>
  a.kind === 'image' && a.width ? `${a.width}×${a.height}` : a.kind === 'video' && a.duration ? `${Math.round(a.duration)} s` : a.kind

const AttachmentChip: React.FC<{ a: AssistantAttachment; onRemove?: () => void }> = ({ a, onRemove }) => (
  <span className={cx(s.attachment, a.error && s.attachmentError)} title={a.error ?? a.name}>
    {a.thumb ? <img className={s.attachmentThumb} src={a.thumb} alt="" /> : null}
    <span className={s.attachmentName}>{a.name}</span>
    <span className={s.attachmentKind}>{a.error ? 'Not attached' : kindLabel(a)}</span>
    {onRemove ? (
      <button type="button" className={s.attachmentRemove} aria-label={`Remove ${a.name}`} onClick={onRemove}>
        ×
      </button>
    ) : null}
  </span>
)

const ConfirmCard: React.FC<{ m: AssistantMessage; disabled: boolean; onAnswer: (yes: boolean) => void }> = ({ m, disabled, onAnswer }) => {
  const card = m.confirm
  if (!card) return null
  const danger = card.items.some((i) => i.risk === 'destructive')
  return (
    <div className={s.confirm} role="group" aria-label="Confirm">
      <ul className={s.confirmList}>
        {card.items.map((item, i) => (
          <li key={`${item.action}-${i}`}>{item.summary}</li>
        ))}
      </ul>
      {card.answer ? (
        <span className={s.confirmAnswer}>{card.answer === 'yes' ? 'Confirmed' : 'Cancelled'}</span>
      ) : (
        <span className={s.confirmButtons}>
          <Button size="sm" variant={danger ? 'danger' : 'primary'} disabled={disabled} onClick={() => onAnswer(true)}>
            Confirm
          </Button>
          <Button size="sm" disabled={disabled} onClick={() => onAnswer(false)}>
            Cancel
          </Button>
        </span>
      )}
    </div>
  )
}

export const AssistantDrawer: React.FC = () => {
  const open = useStore((st) => st.assistantOpen)
  const messages = useStore((st) => st.assistantMessages)
  const busy = useStore((st) => st.assistantBusy)
  const progress = useStore((st) => st.assistantProgress)
  const attachments = useStore((st) => st.assistantAttachments)
  const providers = useStore((st) => st.aiProviders)
  const assistantEnabled = useStore((st) => st.settings?.ai.assistantEnabled)
  const defaultProvider = useStore((st) => st.settings?.ai.defaultProvider)
  const patchSettings = useStore((st) => st.patchSettings)
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const sendAssistant = useStore((st) => st.sendAssistant)
  const answerAssistant = useStore((st) => st.answerAssistant)
  const stopAssistant = useStore((st) => st.stopAssistant)
  const attachToAssistant = useStore((st) => st.attachToAssistant)
  const removeAttachment = useStore((st) => st.removeAssistantAttachment)
  const assistantGate = useAiEntitlement()
  const clearAssistant = useStore((st) => st.clearAssistant)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const refreshProviders = useStore((st) => st.refreshProviders)
  const signedIn = useStore((st) => st.account.signedIn)

  const toast = useToast()
  const { menu, openUnder } = useMenu()

  const [draft, setDraft] = useState('')
  const [probed, setProbed] = useState(false)
  const [resizing, setResizing] = useState(false)
  const [width, setWidth] = useState(DEFAULT_WIDTH)
  const [dragging, setDragging] = useState(false)
  const [attaching, setAttaching] = useState(false)

  const widthRef = useRef(width)
  widthRef.current = width
  const adopted = useRef(false)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)

  const { initialSizes, onSizes } = useLocalPanelSizes('assistant', panels, savePanelSizes, ['drawer'])
  const storedWidth = initialSizes.drawer

  /* Adopt the persisted width once settings have loaded. */
  useEffect(() => {
    if (adopted.current || typeof storedWidth !== 'number' || storedWidth <= 0) return
    adopted.current = true
    setWidth(clamp(storedWidth, MIN_WIDTH, MAX_WIDTH))
  }, [storedWidth])

  /* Drag the left edge to resize; the width is saved when the drag ends. */
  useEffect(() => {
    if (!resizing) return undefined
    const move = (e: PointerEvent): void => setWidth(clamp(window.innerWidth - e.clientX, MIN_WIDTH, MAX_WIDTH))
    const end = (): void => {
      setResizing(false)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      onSizes({ drawer: widthRef.current })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [resizing, onSizes])

  /* Re-check the AI providers each time the drawer opens. */
  useEffect(() => {
    if (!open) return undefined
    let alive = true
    void refreshProviders().finally(() => {
      if (alive) setProbed(true)
    })
    return () => {
      alive = false
    }
  }, [open, refreshProviders])

  /* Newest message always in view. */
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, busy, open, progress])

  /* Focus the composer on open, and let it grow with the draft. */
  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${clamp(el.scrollHeight, 36, 132)}px`
  }, [draft, open])

  const send = (text: string): void => {
    const value = text.trim()
    if (!value || busy || attaching) return
    // Only our hosted tier is gated. A church on its own key pays its own
    // bill, and `useAiEntitlement` returns allowed for it.
    if (!assistantGate.allowed) return
    setDraft('')
    void sendAssistant(value)
  }

  const attachFiles = async (files: FileList | File[]): Promise<void> => {
    const list = Array.from(files)
    const paths = list.map((f) => window.autosermon.pathForFile(f)).filter(Boolean)
    if (paths.length < list.length) toast.push('warn', 'Only files saved on this computer can be attached.')
    if (!paths.length) return
    setAttaching(true)
    try {
      await attachToAssistant(paths)
    } catch (err) {
      toast.push('error', `Could not attach that. ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setAttaching(false)
    }
  }

  const transcript = (): string =>
    messages
      .map((m) => {
        const lines = [`${m.role === 'user' ? 'You' : 'Assistant'}: ${m.text}`]
        for (const entry of m.log ?? []) lines.push(`  - ${entry.summary}`)
        return lines.join('\n')
      })
      .join('\n\n')

  const copyTranscript = async (): Promise<void> => {
    try {
      await window.autosermon['system:clipboardWrite'](transcript())
      toast.push('success', 'Transcript copied')
    } catch (err) {
      toast.push('error', `Could not copy the transcript. ${err instanceof Error ? err.message : ''}`.trim())
    }
  }

  const openAiSettings = (): void => {
    setOverlay({ assistantOpen: false })
    setSettingsPage('ai')
  }

  const overflowItems: MenuItemSpec[] = [
    { label: 'Copy transcript', disabled: messages.length === 0, onSelect: () => void copyTranscript() },
    { label: 'New conversation', disabled: messages.length === 0 || busy, onSelect: clearAssistant },
    { sep: true },
    { label: 'AI providers…', onSelect: openAiSettings }
  ]

  const configured = effectiveAiProvider(providers, defaultProvider) !== null
  const turnedOff = assistantEnabled === false
  const locked = !assistantGate.allowed
  const unconnected = probed && !configured
  const showBanner = turnedOff || locked || unconnected
  const blocked = locked || turnedOff || unconnected

  if (!open) return null

  return (
    <aside
      className={cx(s.drawer, dragging && s.dragging)}
      style={{ width }}
      aria-label="Assistant"
      data-screen-label="Assistant"
      onDragEnter={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files') || blocked) return
        dragDepth.current += 1
        setDragging(true)
      }}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files') || blocked) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragging(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length || blocked) return
        e.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        void attachFiles(e.dataTransfer.files)
      }}
    >
      <div
        className={cx(s.resize, resizing && s.resizeOn)}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the assistant drawer"
        tabIndex={0}
        title="Drag to resize · double-click to reset"
        onPointerDown={(e) => {
          e.preventDefault()
          setResizing(true)
          document.body.style.cursor = 'col-resize'
          document.body.style.userSelect = 'none'
        }}
        onDoubleClick={() => {
          setWidth(DEFAULT_WIDTH)
          onSizes({ drawer: DEFAULT_WIDTH })
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 40 : 10
          const next = e.key === 'ArrowLeft' ? width + step : e.key === 'ArrowRight' ? width - step : e.key === 'Home' ? DEFAULT_WIDTH : null
          if (next === null) return
          e.preventDefault()
          const sized = clamp(next, MIN_WIDTH, MAX_WIDTH)
          setWidth(sized)
          onSizes({ drawer: sized })
        }}
      >
        <span className={s.resizeLine} />
      </div>

      <header className={s.header}>
        <Dot color="var(--accent)" />
        <span className={s.title}>Assistant</span>
        <span className={s.hint}>{keyLabel('Shift+A')}</span>
        <Button size="sm" variant="subtle" icon title="New conversation" aria-label="New conversation" disabled={messages.length === 0 || busy} onClick={clearAssistant}>
          ＋
        </Button>
        <Button size="sm" variant="subtle" icon title="More actions" aria-label="More assistant actions" onClick={(e) => openUnder(e, overflowItems, 220)}>
          ⋯
        </Button>
        <Button size="sm" variant="subtle" icon title="Close assistant" aria-label="Close assistant" onClick={() => setOverlay({ assistantOpen: false })}>
          ×
        </Button>
      </header>

      <div className={s.body} ref={listRef}>
        {messages.length === 0 && (
          <div className={s.intro}>
            <p className={s.introCopy}>Ask for anything you can do in AutoSermon</p>
            {CHIPS.map((c) => (
              <button key={c} type="button" className={s.chip} disabled={busy || blocked} onClick={() => send(c)}>
                {c}
              </button>
            ))}
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={cx(s.row, m.role === 'user' && s.rowUser)}>
            {(m.text || m.pending || m.role === 'user') && (
              <div className={cx(s.bubble, m.role === 'user' && s.bubbleUser)}>
                {m.pending && !m.text ? (
                  <span className={s.pending}>
                    <Spinner />
                    {progress ?? 'Thinking…'}
                  </span>
                ) : (
                  m.text || 'No reply'
                )}
              </div>
            )}
            {m.attachments && m.attachments.length > 0 && (
              <div className={s.attachments}>
                {m.attachments.map((a) => (
                  <AttachmentChip key={a.id} a={a} />
                ))}
              </div>
            )}
            {m.log && m.log.length > 0 && (
              <ul className={s.log} aria-label="What the assistant did">
                {m.log.map((entry, i) => (
                  <li key={`${entry.action}-${i}`} className={cx(s.logEntry, !entry.ok && s.logFailed)}>
                    <Dot color={entry.ok ? 'var(--accent)' : 'var(--danger, #e5484d)'} size={5} />
                    <span className={s.logText}>{entry.summary}</span>
                    {entry.link ? (
                      <button type="button" className={s.logLink} onClick={() => entry.link && openAssistantTarget(entry.link.target)}>
                        {entry.link.label}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {m.pending && m.text && (
              <span className={s.step}>
                <Spinner />
                {progress ?? 'Working…'}
              </span>
            )}
            <ConfirmCard m={m} disabled={busy} onAnswer={(yes) => void answerAssistant(m.id, yes)} />
          </div>
        ))}
      </div>

      {showBanner && (
        <div className={s.banner} role="status">
          <span className={s.bannerBody}>
            {turnedOff ? 'The assistant is turned off' : locked ? assistantGate.message : 'The assistant needs an AI provider'}
            <span>
              {turnedOff ? (
                <Button size="md" onClick={() => void patchSettings({ ai: { assistantEnabled: true } })}>
                  Turn on
                </Button>
              ) : locked ? (
                // Locked only on AutoSermon Cloud: out of credits, or a lapsed plan.
                assistantGate.reason === 'quota' && !assistantGate.needs ? (
                  <Button size="md" onClick={openAiSettings}>
                    AI providers
                  </Button>
                ) : (
                  <Button size="md" onClick={() => void window.autosermon['account:openWorkspace']('billing')}>
                    {assistantGate.needs ? `Upgrade to ${assistantGate.needs.name}` : 'Update billing'}
                  </Button>
                )
              ) : (
                <>
                  {CLOUD_AI_LIVE && !signedIn ? (
                    <Button
                      size="md"
                      onClick={() => {
                        setOverlay({ assistantOpen: false })
                        setSettingsPage('account')
                      }}
                    >
                      Sign in
                    </Button>
                  ) : null}
                  <Button size="md" variant="primary" onClick={openAiSettings}>
                    Set up AI provider
                  </Button>
                </>
              )}
            </span>
          </span>
        </div>
      )}

      {attachments.length > 0 && (
        <div className={s.composerAttachments} aria-label="Attached files">
          {attachments.map((a) => (
            <AttachmentChip key={a.id} a={a} onRemove={() => removeAttachment(a.id)} />
          ))}
        </div>
      )}

      <form
        className={s.composer}
        onSubmit={(e) => {
          e.preventDefault()
          send(draft)
        }}
      >
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={ACCEPT}
          hidden
          aria-label="Attach files"
          onChange={(e) => {
            const files = e.target.files
            if (files?.length) void attachFiles(files)
            e.target.value = ''
          }}
        />
        <Button
          variant="subtle"
          icon
          title="Attach files"
          aria-label="Attach files"
          disabled={busy || blocked || attaching}
          onClick={() => fileRef.current?.click()}
          style={{ height: 36, width: 36 }}
        >
          {attaching ? (
            <Spinner />
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          )}
        </Button>
        <Textarea
          ref={inputRef}
          rows={1}
          className={s.input}
          value={draft}
          placeholder={
            locked ? (assistantGate.reason === 'quota' ? 'No AI credits left' : 'Subscription inactive') : unconnected ? 'Needs an AI provider' : 'Ask anything…'
          }
          aria-label="Message the assistant"
          disabled={busy || blocked}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send(draft)
            }
          }}
        />
        {busy ? (
          <Button title="Stop" aria-label="Stop the assistant" onClick={stopAssistant} style={{ height: 36 }}>
            Stop
          </Button>
        ) : (
          <Button
            type="submit"
            variant="primary"
            title={locked ? assistantGate.message : 'Send (Enter)'}
            disabled={blocked || attaching || draft.trim().length === 0}
            style={{ height: 36 }}
          >
            Send
          </Button>
        )}
      </form>

      {dragging && (
        <div className={s.dropZone} aria-hidden="true">
          Drop to attach
        </div>
      )}

      {menu}
    </aside>
  )
}
