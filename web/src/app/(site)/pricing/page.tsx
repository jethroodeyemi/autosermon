import type { Metadata } from 'next'
import { FAQ } from '@/lib/content'
import { PLANS } from '@/lib/plans'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from '@/lib/cloud'
import { Faq } from '@/components/Faq'
import { PlanTable } from '@/components/PlanTable'
import s from '../home.module.css'

export const metadata: Metadata = {
  title: 'Pricing — AutoSermon',
  description: `AutoSermon is free and needs no account. Standard ($${PLANS.standard.price} a month) and Pro ($${PLANS.pro.price}) add web output, ProPresenter output, 4K slide export and more signed-in devices.`
}

export default function PricingPage(): React.JSX.Element {
  return (
    <>
      <section className={`page ${s.hero}`} style={{ paddingBottom: 32 }}>
        <h1 className={s.h1} style={{ fontSize: 44 }}>
          Pricing
        </h1>
        <p className={s.lede}>
          The app is free and runs without an account: transcription, verse detection, songs, the order of
          service, slides and every screen. Standard and Pro add web output, ProPresenter output,
          4K slide export, the service summary and more signed-in devices.
          {CLOUD_AI_LIVE ? ' AI features run on your plan’s AI credits, or on your own AI key.' : ''}
          {CLOUD_TRANSCRIPTION_LIVE ? '' : ' Cloud transcription is coming soon.'}
        </p>
      </section>

      <PlanTable />

      <Faq items={FAQ} />
    </>
  )
}
