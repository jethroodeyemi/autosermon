import type { Metadata } from 'next'
import { CONTACTS } from '@/lib/content'
import { prisma } from '@/lib/db'
import { ContactForm } from '@/components/ContactForm'
import c from './contact.module.css'

export const metadata: Metadata = {
  title: 'Contact — AutoSermon',
  description: 'Email AutoSermon about support, partnerships or the Scale plan.'
}

/**
 * The form is a real server action writing to `ContactMessage`. A contact page
 * that only pretends to send is worse than no contact page: someone with a
 * problem on a Sunday would believe they had reached us.
 */
async function submit(formData: FormData): Promise<{ ok: boolean; error?: string }> {
  'use server'

  const name = String(formData.get('name') ?? '').trim()
  const email = String(formData.get('email') ?? '').trim()
  const church = String(formData.get('church') ?? '').trim()
  const message = String(formData.get('message') ?? '').trim()

  if (!name || !email || !message) return { ok: false, error: 'Name, email and message are all required.' }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'That email address looks wrong.' }
  if (message.length > 5000) return { ok: false, error: 'That message is too long to send.' }

  try {
    await prisma.contactMessage.create({
      data: { name, email, church: church || null, message }
    })
    return { ok: true }
  } catch {
    return { ok: false, error: 'We could not record that just now. Email hello@autosermon.app instead.' }
  }
}

export default function ContactPage(): React.JSX.Element {
  return (
    <div className={`page ${c.wrap}`}>
      <div className={c.left}>
        <h1 className={c.h1}>Get in touch</h1>
        <p className={c.lede}>
          For a problem with the app, say which version you run (Settings → Version), which computer it is
          on, and what happened on screen.
        </p>

        <div className={c.contacts}>
          {CONTACTS.map((row) => (
            <div key={row.k} className={c.contact}>
              <span className={c.contactKey}>{row.k}</span>
              <span className={`mono ${c.contactVal}`}>{row.v}</span>
            </div>
          ))}
        </div>
      </div>

      <ContactForm action={submit} />
    </div>
  )
}
