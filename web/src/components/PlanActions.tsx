'use client'

/**
 * The buttons that change a plan.
 *
 * Everything that touches money happens in Stripe: this only asks the server
 * for a url and follows it. A downgrade or cancellation goes to the customer
 * portal, where the card and invoices already are, rather than being rebuilt
 * here as a flow this app would have to keep correct.
 */
import { useState } from 'react'
import w from '@/app/workspace/workspace.module.css'

export function PlanActions({
  plan,
  current,
  purchasable,
  hasBilling
}: {
  plan: string
  current: boolean
  /** False for Free and for tiers not on sale, which Stripe has no price for. */
  purchasable: boolean
  /** Whether this organization has ever had a Stripe customer created. */
  hasBilling: boolean
}): React.JSX.Element | null {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const go = async (path: string, body?: unknown): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {})
      })
      const json = (await res.json()) as { ok: boolean; url?: string; error?: string }
      if (!json.ok || !json.url) throw new Error(json.error ?? 'That did not work.')
      window.location.href = json.url
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work.')
      setBusy(false)
    }
  }

  // The plan in force is managed, not bought again.
  if (current) {
    if (!hasBilling) return null
    return (
      <>
        <button type="button" className={w.btn} disabled={busy} onClick={() => void go('/api/billing/portal')}>
          {busy ? 'Opening…' : 'Manage'}
        </button>
        {error && <span className={w.rowSub}>{error}</span>}
      </>
    )
  }

  if (!purchasable) return null

  return (
    <>
      <button
        type="button"
        className={w.btn}
        disabled={busy}
        onClick={() => void go('/api/billing/checkout', { plan })}
      >
        {busy ? 'Opening…' : 'Choose'}
      </button>
      {error && <span className={w.rowSub}>{error}</span>}
    </>
  )
}
