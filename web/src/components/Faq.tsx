'use client'

import { useState } from 'react'
import s from '@/app/(site)/home.module.css'

/** Accordion. One open at a time; the trigger is a real button so it is keyboard-operable. */
export function Faq({ items }: { items: Array<[string, string]> }): React.JSX.Element {
  const [open, setOpen] = useState(0)

  return (
    <section className={`page ${s.section}`}>
      <h2 className={s.h2}>Questions churches ask.</h2>
      <div className={s.faq}>
        {items.map(([q, a], i) => (
          <div key={q} className={s.faqItem}>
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
