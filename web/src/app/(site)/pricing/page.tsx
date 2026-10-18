import type { Metadata } from 'next'
import { FAQ } from '@/lib/content'
import { planCatalog } from '@/lib/plan-catalog'
import { formatPlanPrice, publicPlan, type PlanDef } from '@/lib/plans'
import { Faq } from '@/components/Faq'
import { PlanTable } from '@/components/PlanTable'
import s from '../home.module.css'

/*
 * Rendered per request, like /download: the tiers are read from the database,
 * and a page built once at deploy would go on selling a tier the owner had
 * switched off. The read is cached for 30 seconds (lib/plan-catalog.ts).
 */
export const dynamic = 'force-dynamic'

/** "Standard ($14 a month) and Pro ($30)", from the paid tiers on sale. */
function paidSummary(paid: readonly PlanDef[]): string {
  const parts = paid.map(
    (p, i) => `${p.name} (${formatPlanPrice(p.price.monthly, p.price.currency)}${i === 0 ? ' a month' : ''})`
  )
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '')
}

export async function generateMetadata(): Promise<Metadata> {
  const paid = (await planCatalog()).sellable().filter((p) => p.price.monthly > 0)
  return {
    title: 'Pricing — AutoSermon',
    description: paid.length
      ? `AutoSermon is free and needs no account. ${paidSummary(paid)} ${paid.length === 1 ? 'adds' : 'add'} web output, ProPresenter output, 4K slide export, more AI credits and more signed-in devices.`
      : 'AutoSermon is free and needs no account.'
  }
}

export default async function PricingPage(): Promise<React.JSX.Element> {
  const catalog = await planCatalog()

  return (
    <>
      <section className={`page ${s.hero}`} style={{ paddingBottom: 32 }}>
        <h1 className={s.h1} style={{ fontSize: 44 }}>
          Pricing
        </h1>
        <p className={s.lede}>
          AutoSermon is free. Paid plans add web output, ProPresenter output, 4K slide export, the service
          summary, more AI credits and more signed-in devices.
        </p>
      </section>

      <PlanTable plans={catalog.offered().map(publicPlan)} />

      <Faq items={FAQ} />
    </>
  )
}
