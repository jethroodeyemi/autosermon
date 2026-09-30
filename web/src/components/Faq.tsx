'use client'

import { useEffect, useState } from 'react'
import { faqId } from '@/lib/search'
import s from '@/app/(site)/home.module.css'

/**
 * Accordion. One open at a time; the trigger is a real button so it is keyboard-operable.
 *
 * Each question has an anchor, and a link to it (site search makes them)
 * opens its answer, on arrival and on a hash change.
 */
export function Faq({ items }: { items: Array<[string, string]> }): React.JSX.Element {
  const [open, setOpen] = useState(0)
  /** A linked question to bring into view once its answer is open. */
  const [linked, setLinked] = useState<string | null>(null)

  useEffect(() => {
    const openLinked = (): void => {
      const i = items.findIndex(([q]) => `#${faqId(q)}` === window.location.hash)
      if (i < 0) return
      setOpen(i)
      setLinked(faqId(items[i][0]))
    }
    openLinked()
    window.addEventListener('hashchange', openLinked)
    return () => window.removeEventListener('hashchange', openLinked)
  }, [items])

  // Opening one answer closes another, which moves the question the browser
  // already scrolled to; scroll again once the page has its final shape.
  useEffect(() => {
    if (!linked) return
    document.getElementById(linked)?.scrollIntoView()
    setLinked(null)
  }, [linked])

  return (
    <section className={`page ${s.section}`}>
      <h2 className={s.h2}>Questions churches ask.</h2>
      <div className={s.faq}>
        {items.map(([q, a], i) => (
          <div key={q} id={faqId(q)} className={s.faqItem}>
            <button
              type="button"
              className={s.faqQ}
              aria-expanded={open === i}
              onClick={() => setOpen(open === i ? -1 : i)}
            >
              {q}
              <span className={s.faqSign} aria-hidden>
                {open === i ? '−' : '+'}
              </span>
            </button>
            {open === i && <p className={s.faqA}>{a}</p>}
          </div>
        ))}
      </div>
    </section>
  )
}
