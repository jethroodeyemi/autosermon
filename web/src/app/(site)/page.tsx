/**
 * Home.
 *
 * The product frame near the top is a real static rendering of the app's own
 * layout rather than a screenshot: it stays honest when the interface moves,
 * and it costs nothing to load.
 */
import type { Metadata } from 'next'
import Link from 'next/link'
import { FAQ, FEATURES, STEPS } from '@/lib/content'
import { PLANS } from '@/lib/plans'
import { Faq } from '@/components/Faq'
import s from './home.module.css'

export const metadata: Metadata = {
  title: 'AutoSermon — the verse is on screen before the pastor finishes the sentence',
  description:
    'AutoSermon transcribes the service on your computer and puts each verse on screen as it is read. It follows the songs, runs the order of service, and does slides, lyrics, media, timers, recording and every screen. Free for Windows, Mac and Linux.'
}

export default function HomePage(): React.JSX.Element {
  return (
    <>
      <section className={`page ${s.hero}`}>
        <Link href="/changelog" className={s.pill}>
          <span className={s.pillDot} aria-hidden />
          AutoSermon 1.0 is out
          <span className={s.pillArrow} aria-hidden>
            →
          </span>
        </Link>
        <h1 className={s.h1}>The verse is on screen before the pastor finishes the sentence.</h1>
        <p className={s.lede}>
          AutoSermon transcribes the service on your computer and puts each verse on screen as it is read,
          whether the reference is said aloud or the passage is quoted without one. It also follows the songs,
          runs the order of service, and does the slides, lyrics, media, timers, recording and screens.
        </p>
        <div className={s.heroCta}>
          <Link href="/download" className={s.ctaPrimary}>
            Download for free
          </Link>
          <Link href="/features" className={s.ctaSecondary}>
            See the features
          </Link>
        </div>
        <span className={`mono ${s.heroMeta}`}>macOS · Windows · Linux · No account needed</span>
      </section>

      <section className={`page ${s.frameWrap}`}>
        <div className={s.frame}>
          <div className={s.frameBar}>
            <span className={s.dots} aria-hidden>
              <span />
              <span />
              <span />
            </span>
            <span className={s.frameTabs}>
              <span className={s.frameTabOn}>Bible</span>
              <span>Presentation</span>
              <span>Timer</span>
              <span>Recorder</span>
              <span>Assistant</span>
            </span>
            <span className={s.liveChip}>
              <span className={s.liveDot} aria-hidden />
              Live
            </span>
          </div>
          <div className={s.frameBody}>
            <div className={s.framePane}>
              <span className={s.label}>Live transcript</span>
              <p className={s.transcript}>
                …and this is why Paul could write from a prison cell,{' '}
                <mark className={s.mark}>I can do all things through Christ who strengthens me</mark>. Not some
                things. All things. He is writing that in chains—
              </p>
              <div className={s.detections}>
                <div className={s.detectionOn}>
                  <span className={s.detCol}>
                    <strong>Philippians 4:13</strong>
                    <span className={s.detMeta}>Quoted · 94% · KJV</span>
                  </span>
                  <span className={s.showing}>Live</span>
                </div>
                <div className={s.detection}>
                  <span className={s.detCol}>
                    <strong className={s.detMuted}>Philippians 1:12</strong>
                    <span className={s.detMeta}>Reference · 100% · 40s ago</span>
                  </span>
                  <span className={`mono ${s.detMeta}`}>Go live</span>
                </div>
              </div>
            </div>
            <div className={s.framePane}>
              <div className={s.paneHead}>
                <span className={s.label}>Audience output</span>
                <span className={`mono ${s.detMeta}`}>1920×1080</span>
              </div>
              <div className={s.output}>
                <p className={s.outputVerse}>
                  “I can do all things through Christ which strengtheneth me.”
                </p>
                <span className={`mono ${s.outputRef}`}>Philippians 4:13 · KJV</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className={s.steps}>
        <div className={`page ${s.stepsInner}`}>
          {STEPS.map((step) => (
            <div key={step.n} className={s.step}>
              <span className={`mono ${s.stepN}`}>{step.n}</span>
              <h3 className={s.stepTitle}>{step.title}</h3>
              <p className={s.stepBody}>{step.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className={`page ${s.section}`}>
        <div className={s.sectionHead}>
          <h2 className={s.h2}>One app for the media desk.</h2>
          <p className={s.sectionLede}>Bible, Presentation, Timer, Recorder and Assistant, as tabs in one window.</p>
        </div>
        <div className={s.grid}>
          {FEATURES.map((f) => (
            <article key={f.title} className={s.cell}>
              <span className={`mono ${s.tag}`}>{f.tag}</span>
              <h3 className={s.cellTitle}>{f.title}</h3>
              <p className={s.cellBody}>{f.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className={`page ${s.section}`}>
        <div className={s.sectionHead}>
          <h2 className={s.h2}>Free to run.</h2>
          <p className={s.sectionLede}>
            Paid plans add web output, ProPresenter output, 4K slide export and more signed-in devices.
          </p>
        </div>
        <div className={s.miniPlans}>
          {(['free', 'standard', 'pro'] as const).map((id) => {
            const plan = PLANS[id]
            return (
              <Link key={id} href="/pricing" className={id === 'standard' ? s.miniPlanOn : s.miniPlan}>
                <span className={s.miniName}>{plan.name}</span>
                <span className={s.miniPrice}>
                  ${plan.price === 0 ? '0' : plan.price}
                  <span className={s.miniPer}>{plan.price === 0 ? ' forever' : ' / mo'}</span>
                </span>
                <span className={s.miniLine}>{plan.bullets.slice(0, 3).join(' · ')}</span>
              </Link>
            )
          })}
        </div>
      </section>

      <Faq items={FAQ} />

      <section className={`page ${s.finalCta}`}>
        <h2 className={s.h2}>Put it on screen this Sunday.</h2>
        <p className={s.sectionLede}>Free to download. No account or card needed.</p>
        <div className={s.heroCta}>
          <Link href="/download" className={s.ctaPrimary}>
            Download AutoSermon
          </Link>
          <Link href="/docs" className={s.ctaSecondary}>
            Read the quickstart
          </Link>
        </div>
      </section>
    </>
  )
}
