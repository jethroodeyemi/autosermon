'use client'

/**
 * Buy, for one translation: asks the server for a Stripe Checkout url and
 * follows it. The purchase is recorded by the webhook, never by this button.
 */
import { useState } from 'react'
import w from '@/app/workspace/workspace.module.css'

export function BibleBuy({ id, label }: { id: string; label: string }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const buy = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/bibles/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id })
      })
      const json = (await res.json()) as { ok: boolean; url?: string; error?: string }
      if (!json.ok || !json.url) throw new Error(json.error ?? 'Could not open checkout. Try again.')
      window.location.href = json.url
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open checkout. Try again.')
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className={w.btnPrimary} disabled={busy} onClick={() => void buy()}>
        {busy ? 'Opening…' : label}
      </button>
      {error && <span className={w.rowSub}>{error}</span>}
    </>
  )
}
