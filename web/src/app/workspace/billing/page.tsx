/**
 * Plan & billing.
 *
 * Choosing a paid tier opens Stripe Checkout; managing an existing one opens
 * Stripe's customer portal. Nothing about a card passes through this app.
 * A deployment with no Stripe key says so rather than showing buttons that
 * cannot work.
 */
import { currentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { PLAN_IDS, PLANS, fromDbPlan, yearlyMonthly } from '@/lib/plans'
import { effectivePlanId } from '@/lib/gateway'
import { PlanActions } from '@/components/PlanActions'
import w from '../workspace.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Plan & billing — AutoSermon' }

export default async function BillingPage(): Promise<React.JSX.Element> {
  const user = (await currentUser())!
  const membership = await prisma.membership.findFirst({
    where: { userId: user.id },
    include: { organization: { include: { subscription: true } } }
  })
  const sub = membership!.organization.subscription
  const billed = fromDbPlan(sub?.plan ?? 'FREE')
  const { plan, active } = effectivePlanId(billed, sub?.status ?? 'ACTIVE')
  const stripeReady = Boolean(process.env.STRIPE_SECRET_KEY)
  const hasBilling = Boolean(sub?.stripeCustomerId)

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
          <p className={w.sub}>What you are on now, and what each plan includes.</p>
        </div>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Current plan</h2>
          </div>
          <div className={w.row}>
            <span className={w.rowMain}>
              <span>{PLANS[plan].name}</span>
              <span className={w.rowSub}>{PLANS[plan].blurb}</span>
            </span>
            <span className="mono" style={{ fontSize: 13 }}>
              {PLANS[plan].price === 0 ? 'Free' : `$${PLANS[plan].price} / month`}
            </span>
          </div>
          <div className={w.row}>
            <span className={w.rowMain}>
              <span>Status</span>
              <span className={w.rowSub}>
                {active ? 'Active' : 'Inactive — limits have dropped to the Free plan'}
              </span>
            </span>
          </div>
          {sub?.currentPeriodEnd && PLANS[plan].price > 0 && (
            <div className={w.row}>
              <span className={w.rowMain}>
                <span>Renews</span>
                <span className={w.rowSub}>{sub.currentPeriodEnd.toDateString()}</span>
              </span>
            </div>
          )}
        </section>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Change plan</h2>
            <p className={w.cardSub}>Yearly billing is 10% less per month.</p>
          </div>

          {!stripeReady && (
            <p className={w.empty}>
              Checkout is not connected on this deployment, so plans cannot be changed here. Everything
              below is what each plan includes.
            </p>
          )}

          {PLAN_IDS.map((id) => {
            const p = PLANS[id]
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
                  {p.price === 0 ? '$0' : `$${p.price} · $${yearlyMonthly(p)} yearly`}
                </span>
                {stripeReady && (
                  <PlanActions
                    plan={id}
                    current={id === plan}
                    purchasable={p.available && p.price > 0}
                    hasBilling={hasBilling}
                  />
                )}
              </div>
            )
          })}
        </section>
      </div>
    </>
  )
}
