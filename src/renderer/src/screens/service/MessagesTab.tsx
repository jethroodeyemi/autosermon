/**
 * Messages, in the rail pane.
 *
 * The list works like props: a click puts a message up or takes it down, and
 * one that is up is marked the way a live slide is. The pencil opens a
 * message below the list, where its words, its fill-ins, its theme and how
 * it is dismissed are set — and where the values for its fill-ins are typed
 * before it is shown.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Message } from '@shared/types'
import { DISMISS_MAX_SECONDS, messageFields, messageTextLayerId } from '@shared/messages'
import { useStore } from '@/store'
import {
  Button,
  ConfirmDialog,
  PromptDialog,
  Segmented,
  Select,
  Toggle,
  cx,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { SlideViewAuto } from '@/components/slide/SlideView'
import { blankMessage, copyMessage } from '@/lib/overlays'
import { useAssetResolver } from './SlideCard'
import { TransitionSlider } from './TransitionSlider'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** What the list says under a message's name. */
const summary = (m: Message): string => {
  const words = m.text.trim().split(/\s+/).join(' ')
  const when = m.dismiss === 'manual' ? '' : ` · ${m.dismiss}s`
  return (words || 'No text') + when
}

export const MessagesTab: React.FC = () => {
  const messages = useStore((st) => st.messages)
  const program = useStore((st) => st.program)
  const saveMessage = useStore((st) => st.saveMessage)
  const deleteMessage = useStore((st) => st.deleteMessage)
  const clearMessages = useStore((st) => st.clearMessages)
  const messageThemes = useStore((st) => st.messageThemes)
  const { push } = useToast()
  const { menu, openAt } = useMenu()

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<Message | null>(null)
  const [deleting, setDeleting] = useState<Message | null>(null)
  const [filter, setFilter] = useState('')

  const query = filter.trim().toLowerCase()
  const shown = query
    ? messages.filter((m) => m.name.toLowerCase().includes(query) || m.text.toLowerCase().includes(query))
    : messages
  const up = new Set((program.messages ?? []).map((m) => m.id))
  const onWall = program.live && !program.blackout
  const heldWhy = program.blackout ? 'blacked out' : 'the output is off'
  const selected = messages.find((m) => m.id === selectedId) ?? null

  // With the values typed for it last time, which main keeps on the message.
  const toggle = async (message: Message): Promise<void> => {
    try {
      await window.autosermon['program:toggleMessage'](message.id)
    } catch (err) {
      push('error', `Could not show “${message.name}”. ${errorText(err)}`)
    }
  }

  const create = async (): Promise<void> => {
    try {
      const saved = await saveMessage(blankMessage(messageThemes[0]?.id ?? null))
      setSelectedId(saved.id)
    } catch (err) {
      push('error', `Could not make a message. ${errorText(err)}`)
    }
  }

  const menuFor = (message: Message): MenuItemSpec[] => [
    { label: up.has(message.id) ? 'Hide' : 'Show', onSelect: () => void toggle(message) },
    { label: 'Edit', onSelect: () => setSelectedId(message.id) },
    {
      label: 'Duplicate',
      onSelect: () =>
        void saveMessage(copyMessage(message)).catch((err: unknown) =>
          push('error', `Could not duplicate. ${errorText(err)}`)
        )
    },
    { label: 'Rename', onSelect: () => setRenaming(message) },
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setDeleting(message) }
  ]

  return (
    <>
      <div className={r.toolbar}>
        <input
          className={r.filter}
          placeholder="Filter"
          aria-label="Filter messages"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button type="button" className={r.iconBtn} title="New message" aria-label="New message" onClick={() => void create()}>
          +
        </button>
        <button
          type="button"
          className={r.iconBtn}
          title="Clear messages"
          disabled={up.size === 0}
          onClick={() => void clearMessages()}
        >
          Clear
        </button>
      </div>

      <div className={r.body}>
        {shown.length === 0 ? (
          <p className={r.empty}>{messages.length === 0 ? 'No messages yet' : `No messages match “${filter.trim()}”`}</p>
        ) : (
          <div className={r.list}>
            {shown.map((message) => {
              const isUp = up.has(message.id)
              const live = isUp && onWall
              const held = isUp && !onWall
              return (
                <div
                  key={message.id}
                  role="button"
                  tabIndex={0}
                  className={cx(r.row, live && r.live, held && r.held, selectedId === message.id && r.rowSelected)}
                  data-message-row={message.id}
                  data-message-live={live || undefined}
                  data-message-held={held || undefined}
                  aria-pressed={isUp}
                  title={held ? `${message.name} · up, but ${heldWhy}` : message.name}
                  onClick={() => void toggle(message)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      void toggle(message)
                    }
                  }}
                  onContextMenu={(e) => openAt(e, menuFor(message))}
                >
                  <span className={r.rowText}>
                    <span className={r.rowName}>{message.name}</span>
                    <span className={r.rowSub}>{summary(message)}</span>
                  </span>
                  <button
                    type="button"
                    className={r.rowEdit}
                    title="Edit"
                    aria-label={`Edit ${message.name}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setSelectedId(selectedId === message.id ? null : message.id)
                    }}
                  >
                    ✎
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {selected && <MessageDetail key={selected.id} message={selected} up={up.has(selected.id)} />}
      </div>

      <div className={r.footer}>
        <TransitionSlider />
      </div>

      {menu}

      <PromptDialog
        open={renaming !== null}
        title="Rename message"
        label="Name"
        defaultValue={renaming?.name ?? ''}
        confirmLabel="Rename"
        onSubmit={(name) => {
          const target = renaming
          if (target && name.trim()) void saveMessage({ ...target, name: name.trim() })
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="If it is up, it comes off the screens."
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          if (!deleting) return
          if (selectedId === deleting.id) setSelectedId(null)
          void deleteMessage(deleting.id)
        }}
        onClose={() => setDeleting(null)}
      />
    </>
  )
}

/** One message, open for editing and for showing with its fill-ins. */
const MessageDetail: React.FC<{ message: Message; up: boolean }> = ({ message, up }) => {
  const saveMessage = useStore((st) => st.saveMessage)
  const messageThemes = useStore((st) => st.messageThemes)
  const resolveAsset = useAssetResolver()
  const { push } = useToast()
  const { menu, openUnder } = useMenu()
  const textRef = useRef<HTMLTextAreaElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  // Opened below the list, which in a short pane is out of sight: brought into view.
  useEffect(() => {
    boxRef.current?.scrollIntoView({ block: 'nearest' })
  }, [])

  const [name, setName] = useState(message.name)
  const [text, setText] = useState(message.text)
  const [seconds, setSeconds] = useState(String(message.dismiss === 'manual' ? 30 : message.dismiss))
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...message.values }))
  const [askingField, setAskingField] = useState(false)

  // A save from elsewhere (a rename from the menu) reaches the fields not being typed in.
  useEffect(() => setName(message.name), [message.name])
  useEffect(() => setText(message.text), [message.text])

  const fields = useMemo(() => messageFields(text), [text])
  const theme = messageThemes.find((t) => t.id === message.themeId) ?? messageThemes[0] ?? null

  const save = (patch: Partial<Message>): void => {
    void saveMessage({ ...message, ...patch }).catch((err: unknown) => push('error', `Could not save. ${errorText(err)}`))
  }

  /** Puts a fill-in where the caret is, and saves. */
  const insert = (token: string): void => {
    const el = textRef.current
    const at = el ? el.selectionStart : text.length
    const end = el ? el.selectionEnd : text.length
    const next = `${text.slice(0, at)}${token}${text.slice(end)}`
    setText(next)
    save({ text: next })
    window.setTimeout(() => {
      el?.focus()
      el?.setSelectionRange(at + token.length, at + token.length)
    }, 0)
  }

  const show = async (): Promise<void> => {
    // The words as they stand, saved first, so what goes up is what is typed.
    if (text !== message.text) await saveMessage({ ...message, text }).catch(() => undefined)
    try {
      await window.autosermon['program:showMessage'](message.id, values)
    } catch (err) {
      push('error', `Could not show “${message.name}”. ${errorText(err)}`)
    }
  }

  const commitSeconds = (): void => {
    const n = Math.min(DISMISS_MAX_SECONDS, Math.max(1, Math.round(Number(seconds) || 0)))
    setSeconds(String(n))
    if (message.dismiss !== 'manual' && message.dismiss !== n) save({ dismiss: n })
  }

  return (
    <div className={r.detail} data-message-detail={message.id} ref={boxRef}>
      <label className={r.field}>
        Name
        <input
          className={r.filter}
          value={name}
          aria-label="Message name"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            const next = name.trim()
            if (next && next !== message.name) save({ name: next })
            else setName(message.name)
          }}
        />
      </label>

      <label className={r.field}>
        <span className={r.inline} style={{ justifyContent: 'space-between' }}>
          Text
          <button
            type="button"
            className={r.iconBtn}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) =>
              openUnder(
                e,
                [
                  { label: 'Timer', right: '{Timer}', onSelect: () => insert('{Timer}') },
                  { label: 'Clock', right: '{Clock}', onSelect: () => insert('{Clock}') },
                  { label: 'Fill-in…', onSelect: () => setAskingField(true) }
                ],
                180
              )
            }
          >
            Add token
          </button>
        </span>
        <textarea
          ref={textRef}
          className={r.textarea}
          value={text}
          aria-label="Message text"
          placeholder="What the message says"
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (text !== message.text) save({ text })
          }}
        />
      </label>

      {fields.map((field) => (
        <label key={field} className={r.field}>
          {field}
          <input
            className={r.filter}
            value={values[field] ?? ''}
            aria-label={field}
            onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))}
          />
        </label>
      ))}

      <label className={r.field}>
        Theme
        <Select
          value={theme?.id ?? ''}
          aria-label="Theme"
          disabled={messageThemes.length === 0}
          onChange={(e) => save({ themeId: e.target.value || null })}
          options={
            messageThemes.length
              ? messageThemes.map((t) => ({ value: t.id, label: t.name }))
              : [{ value: '', label: 'No message themes' }]
          }
        />
      </label>
      {theme && (
        <span className={r.preview}>
          <SlideViewAuto transparency
            slide={theme.slide}
            resolveAsset={resolveAsset}
            message={{ layerId: messageTextLayerId(theme.slide, theme.textLayerId), text, values }}
          />
        </span>
      )}

      <div className={r.field}>
        Dismiss
        <span className={r.inline}>
          <Segmented
            size="xs"
            value={message.dismiss === 'manual' ? 'manual' : 'timed'}
            onChange={(v) =>
              save({
                dismiss:
                  v === 'manual'
                    ? 'manual'
                    : Math.min(DISMISS_MAX_SECONDS, Math.max(1, Math.round(Number(seconds) || 30)))
              })
            }
            options={[
              { value: 'manual', label: 'Manually' },
              { value: 'timed', label: 'After' }
            ]}
          />
          <input
            className={r.seconds}
            inputMode="numeric"
            aria-label="Seconds"
            disabled={message.dismiss === 'manual'}
            value={seconds}
            onChange={(e) => setSeconds(e.target.value.replace(/[^0-9]/g, ''))}
            onBlur={commitSeconds}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitSeconds()
            }}
          />
          <span>s</span>
        </span>
      </div>

      {/* Listed at /messages on the LAN, behind the remote PIN, for the nursery or the welcome desk. */}
      <div className={r.inline} style={{ justifyContent: 'space-between', gap: 10 }}>
        <span className={r.field}>
          Phone page
          <span className={r.hint}>Staff can show it from a phone</span>
        </span>
        <Toggle
          checked={message.phonePage === true}
          aria-label="Phone page"
          onChange={(on) => save({ phonePage: on })}
        />
      </div>

      <div className={r.inline} style={{ justifyContent: 'flex-end' }}>
        {up ? (
          <>
            <Button size="sm" onClick={() => void show()}>
              Update
            </Button>
            <Button
              size="sm"
              onClick={() =>
                void window.autosermon['program:hideMessage'](message.id).catch((err: unknown) =>
                  push('error', errorText(err))
                )
              }
            >
              Hide
            </Button>
          </>
        ) : (
          <Button size="sm" variant="primary" onClick={() => void show()}>
            Show
          </Button>
        )}
      </div>

      {menu}

      <PromptDialog
        open={askingField}
        title="Add a fill-in"
        label="Name"
        placeholder="Child"
        confirmLabel="Add"
        onSubmit={(value) => {
          // What a fill-in may be called: see the tokeniser in shared/messages.ts.
          const clean = value
            .replace(/[^A-Za-z0-9 _-]/g, '')
            .replace(/^[^A-Za-z0-9]+/, '')
            .trim()
            .slice(0, 32)
          if (clean) insert(`{${clean}}`)
        }}
        onClose={() => setAskingField(false)}
      />
    </div>
  )
}
