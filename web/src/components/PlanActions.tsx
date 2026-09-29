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
  period,
  current,
  purchasable,
  hasBilling,
  paying
}: {
  plan: string
  /** Monthly or yearly, as chosen above the table. */
  period: 'monthly' | 'yearly'
  current: boolean
  /** Already on a paid plan, so this is a change rather than a purchase. */
  paying: boolean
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
      if (!json.ok || !json.url) throw new Error(json.error ?? 'Could not open billing. Try again.')
      window.location.href = json.url
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open billing. Try again.')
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

  /*
   * A church that is already paying is changing plan, not buying one. The
   * server sends it to the customer portal, because a second Checkout Session
   * would add a subscription rather than replace one — so the label says
   * "Change" and means it.
   */
  return (
    <>
      <button
        type="button"
        className={w.btn}
        disabled={busy}
        onClick={() => void go('/api/billing/checkout', { plan, period })}
      >
        {busy ? 'Opening…' : paying ? 'Change' : 'Choose'}
      </button>
      {error && <span className={w.rowSub}>{error}</span>}
    </>
  )
}
