'use client'

/**
 * Choosing a plan, and how often to pay for it.
 *
 * The period lives here rather than on the page because it has to reach
 * checkout. It used to be a sentence — "Yearly billing is 10% less per month"
 * — with no control and no way through: every Choose button bought a monthly
 * subscription, so a church quoted $156 a year was charged $168.
 *
 * Each plan is described by its blurb and bullets from the PlanTier table,
 * word for word what the pricing page says. This used to print its own
 * summary built from the limits — credits and cloud hours included, for a
 * Cloud that is not live.
 *
 * The page passes the tiers on offer plus the church's own, which may have
 * been switched off since it subscribed: that one is marked no longer
 * offered, and can be managed but not chosen again.
 */
import { useState } from 'react'
import { CONTACT_EMAIL } from '@/lib/contact'
import {
  formatPlanPrice,
  monthlyFigure,
  offersYearly,
  yearlySaving,
  type BillingPeriod,
  type PublicPlan
} from '@/lib/plans'
import { PlanActions } from './PlanActions'
import w from '@/app/workspace/workspace.module.css'

export function PlanChooser({
  plans,
  plan,
  stripeReady,
  hasBilling
}: {
  /** The tiers to list, cheapest first. */
  plans: PublicPlan[]
  /** The plan in force right now. */
  plan: string
  stripeReady: boolean
  hasBilling: boolean
}): React.JSX.Element {
  const [period, setPeriod] = useState<BillingPeriod>('monthly')
  const onSale = plans.filter((p) => p.active)
  const saving = yearlySaving(onSale)

  return (
    <>
      {offersYearly(onSale) && (
        <div className={w.periodToggle} role="tablist" aria-label="Billing period">
          {(['monthly', 'yearly'] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={period === option}
              className={period === option ? w.periodOn : w.periodOff}
              onClick={() => setPeriod(option)}
            >
              {option === 'monthly' ? 'Monthly' : 'Yearly'}
              {option === 'yearly' && saving > 0 && <span className={w.periodSave}>−{saving}%</span>}
            </button>
          ))}
        </div>
      )}

      {plans.map((p) => {
        const current = p.id === plan
        const free = p.price.monthly === 0
        // A tier that bills monthly only is shown, and bought, monthly in either view.
        const shown: BillingPeriod = period === 'yearly' && p.price.yearly !== null ? 'yearly' : 'monthly'
        const money = (minor: number): string => formatPlanPrice(minor, p.price.currency)
        return (
          <div key={p.id} className={`${w.row} ${w.planRow}`} data-plan={p.id}>
            <span className={w.rowMain}>
              <span className={w.planName}>
                {p.name}
                {current ? ' · current' : ''}
                {!p.active ? ' · no longer offered' : ''}
                {p.quoted ? ' · by arrangement' : ''}
              </span>
              <span className={w.rowSub}>{p.blurb}</span>
              <ul className={w.bullets}>
                {p.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </span>
            {/* A plan that is quoted, not sold, has no figure: Scale's price 0 is not "$0". */}
            {!p.quoted && (
              <span className="mono" style={{ fontSize: 13, color: 'var(--fg-muted)' }}>
                {free
                  ? money(0)
                  : shown === 'yearly'
                    ? `${money(monthlyFigure(p, 'yearly'))} / mo · ${money(p.price.yearly ?? 0)} billed yearly`
                    : `${money(p.price.monthly)} / mo${period === 'yearly' ? ' · billed monthly' : ''}`}
              </span>
            )}
            {p.quoted ? (
              <a
                className={w.btn}
                href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`AutoSermon ${p.name} enquiry`)}`}
              >
                Talk to us
              </a>
            ) : (
              stripeReady && (
                <PlanActions
                  plan={p.id}
                  period={shown}
                  current={current}
                  paying={plan !== 'free'}
                  purchasable={p.active && !free}
                  hasBilling={hasBilling}
                />
              )
            )}
          </div>
        )
      })}
    </>
  )
}
