/**
 * Plan & billing.
 *
 * Choosing a paid tier opens Stripe Checkout; managing an existing one opens
 * Stripe's customer portal. Nothing about a card passes through this app.
 * A deployment with no Stripe key says so rather than showing buttons that
 * cannot work.
 *
 * Every plan's name, price, blurb and bullets come from lib/plans.ts, the
 * same module the pricing page and the gateway read, so this page cannot
 * describe a plan differently from either.
 */
import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { CONTACT_EMAIL, PLANS, fromDbPlan, yearlyMonthly } from '@/lib/plans'
import { effectivePlanId } from '@/lib/gateway'
import { PlanChooser } from '@/components/PlanChooser'
import w from '../workspace.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Plan & billing — AutoSermon' }

export default async function BillingPage(): Promise<React.JSX.Element> {
  // Guarded like the overview: a gap between layout and page must redirect,
  // not throw on a null user or membership.
  const user = await currentUser()
  if (!user) redirect('/sign-in?next=%2Fworkspace%2Fbilling')
  const membership = await prisma.membership.findFirst({
    where: { userId: user.id },
    include: { organization: { include: { subscription: true } } }
  })
  if (!membership) redirect('/sign-in?next=%2Fworkspace%2Fbilling')

  const sub = membership.organization.subscription
  const billed = fromDbPlan(sub?.plan ?? 'FREE')
  const { plan, active } = effectivePlanId(billed, sub?.status ?? 'ACTIVE')
  const current = PLANS[plan]
  const stripeReady = Boolean(process.env.STRIPE_SECRET_KEY)
  const hasBilling = Boolean(sub?.stripeCustomerId)
  const yearly = sub?.period === 'YEARLY'

  return (
    <>
      <header className={w.header}>
        <span className={w.crumb}>
          <span className={w.crumbMuted}>Workspace</span>
          <span className={w.crumbSep}>/</span>
          <strong style={{ fontWeight: 500 }}>Plan &amp; billing</strong>
        </span>
      </header>

      <div className={w.page}>
        <div className={w.pageHead}>
          <h1 className={w.h1}>Plan &amp; billing</h1>
        </div>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Current plan</h2>
          </div>
          <div className={w.row}>
            <span className={w.rowMain}>
              <span>{current.name}</span>
              <span className={w.rowSub}>{current.blurb}</span>
            </span>
            <span className="mono" style={{ fontSize: 13 }}>
              {current.price === 0
                ? 'Free'
                : yearly
                  ? `$${yearlyMonthly(current) * 12} / year`
                  : `$${current.price} / month`}
            </span>
          </div>
          <div className={w.row}>
            <span className={w.rowMain}>
              <span>Status</span>
              <span className={w.rowSub}>
                {active ? 'Active' : `${PLANS[billed].name} subscription inactive · Free plan limits apply`}
              </span>
            </span>
          </div>
          {sub?.currentPeriodEnd && current.price > 0 && (
            <div className={w.row}>
              <span className={w.rowMain}>
                <span>{sub.cancelAtPeriodEnd ? 'Ends' : 'Renews'}</span>
                <span className={w.rowSub}>{sub.currentPeriodEnd.toDateString()}</span>
              </span>
            </div>
          )}
        </section>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Plans</h2>
          </div>

          {!stripeReady && (
            <p className={w.empty}>
              Plan changes are unavailable. Email {CONTACT_EMAIL} to change your plan.
            </p>
          )}

          <PlanChooser plan={plan} stripeReady={stripeReady} hasBilling={hasBilling} />
        </section>
      </div>
    </>
  )
}
