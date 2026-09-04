'use client'

import { useState } from 'react'
import Link from 'next/link'
import { PLAN_IDS, PLANS, yearlyMonthly, CONTACT_EMAIL } from '@/lib/plans'
import s from './planTable.module.css'

/**
 * The pricing table.
 *
 * Reads `plans.ts` — the same module the gateway enforces — so the page can
 * never advertise a limit the server does not honour.
 */
export function PlanTable(): React.JSX.Element {
  const [yearly, setYearly] = useState(false)

  return (
    <section className={`page ${s.wrap}`}>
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
          <span className={s.save}>−10%</span>
        </button>
      </div>

      <div className={s.grid}>
        {PLAN_IDS.map((id) => {
          const plan = PLANS[id]
          const price = plan.price === 0 ? 0 : yearly ? yearlyMonthly(plan) : plan.price
          const popular = id === 'standard'

          return (
            <article key={id} className={popular ? s.planOn : s.plan} data-plan={id}>
              {popular && <span className={s.badge}>Most popular</span>}
              {!plan.available && <span className={s.badgeSoon}>By arrangement</span>}

              <h2 className={s.name}>{plan.name}</h2>
              <p className={s.blurb}>{plan.blurb}</p>

              <div className={s.price}>
                {/*
                  A plan that is quoted has no number. Rendering price 0 as
                  "$0 forever" advertised multi-site support and priority
                  support at no charge — Free is free, Scale is simply not
                  priced here.
                */}
                {plan.available ? (
                  <>
                    <span className={s.amount}>${price}</span>
                    <span className={s.per}>{plan.price === 0 ? 'forever' : '/ month'}</span>
                  </>
                ) : (
                  <span className={s.amount}>Let&rsquo;s talk</span>
                )}
              </div>
              {yearly && plan.price > 0 && (
                <span className={s.billed}>billed yearly · ${yearlyMonthly(plan) * 12} / year</span>
              )}

              {plan.available ? (
                <Link href="/sign-up" className={popular ? s.ctaOn : s.cta}>
                  {plan.price === 0 ? 'Get started' : `Start ${plan.name}`}
                </Link>
              ) : (
                /* Scale is quoted, not sold, so the call to action is a
                   conversation rather than a disabled button. */
                <a
                  href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`AutoSermon ${plan.name} enquiry`)}`}
                  className={popular ? s.ctaOn : s.cta}
                >
                  Talk to us
                </a>
              )}

              <ul className={s.features}>
                {plan.bullets.map((b) => (
                  <li key={b} className={s.feature}>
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
