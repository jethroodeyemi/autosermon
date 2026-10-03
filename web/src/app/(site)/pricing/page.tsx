import type { Metadata } from 'next'
import { FAQ } from '@/lib/content'
import { PLANS } from '@/lib/plans'
import { Faq } from '@/components/Faq'
import { PlanTable } from '@/components/PlanTable'
import s from '../home.module.css'

export const metadata: Metadata = {
  title: 'Pricing — AutoSermon',
  description: `AutoSermon is free and needs no account. Standard ($${PLANS.standard.price} a month) and Pro ($${PLANS.pro.price}) add web output, ProPresenter output, 4K slide export, more AI credits and more signed-in devices.`
}

export default function PricingPage(): React.JSX.Element {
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

      <PlanTable />

      <Faq items={FAQ} />
    </>
  )
}
