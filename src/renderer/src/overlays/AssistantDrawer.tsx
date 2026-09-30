/**
 * The AI assistant drawer.
 *
 * Opens on Shift+A (or the header's Assistant tab) beside whatever screen the
 * operator is on, so a question never costs them their place in the service.
 * Sending goes through store.sendAssistant, which runs whatever tool calls come
 * back against the live store — those are surfaced as chips under the reply so
 * the operator can see what the assistant actually did to their service.
 */
import React, { useEffect, useRef, useState } from 'react'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { effectiveAiProvider } from '@/hooks/useAiProvider'
import { useStore } from '@/store'
import { CLOUD_AI_LIVE } from '@shared/cloud'
import { useLocalPanelSizes } from '@/components/layout/Panels'
import { Button, Dot, Spinner, Textarea, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import s from './assistant/assistant.module.css'
import { keyLabel } from '@/lib/chord'

const MIN_WIDTH = 320
const MAX_WIDTH = 720
const DEFAULT_WIDTH = 380

const CHIPS = [
  'Build slides from my sermon notes',
  'Find verses about grace',
  'Create a 5-minute countdown'
]

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

export const AssistantDrawer: React.FC = () => {
  const open = useStore((st) => st.assistantOpen)
  const messages = useStore((st) => st.assistantMessages)
  const busy = useStore((st) => st.assistantBusy)
  const providers = useStore((st) => st.aiProviders)
  const assistantEnabled = useStore((st) => st.settings?.ai.assistantEnabled)
  const defaultProvider = useStore((st) => st.settings?.ai.defaultProvider)
  const patchSettings = useStore((st) => st.patchSettings)
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const sendAssistant = useStore((st) => st.sendAssistant)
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

  const widthRef = useRef(width)
  widthRef.current = width
  const adopted = useRef(false)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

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
    const move = (e: PointerEvent): void =>
      setWidth(clamp(window.innerWidth - e.clientX, MIN_WIDTH, MAX_WIDTH))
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
  }, [messages, busy, open])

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
    if (!value || busy) return
    // Only our hosted tier is gated. A church on its own key pays its own
    // bill, and `useAiEntitlement` returns allowed for it.
    if (!assistantGate.allowed) return
    setDraft('')
    void sendAssistant(value)
  }

  const transcript = (): string =>
    messages.map((m) => `${m.role === 'user' ? 'You' : 'Assistant'}: ${m.text}`).join('\n\n')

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
    {
      label: 'Copy transcript',
      disabled: messages.length === 0,
      onSelect: () => void copyTranscript()
    },
    {
      label: 'New conversation',
      disabled: messages.length === 0,
      onSelect: clearAssistant
    },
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
    <aside className={s.drawer} style={{ width }} aria-label="Assistant" data-screen-label="Assistant">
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
          const next =
            e.key === 'ArrowLeft'
              ? width + step
              : e.key === 'ArrowRight'
                ? width - step
                : e.key === 'Home'
                  ? DEFAULT_WIDTH
                  : null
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
        <Button
          size="sm"
          variant="subtle"
          icon
          title="New conversation"
          aria-label="New conversation"
          disabled={messages.length === 0 || busy}
          onClick={clearAssistant}
        >
          ＋
        </Button>
        <Button
          size="sm"
          variant="subtle"
          icon
          title="More actions"
          aria-label="More assistant actions"
          onClick={(e) => openUnder(e, overflowItems, 220)}
        >
          ⋯
        </Button>
        <Button
          size="sm"
          variant="subtle"
          icon
          title="Close assistant"
          aria-label="Close assistant"
          onClick={() => setOverlay({ assistantOpen: false })}
        >
          ×
        </Button>
      </header>

      <div className={s.body} ref={listRef}>
        {messages.length === 0 && (
          <div className={s.intro}>
            <p className={s.introCopy}>Ask for slides, verses, timers or settings</p>
            {CHIPS.map((c) => (
              <button
                key={c}
                type="button"
                className={s.chip}
                disabled={busy || blocked}
                onClick={() => send(c)}
              >
                {c}
              </button>
            ))}
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={cx(s.row, m.role === 'user' && s.rowUser)}>
            <div className={cx(s.bubble, m.role === 'user' && s.bubbleUser)}>
              {m.pending && !m.text ? (
                <span className={s.pending}>
                  <Spinner />
                  Thinking…
                </span>
              ) : (
                m.text || 'No reply'
              )}
            </div>
            {m.actions && m.actions.length > 0 && (
              <div className={s.actions}>
                {m.actions.map((a, i) => (
                  <span key={`${a.name}-${i}`} className={s.actionChip}>
                    <Dot color="var(--accent)" size={5} />
                    <span>{a.summary}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {showBanner && (
        <div className={s.banner} role="status">
          <span className={s.bannerBody}>
            {turnedOff
              ? 'The assistant is turned off'
              : locked
                ? assistantGate.message
                : 'The assistant needs an AI provider'}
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

      <form
        className={s.composer}
        onSubmit={(e) => {
          e.preventDefault()
          send(draft)
        }}
      >
        <Textarea
          ref={inputRef}
          rows={1}
          className={s.input}
          value={draft}
          placeholder={
            locked
              ? assistantGate.reason === 'quota'
                ? 'No AI credits left'
                : 'Subscription inactive'
              : unconnected
                ? 'Needs an AI provider'
                : 'Ask anything…'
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
        <Button
          type="submit"
          variant="primary"
          title={locked ? assistantGate.message : busy ? 'Waiting for the assistant…' : 'Send (Enter)'}
          disabled={busy || blocked || draft.trim().length === 0}
          style={{ height: 36 }}
        >
          {busy ? <Spinner /> : 'Send'}
        </Button>
      </form>

      {menu}
    </aside>
  )
}
