import type { Metadata } from 'next'
import { FAQ } from '@/lib/content'
import { Faq } from '@/components/Faq'
import { PlanTable } from '@/components/PlanTable'
import s from '../home.module.css'

export const metadata: Metadata = {
  title: 'Pricing — AutoSermon',
  description: 'Free on one device. Standard and Pro add cloud transcription, AI credits and more devices.'
}

export default function PricingPage(): React.JSX.Element {
  return (
    <>
      <section className={`page ${s.hero}`} style={{ paddingBottom: 32 }}>
        <h1 className={s.h1} style={{ fontSize: 44 }}>
          Pricing that fits a church budget.
        </h1>
        <p className={s.lede}>
          Every plan runs the full slide, Bible, timer and recorder workspace. Paid plans add cloud
          transcription, AI credits and more devices.
        </p>
      </section>

      <PlanTable />

      <Faq items={FAQ} />
    </>
  )
}
