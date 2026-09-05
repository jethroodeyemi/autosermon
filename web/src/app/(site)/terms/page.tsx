import type { Metadata } from 'next'
import { LegalPage } from '../legal/LegalPage'
import { TERMS } from '@/lib/legal'

export const metadata: Metadata = {
  title: 'Terms — AutoSermon',
  description: 'The agreement between you and AutoSermon: your licence, plans and billing, allowances, and what happens if something goes wrong.'
}

export default function TermsPage(): React.JSX.Element {
  return <LegalPage doc={TERMS} />
}
