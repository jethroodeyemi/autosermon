import type { Metadata } from 'next'
import Link from 'next/link'
import { FEATURE_ROWS } from '@/lib/content'
import s from '../home.module.css'
import f from './features.module.css'

export const metadata: Metadata = {
  title: 'Features — AutoSermon',
  description: 'Detection, presentation, service tools and AI — what AutoSermon does during a service.'
}

export default function FeaturesPage(): React.JSX.Element {
  return (
    <>
      <section className={`page ${f.head}`}>
        <h1 className={f.h1}>Built for the twelve minutes that matter.</h1>
        <p className={s.sectionLede}>
          Everything here exists because a volunteer had to do it under pressure, with the congregation watching.
        </p>
      </section>

      {FEATURE_ROWS.map((row, i) => (
        <section key={row.title} className={`page ${f.row} ${i % 2 === 1 ? f.rowFlip : ''}`}>
          <div className={f.copy}>
            <span className={`mono ${s.tag}`}>{row.tag}</span>
            <h2 className={f.h2}>{row.title}</h2>
            <p className={f.body}>{row.body}</p>
            <ul className={f.points}>
              {row.points.map((p) => (
                <li key={p} className={f.point}>
                  <span className={f.tick} aria-hidden>
                    ✓
                  </span>
                  {p}
                </li>
              ))}
            </ul>
          </div>
          {/* A labelled placeholder rather than a stock screenshot: it says
              what would be there without pretending to be the real thing. */}
          <div className={f.shot} role="img" aria-label={row.shot}>
            <span className={`mono ${f.shotLabel}`}>{row.shot}</span>
          </div>
        </section>
      ))}

      <section className={`page ${s.finalCta}`}>
        <h2 className={s.h2}>See it on your own screens.</h2>
        <div className={s.heroCta}>
          <Link href="/download" className={s.ctaPrimary}>
            Download for free
          </Link>
          <Link href="/pricing" className={s.ctaSecondary}>
            Compare plans
          </Link>
        </div>
      </section>
    </>
  )
}
