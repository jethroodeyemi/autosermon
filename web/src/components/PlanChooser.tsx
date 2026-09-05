'use client'

/**
 * Choosing a plan, and how often to pay for it.
 *
 * The period lives here rather than on the page because it has to reach
 * checkout. It used to be a sentence — "Yearly billing is 10% less per month"
 * — with no control and no way through: every Choose button bought a monthly
 * subscription, so a church quoted $156 a year was charged $168.
 */
import { useState } from 'react'
import { PLAN_IDS, PLANS, yearlyMonthly } from '@/lib/plans'
import { PlanActions } from './PlanActions'
import w from '@/app/workspace/workspace.module.css'

export function PlanChooser({
  plan,
  stripeReady,
  hasBilling
}: {
  /** The plan in force right now. */
  plan: string
  stripeReady: boolean
  hasBilling: boolean
}): React.JSX.Element {
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('monthly')

  return (
    <>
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
            {option === 'yearly' && <span className={w.periodSave}>−10%</span>}
          </button>
        ))}
      </div>

      {PLAN_IDS.map((id) => {
        const p = PLANS[id]
        const monthly = period === 'yearly' ? yearlyMonthly(p) : p.price
        return (
          <div key={id} className={w.row}>
            <span className={w.rowMain}>
              <span>
                {p.name}
                {id === plan ? ' · current' : ''}
                {!p.available ? ' · by arrangement' : ''}
              </span>
              <span className={w.rowSub}>
                {Number.isFinite(p.limits.devices) ? p.limits.devices : 'Unlimited'} device
                {p.limits.devices === 1 ? '' : 's'} · {p.limits.aiCredits.toLocaleString()} credits /{' '}
                {p.limits.creditPeriod} · {Math.round(p.limits.cloudMinutes / 60)} h{' '}
                {p.limits.minutePeriod === 'lifetime' ? 'lifetime' : '/ month'}
              </span>
            </span>
            <span className="mono" style={{ fontSize: 13, color: 'var(--fg-muted)' }}>
              {p.price === 0
                ? '$0'
                : period === 'yearly'
                  ? `$${monthly} / mo · $${monthly * 12} billed yearly`
                  : `$${p.price} / mo`}
            </span>
            {stripeReady && (
              <PlanActions
                plan={id}
                period={period}
                current={id === plan}
                paying={plan !== 'free'}
                purchasable={p.available && p.price > 0}
                hasBilling={hasBilling}
              />
            )}
          </div>
        )
      })}
    </>
  )
}
