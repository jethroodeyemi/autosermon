/**
 * Messages, in the rail pane.
 *
 * As ProPresenter's: a click on a message opens it, and only its Show button
 * puts it up, so one opened to be changed is never on the screens by mistake
 * (a click used to show it, and operators did that when they meant to edit).
 * What is in it opens under its row, as a timer's does: the fill-ins to type
 * first, then its words, its theme and how it goes. Show, which is Hide while
 * the message is up, stays in sight above them. One that is up is marked the
 * way a live slide is.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { AppTimer, Id, Message } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { DISMISS_MAX_SECONDS, FIELD_VALUE_MAX, messageFields, messageParts, messageTextLayerId, missingFields, timerToken } from '@shared/messages'
import { overlayMotion } from '@shared/overlay-transition'
import { SESSION_TIMER_ID, timerNamed } from '@shared/timers'
import { folded } from '@shared/words'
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
import { blankMessage, blankMessageTheme, copyMessage } from '@/lib/overlays'
import { useAssetResolver } from './SlideCard'
import { TransitionButton, type TransitionSample } from './TransitionButton'
import { TimerCard } from './TimerCard'
import { isIdOrNone, usePref } from './railPrefs'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Longest message text the library keeps. */
const TEXT_MAX = 2000

/** What a message has to have before it can be shown: its words, or the first empty fill-in. */
type Ask = { id: string; field: string | null; n: number }

/**
 * The message that is open, as it stands: what it still needs before it can
 * go up, judged on the words and fill-ins typed into it, and how it is shown.
 */
interface OpenMessage {
  id: string
  /** Whether the words are empty, and the first fill-in nothing is typed for. */
  missing: () => { empty: boolean; field: string | undefined }
  show: () => Promise<void>
}

/** What the list says under a message's name. */
const summary = (m: Message): string => {
  const words = m.text.trim().split(/\s+/).join(' ')
  const when = m.dismiss === 'manual' ? '' : ` · ${m.dismiss}s`
  return (words || tr('No text')) + when
}

export const MessagesTab: React.FC = () => {
  const messages = useStore((st) => st.messages)
  /*
   * The program, a field at a time: it is replaced at every slide, and the
   * list only cares which messages are up and whether the screens show them.
   * Taken whole, every slide drew the list and the open message's picture
   * again.
   */
  const upIds = useStore(useShallow((st) => (st.program.messages ?? []).map((m) => m.id)))
  const programLive = useStore((st) => st.program.live)
  const programBlackout = useStore((st) => st.program.blackout)
  const saveMessage = useStore((st) => st.saveMessage)
  const deleteMessage = useStore((st) => st.deleteMessage)
  const clearMessages = useStore((st) => st.clearMessages)
  const messageThemes = useStore((st) => st.messageThemes)
  const openOverlayEditor = useStore((st) => st.openOverlayEditor)
  const { push } = useToast()
  const { menu, openAt } = useMenu()

  /** The message that is open: still open when the tab is come back to. */
  const [selectedId, keepSelected] = usePref<Id | null>('autosermon.messages.open', null, isIdOrNone)
  /** Whether it was opened since the tab was, and is to be brought into view. */
  const openedHere = useRef(false)
  const setSelectedId = (id: Id | null): void => {
    openedHere.current = true
    keepSelected(id)
  }
  const [renaming, setRenaming] = useState<Message | null>(null)
  const [deleting, setDeleting] = useState<Message | null>(null)
  const [filter, setFilter] = useState('')
  const [ask, setAsk] = useState<Ask | null>(null)

  const query = folded(filter.trim())
  const shown = query
    ? messages.filter((m) => folded(m.name).includes(query) || folded(m.text).includes(query))
    : messages
  const up = useMemo(() => new Set(upIds), [upIds])
  const onWall = programLive && !programBlackout
  const heldWhy = programBlackout ? tr('hidden while blacked out') : tr('hidden while the audience screens are off')

  const open = useRef<OpenMessage | null>(null)

  /** What the Transition preview plays: the open message or the first, in a theme that has no animations of its own. */
  const sample = useMemo((): TransitionSample => {
    const message = messages.find((m) => m.id === selectedId) ?? messages[0]
    const still = messageThemes.filter((t) => !overlayMotion(t.slide).own)
    const theme = still.find((t) => t.id === message?.themeId) ?? still[0] ?? blankMessageTheme()
    return {
      slide: theme.slide,
      message: { layerId: messageTextLayerId(theme.slide, theme.textLayerId), text: message?.text.trim() || tr('Message'), values: message?.values ?? {} }
    }
  }, [messages, messageThemes, selectedId])
  const someMove = useMemo(() => messageThemes.some((t) => overlayMotion(t.slide).own), [messageThemes])

  /*
   * With the values typed for it last time, which main keeps on the message;
   * or, for the message that is open, with what is typed there now, saved
   * first.
   */
  const toggle = async (message: Message): Promise<void> => {
    /*
     * One with no words, or a fill-in nothing was typed for, opens to be
     * finished instead of going up with a gap in it; main refuses it too.
     */
    if (!up.has(message.id)) {
      const typed = open.current?.id === message.id ? open.current : null
      const { empty, field } = typed
        ? typed.missing()
        : { empty: !message.text.trim(), field: missingFields(message.text, message.values)[0] }
      if (empty || field) {
        setSelectedId(message.id)
        setAsk((a) => ({ id: message.id, field: empty ? null : (field ?? null), n: (a?.n ?? 0) + 1 }))
        return
      }
      if (typed) {
        await typed.show()
        return
      }
    }
    try {
      await window.autosermon['program:toggleMessage'](message.id)
    } catch (err) {
      push('error', tr('Could not show “{name}”. {reason}', { name: message.name, reason: errorText(err) }))
    }
  }

  const create = async (): Promise<void> => {
    try {
      const saved = await saveMessage(blankMessage(messageThemes[0]?.id ?? null))
      setSelectedId(saved.id)
    } catch (err) {
      push('error', tr('Could not create a message. {reason}', { reason: errorText(err) }))
    }
  }

  const menuFor = (message: Message): MenuItemSpec[] => [
    { label: up.has(message.id) ? tr('Hide') : tr('Show'), onSelect: () => void toggle(message) },
    { label: tr('Edit'), onSelect: () => setSelectedId(message.id) },
    (() => {
      // Straight into the editor of the theme this message wears.
      const theme = messageThemes.find((t) => t.id === message.themeId)
      return { label: tr('Edit theme'), disabled: !theme, onSelect: () => theme && openOverlayEditor('messageTheme', theme.id) }
    })(),
    {
      label: tr('Duplicate'),
      onSelect: () =>
        void saveMessage(copyMessage(message, messages)).catch((err: unknown) =>
          push('error', tr('Could not duplicate. {reason}', { reason: errorText(err) }))
        )
    },
    { label: tr('Rename'), onSelect: () => setRenaming(message) },
    { sep: true },
    { label: tr('Delete'), danger: true, onSelect: () => setDeleting(message) }
  ]

  return (
    <>
      <div className={r.toolbar}>
        <input
          className={r.filter}
          placeholder={tr('Filter')}
          aria-label={tr('Filter messages')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <button type="button" className={r.iconBtn} title={tr('New message')} aria-label={tr('New message')} onClick={() => void create()}>
          +
        </button>
        <button
          type="button"
          className={r.iconBtn}
          title={tr('Clear messages')}
          disabled={up.size === 0}
          onClick={() =>
            void clearMessages().catch((err: unknown) => push('error', tr('Could not clear the messages. {reason}', { reason: errorText(err) })))
          }
        >
          {tr('Clear')}
        </button>
      </div>

      <div className={r.body}>
        {shown.length === 0 ? (
          <p className={r.empty}>{messages.length === 0 ? tr('No messages yet') : tr('No messages match “{text}”', { text: filter.trim() })}</p>
        ) : (
          <div className={r.list}>
            {shown.map((message) => {
              const isUp = up.has(message.id)
              const live = isUp && onWall
              const held = isUp && !onWall
              const isOpen = selectedId === message.id
              return (
                <div
                  key={message.id}
                  className={cx(r.messageCard, live && r.live, held && r.held)}
                  data-message-row={message.id}
                  data-message-live={live || undefined}
                  data-message-held={held || undefined}
                >
                  <div className={r.messageHead} onContextMenu={(e) => openAt(e, menuFor(message))}>
                    <button
                      type="button"
                      className={r.messageName}
                      aria-expanded={isOpen}
                      title={held ? `${message.name} · ${heldWhy}` : message.name}
                      onClick={(e) => {
                        // The second click of a double-click leaves it open.
                        if (e.detail < 2) setSelectedId(isOpen ? null : message.id)
                      }}
                    >
                      <Chevron open={isOpen} />
                      <span className={r.rowText}>
                        <span className={r.rowName}>{message.name}</span>
                        <span className={r.rowSub}>{summary(message)}</span>
                      </span>
                    </button>
                    <Button size="xs" aria-label={isUp ? tr('Hide {name}', { name: message.name }) : tr('Show {name}', { name: message.name })} onClick={() => void toggle(message)}>
                      {isUp ? tr('Hide') : tr('Show')}
                    </Button>
                  </div>
                  {isOpen && (
                    <MessageDetail
                      message={message}
                      up={isUp}
                      ask={ask && ask.id === message.id ? ask : null}
                      open={open}
                      reveal={openedHere.current}
                    />
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className={r.footer}>
        <TransitionButton
          layer="messages"
          sample={sample}
          note={someMove ? tr('Themes with animations use their own') : undefined}
        />
      </div>

      {menu}

      <PromptDialog
        open={renaming !== null}
        title={tr('Rename message')}
        label={tr('Name')}
        defaultValue={renaming?.name ?? ''}
        confirmLabel={tr('Rename')}
        onSubmit={(name) => {
          const target = renaming
          if (!target || !name.trim()) return
          // Over the latest copy, so words typed in the open message and not yet saved are not lost.
          const latest = useStore.getState().messages.find((m) => m.id === target.id) ?? target
          void saveMessage({ ...latest, name: name.trim() }).catch((err: unknown) =>
            push('error', tr('Could not rename “{name}”. {reason}', { name: target.name, reason: errorText(err) }))
          )
        }}
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={tr('Delete “{name}”?', { name: deleting?.name ?? '' })}
        confirmLabel={tr('Delete')}
        danger
        onConfirm={() => {
          if (!deleting) return
          const gone = deleting
          if (selectedId === gone.id) setSelectedId(null)
          void deleteMessage(gone.id).catch((err: unknown) =>
            push('error', tr('Could not delete “{name}”. {reason}', { name: gone.name, reason: errorText(err) }))
          )
        }}
        onClose={() => setDeleting(null)}
      />
    </>
  )
}

/**
 * What was last typed in each message's fill-ins, and the values the message
 * held then. Main keeps them once the message is shown; until then they are
 * here, for when the tab is come back to.
 */
const typed = new Map<Id, { over: string; values: Record<string, string> }>()

const Chevron: React.FC<{ open: boolean }> = ({ open }) => (
  <svg className={cx(r.messageArrow, open && r.messageArrowOpen)} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M9 6l6 6-6 6" />
  </svg>
)

/** What is in the message that is open, to change and to fill in before it is shown. */
const MessageDetail: React.FC<{
  message: Message
  up: boolean
  ask: Ask | null
  /** Where the list finds this message as typed, for its Show button. */
  open: React.MutableRefObject<OpenMessage | null>
  /** Opened just now, rather than still open from before the tab was. */
  reveal: boolean
}> = ({ message, up, ask, open, reveal }) => {
  const saveMessage = useStore((st) => st.saveMessage)
  const messageThemes = useStore((st) => st.messageThemes)
  const timers = useStore((st) => st.timers)
  /** The values it is on the screens with, while it is up. */
  const upWith = useStore(useShallow((st) => (st.program.messages ?? []).find((m) => m.id === message.id)?.values))
  const resolveAsset = useAssetResolver()
  const { push } = useToast()
  const { menu, openUnder } = useMenu()
  const textRef = useRef<HTMLTextAreaElement>(null)
  const textId = useId()
  const boxRef = useRef<HTMLDivElement>(null)

  // Opened from its row, in a pane that may be too short for it: brought into view from the row down.
  useEffect(() => {
    if (reveal) boxRef.current?.parentElement?.scrollIntoView({ block: 'nearest' })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const [name, setName] = useState(message.name)
  const [text, setText] = useState(message.text)
  const [seconds, setSeconds] = useState(String(message.dismiss === 'manual' ? 30 : message.dismiss))
  const storedValues = JSON.stringify(message.values)
  const [values, setValues] = useState<Record<string, string>>(() => {
    const kept = typed.get(message.id)
    return kept?.over === storedValues ? kept.values : { ...message.values }
  })
  const [askingField, setAskingField] = useState(false)

  /*
   * A save from elsewhere — a rename from the menu, the phone page or the
   * assistant remembering other values, another desk changing the time —
   * reaches the fields, which were only read when the message was opened.
   */
  useEffect(() => setName(message.name), [message.name])
  useEffect(() => setText(message.text), [message.text])
  /** What Show last sent: main keeps it on the message and the save comes back, which must not undo what was typed since. */
  const sent = useRef<Record<string, string> | null>(null)
  const taken = useRef(storedValues)
  useEffect(() => {
    // As it was when the message was opened: nothing new to take, and what was typed stays.
    if (taken.current === storedValues) return
    taken.current = storedValues
    const kept = Object.entries(message.values)
    if (sent.current && kept.length > 0 && kept.every(([k, v]) => sent.current?.[k] === v)) return
    setValues({ ...message.values })
  }, [storedValues]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (message.dismiss !== 'manual') setSeconds(String(message.dismiss))
  }, [message.dismiss])

  const fields = useMemo(() => messageFields(text), [text])
  /** Up, and typed over since: what is on the screens is not what is here. */
  const typedOver = up && upWith !== undefined && fields.some((f) => (values[f] ?? '') !== (upWith[f] ?? ''))
  /** The timers the words show ({Timer}, {Timer: Welcome}), each once. */
  const shownTimers = useMemo(() => {
    const shown = messageParts(text).flatMap((p) =>
      p.kind === 'live' && p.token === 'timer' ? [p.timer ? timerNamed(timers, p.timer) : timers.find((t) => t.id === SESSION_TIMER_ID)] : []
    )
    return [...new Set(shown)].filter((t): t is AppTimer => t !== undefined)
  }, [text, timers])
  const [openTimer, setOpenTimer] = usePref<Id | null>('autosermon.messages.timer', null, isIdOrNone)
  const theme = messageThemes.find((t) => t.id === message.themeId) ?? messageThemes[0] ?? null

  /*
   * A save changes one thing on the latest copy of the message, one after
   * another: from the copy this render was given, a second change made before
   * the first came back (the words, then a fill-in) saved the old words again.
   */
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const persist = (patch: Partial<Message>): Promise<Message> => {
    const run = queue.current.then(() => {
      const latest = useStore.getState().messages.find((m) => m.id === message.id) ?? message
      return saveMessage({ ...latest, ...patch })
    })
    queue.current = run.catch(() => undefined)
    return run
  }
  const save = (patch: Partial<Message>): void => {
    void persist(patch).catch((err: unknown) => push('error', tr('Could not save. {reason}', { reason: errorText(err) })))
  }

  // Asked for by Show on a message that cannot go up yet: land on what it needs.
  useEffect(() => {
    if (!ask) return
    const el = ask.field
      ? boxRef.current?.querySelector<HTMLInputElement>(`input[data-fill-in="${CSS.escape(ask.field)}"]`)
      : textRef.current
    el?.focus()
  }, [ask?.n]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Puts a fill-in where the caret is, and saves. */
  const insert = (token: string): void => {
    const el = textRef.current
    const at = el ? el.selectionStart : text.length
    const end = el ? el.selectionEnd : text.length
    const next = `${text.slice(0, at)}${token}${text.slice(end)}`.slice(0, TEXT_MAX)
    setText(next)
    save({ text: next })
    window.setTimeout(() => {
      el?.focus()
      el?.setSelectionRange(at + token.length, at + token.length)
    }, 0)
  }

  const show = async (): Promise<void> => {
    // The words as they stand, saved first, so what goes up is what is typed.
    if (text !== message.text) {
      try {
        await persist({ text })
      } catch (err) {
        push('error', tr('Could not save. {reason}', { reason: errorText(err) }))
        return
      }
    }
    try {
      sent.current = { ...values }
      await window.autosermon['program:showMessage'](message.id, values)
    } catch (err) {
      push('error', tr('Could not show “{name}”. {reason}', { name: message.name, reason: errorText(err) }))
    }
  }

  // This render's words and fill-ins, for the message's Show button.
  useLayoutEffect(() => {
    const mine: OpenMessage = {
      id: message.id,
      missing: () => ({ empty: !text.trim(), field: missingFields(text, values)[0] }),
      show
    }
    open.current = mine
    return () => {
      if (open.current === mine) open.current = null
    }
  })

  const commitSeconds = (): void => {
    const n = Math.min(DISMISS_MAX_SECONDS, Math.max(1, Math.round(Number(seconds) || 0)))
    setSeconds(String(n))
    if (message.dismiss !== 'manual' && message.dismiss !== n) save({ dismiss: n })
  }

  return (
    <div className={r.messageFields} data-message-detail={message.id} ref={boxRef}>
      {fields.map((field) => (
        <label key={field} className={r.messageField}>
          <span>{field}</span>
          <input
            className={r.filter}
            value={values[field] ?? ''}
            aria-label={field}
            data-fill-in={field}
            maxLength={FIELD_VALUE_MAX}
            onChange={(e) => {
              const next = { ...values, [field]: e.target.value }
              setValues(next)
              typed.set(message.id, { over: storedValues, values: next })
            }}
          />
        </label>
      ))}
      {typedOver && (
        <span className={r.messageUpdate}>
          <Button size="xs" variant="primary" onClick={() => void show()}>
            {tr('Update')}
          </Button>
        </span>
      )}

      <label className={r.messageField}>
        <span>{tr('Name')}</span>
        <input
          className={r.filter}
          value={name}
          aria-label={tr('Message name')}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            const next = name.trim()
            if (next && next !== message.name) save({ name: next })
            else setName(message.name)
          }}
        />
      </label>

      {/* A div, not a label: a label wrapping the Add token button labels the button, and a click on the caption opened the menu. */}
      <div className={r.field}>
        <span className={r.inline} style={{ justifyContent: 'space-between' }}>
          <label htmlFor={textId}>{tr('Text')}</label>
          <button
            type="button"
            className={r.iconBtn}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) =>
              openUnder(
                e,
                [
                  // {Timer} is the Session timer, under whatever name it has now.
                  ...timers.map((t) => ({
                    label: t.name,
                    right: tr('Timer'),
                    onSelect: () => insert(timerToken(t.id === SESSION_TIMER_ID ? undefined : t.name))
                  })),
                  { label: tr('Clock'), onSelect: () => insert('{Clock}') },
                  { label: tr('Fill-in…'), onSelect: () => setAskingField(true) }
                ],
                180
              )
            }
          >
            {tr('Add token')}
          </button>
        </span>
        <textarea
          ref={textRef}
          id={textId}
          className={r.textarea}
          value={text}
          aria-label={tr('Message text')}
          placeholder={tr('What the message says')}
          maxLength={TEXT_MAX}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (text !== message.text) save({ text })
          }}
        />
      </div>

      {/* The timers it shows, set and started here, as ProPresenter shows a message's timer in the message. */}
      {shownTimers.map((t) => (
        <TimerCard key={t.id} timer={t} where="message" open={openTimer === t.id} onOpen={(on) => setOpenTimer(on ? t.id : null)} />
      ))}

      <label className={r.messageField}>
        <span>{tr('Theme')}</span>
        <span className={r.inline}>
          {theme && (
            <span className={r.messageTheme} data-message-theme={theme.id}>
              <SlideViewAuto transparency still
                frame={CANVAS}
                slide={theme.slide}
                resolveAsset={resolveAsset}
                message={{ layerId: messageTextLayerId(theme.slide, theme.textLayerId), text, values }}
              />
            </span>
          )}
          <Select
            value={theme?.id ?? ''}
            aria-label={tr('Theme')}
            disabled={messageThemes.length === 0}
            onChange={(e) => save({ themeId: e.target.value || null })}
            options={
              messageThemes.length
                ? messageThemes.map((t) => ({ value: t.id, label: t.name }))
                : [{ value: '', label: tr('No message themes') }]
            }
          />
        </span>
      </label>

      <div className={r.messageField}>
        <span>{tr('Dismiss')}</span>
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
              { value: 'manual', label: tr('Manually') },
              { value: 'timed', label: tr('After') }
            ]}
          />
          <input
            className={r.seconds}
            inputMode="numeric"
            aria-label={tr('Seconds')}
            disabled={message.dismiss === 'manual'}
            value={seconds}
            onChange={(e) => setSeconds(e.target.value.replace(/[^0-9]/g, ''))}
            onBlur={commitSeconds}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitSeconds()
            }}
          />
          <span>{tr('s')}</span>
        </span>
      </div>

      {/* Listed at /messages on the LAN, behind the remote PIN, for the nursery or the welcome desk. */}
      <div className={r.messageField}>
        <span>{tr('Phone page')}</span>
        <span className={r.inline}>
          <Toggle
            checked={message.phonePage === true}
            aria-label={tr('Phone page')}
            onChange={(on) => save({ phonePage: on })}
          />
          <span className={r.hint}>{tr('Show from a phone')}</span>
        </span>
      </div>

      {menu}

      <PromptDialog
        open={askingField}
        title={tr('Add a fill-in')}
        label={tr('Name')}
        placeholder={tr('Child')}
        confirmLabel={tr('Add')}
        onSubmit={(value) => {
          // What a fill-in may be called: see the tokeniser in shared/messages.ts.
          const clean = value
            .replace(/[^\p{L}\p{M}\p{N} _-]/gu, '')
            .replace(/^[^\p{L}\p{N}]+/u, '')
            .trim()
            .slice(0, 32)
          if (clean) insert(`{${clean}}`)
        }}
        onClose={() => setAskingField(false)}
      />
    </div>
  )
}
