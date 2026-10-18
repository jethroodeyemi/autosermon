'use client'

import { useState } from 'react'
import Link from 'next/link'
import { CONTACT_EMAIL } from '@/lib/contact'
import { formatPlanPrice, monthlyFigure, offersYearly, yearlySaving, type PublicPlan } from '@/lib/plans'
import s from './planTable.module.css'

/**
 * The pricing table.
 *
 * Given the tiers on offer by the page, which reads the same PlanTier table
 * the gateway enforces, so the page can never advertise a limit the server
 * does not honour.
 */
export function PlanTable({ plans }: { plans: PublicPlan[] }): React.JSX.Element {
  const [yearly, setYearly] = useState(false)
  const saving = yearlySaving(plans)

  return (
    <section className={`page ${s.wrap}`}>
      {offersYearly(plans) && (
        <div className={s.toggle} role="tablist" aria-label="Billing period">
          <button
            type="button"
            role="tab"
            aria-selected={!yearly}
            className={!yearly ? s.toggleOn : s.toggleOff}
            onClick={() => setYearly(false)}
          >
            Monthly
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={yearly}
            className={yearly ? s.toggleOn : s.toggleOff}
            onClick={() => setYearly(true)}
          >
            Yearly
            {saving > 0 && <span className={s.save}>−{saving}%</span>}
          </button>
        </div>
      )}

      <div className={s.grid} style={{ '--cards': Math.min(plans.length, 4) } as React.CSSProperties}>
        {plans.map((plan) => {
          const free = plan.price.monthly === 0
          const billedYearly = yearly && !free && plan.price.yearly !== null
          const price = monthlyFigure(plan, billedYearly ? 'yearly' : 'monthly')
          const popular = plan.featured

          return (
            <article key={plan.id} className={popular ? s.planOn : s.plan} data-plan={plan.id}>
              {popular && <span className={s.badge}>Recommended</span>}
              {plan.quoted && <span className={s.badgeSoon}>By arrangement</span>}

              <h2 className={s.name}>{plan.name}</h2>
              <p className={s.blurb}>{plan.blurb}</p>

              <div className={s.price}>
                {/*
                  A plan that is quoted has no number. Rendering price 0 as
                  "$0 forever" advertised multi-site support and priority
                  support at no charge — Free is free, Scale is simply not
                  priced here.
                */}
                {!plan.quoted ? (
                  <>
                    <span className={s.amount}>{formatPlanPrice(price, plan.price.currency)}</span>
                    <span className={s.per}>{free ? 'forever' : '/ month'}</span>
                  </>
                ) : (
                  <span className={s.amount}>Let&rsquo;s talk</span>
                )}
              </div>
              {billedYearly && plan.price.yearly !== null && (
                <span className={s.billed}>
                  billed yearly · {formatPlanPrice(plan.price.yearly, plan.price.currency)} / year
                </span>
              )}
              {yearly && !free && !plan.quoted && plan.price.yearly === null && (
                <span className={s.billed}>billed monthly only</span>
              )}

              {!plan.quoted ? (
                <Link href="/sign-up" className={popular ? s.ctaOn : s.cta}>
                  {free ? 'Get started' : `Start ${plan.name}`}
                </Link>
              ) : (
                /* A quoted plan is a conversation, not a purchase, so the call
                   to action is an email rather than a disabled button. */
                <a
                  href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`AutoSermon ${plan.name} enquiry`)}`}
                  className={popular ? s.ctaOn : s.cta}
                >
                  Talk to us
                </a>
              )}

              <ul className={s.features}>
                {plan.bullets.map((b, i) => (
                  <li key={i} className={s.feature}>
                    <span className={s.tick} aria-hidden>
                      ✓
                    </span>
                    {b}
                  </li>
                ))}
              </ul>
            </article>
          )
        })}
      </div>
    </section>
  )
}
