import type { Metadata } from 'next'
import { LegalPage } from '../legal/LegalPage'
import { PRIVACY } from '@/lib/legal'

export const metadata: Metadata = {
  title: 'Privacy — AutoSermon',
  description: 'What AutoSermon keeps on your computer, what your account holds, when sermon audio leaves the room, and the rights you have over all of it.'
}

export default function PrivacyPage(): React.JSX.Element {
  return <LegalPage doc={PRIVACY} />
}
