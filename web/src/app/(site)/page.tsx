/**
 * Home.
 *
 * The product frame near the top is a real static rendering of the app's own
 * layout rather than a screenshot: it stays honest when the interface moves,
 * and it costs nothing to load.
 */
import Link from 'next/link'
import { FAQ, FEATURES, STEPS } from '@/lib/content'
import { PLANS } from '@/lib/plans'
import { Faq } from '@/components/Faq'
import s from './home.module.css'

export default function HomePage(): React.JSX.Element {
  return (
    <>
      <section className={`page ${s.hero}`}>
        <Link href="/changelog" className={s.pill}>
          <span className={s.pillDot} aria-hidden />
          AutoSermon 2.0 is out
          <span className={s.pillArrow} aria-hidden>
            →
          </span>
        </Link>
        <h1 className={s.h1}>The verse is on screen before the pastor finishes the sentence.</h1>
        <p className={s.lede}>
          AutoSermon listens to the sermon, detects scripture references and paraphrases, and puts the right
          verse on your display. Slides, lyrics, timers and recording included.
        </p>
        <div className={s.heroCta}>
          <Link href="/download" className={s.ctaPrimary}>
            Download for free
          </Link>
          <Link href="/features" className={s.ctaSecondary}>
            See how it works
          </Link>
        </div>
        <span className={`mono ${s.heroMeta}`}>macOS · Windows · Linux · No card required</span>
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
              <span className={s.frameTabOn}>Service</span>
              <span>Bible</span>
              <span>Timer</span>
              <span>Recorder</span>
              <span>Settings</span>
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
                    <span className={s.detMeta}>Paraphrase · 94% match · KJV</span>
                  </span>
                  <span className={s.showing}>Showing</span>
                </div>
                <div className={s.detection}>
                  <span className={s.detCol}>
                    <strong className={s.detMuted}>Philippians 1:12–14</strong>
                    <span className={s.detMeta}>Context · detected 40s ago</span>
                  </span>
                  <span className={`mono ${s.detMeta}`}>↵ show</span>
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
          <h2 className={s.h2}>Everything the media desk needs, in one window.</h2>
          <p className={s.sectionLede}>
            Built for volunteers who get five minutes of training before the service starts.
          </p>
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
          <h2 className={s.h2}>Pricing that fits a church budget.</h2>
          <p className={s.sectionLede}>Start free on one device. Upgrade when the team grows.</p>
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
        <p className={s.sectionLede}>Free on one device, no card required.</p>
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
