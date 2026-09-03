'use client'

import { useState, useTransition } from 'react'
import c from '@/app/(site)/contact/contact.module.css'

type Result = { ok: boolean; error?: string }

/**
 * Contact form.
 *
 * Reports the real outcome: a success state only after the row is written, and
 * the server's own error text otherwise. It never claims to have sent.
 */
export function ContactForm({
  action
}: {
  action: (data: FormData) => Promise<Result>
}): React.JSX.Element {
  const [pending, start] = useTransition()
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (sent) {
    return (
      <div className={c.form}>
        <div className={c.sent} role="status">
          <span className={c.sentMark} aria-hidden>
            ✓
          </span>
          <h2 className={c.sentTitle}>Message received</h2>
          <p className={c.sentBody}>
            We have it. If this is about a service happening right now, email support@autosermon.app so it
            lands in front of someone immediately.
          </p>
          <button type="button" className={c.linkBtn} onClick={() => setSent(false)}>
            Send another
          </button>
        </div>
      </div>
    )
  }

  return (
    <form
      className={c.form}
      onSubmit={(e) => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        setError(null)
        start(async () => {
          const res = await action(data)
          if (res.ok) setSent(true)
          else setError(res.error ?? 'Something went wrong.')
        })
      }}
    >
      <label className={c.field}>
        Name
        <input name="name" required autoComplete="name" className={c.input} />
      </label>
      <label className={c.field}>
        Email
        <input name="email" type="email" required autoComplete="email" className={c.input} />
      </label>
      <label className={c.field}>
        Church <span className={c.optional}>optional</span>
        <input name="church" autoComplete="organization" className={c.input} />
      </label>
      <label className={c.field}>
        Message
        <textarea name="message" required rows={6} className={c.textarea} />
      </label>

      {error && (
        <p className={c.error} role="alert">
          {error}
        </p>
      )}

      <button type="submit" className={c.submit} disabled={pending}>
        {pending ? 'Sending…' : 'Send message'}
      </button>
    </form>
  )
}
