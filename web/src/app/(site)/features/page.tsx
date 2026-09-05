import type { Metadata } from 'next'
import Image from 'next/image'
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
          {/*
            The real application, captured by scripts/shoot-site.mjs against a
            real build. This was a labelled grey box on the reasoning that a
            stock image would be dishonest — but a screenshot of the product
            is neither stock nor a placeholder.
          */}
          <Image
            className={f.shot}
            src={row.image}
            alt={row.shot}
            width={1600}
            height={1000}
            sizes="(max-width: 900px) 100vw, 50vw"
            priority={false}
          />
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
