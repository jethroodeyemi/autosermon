import { AuthPanel } from '@/components/AuthPanel'

export const metadata = { title: 'Create account — AutoSermon' }
export const dynamic = 'force-dynamic'

export default async function SignUpPage({
  searchParams
}: {
  searchParams: Promise<{ next?: string }>
}): Promise<React.JSX.Element> {
  const { next } = await searchParams
  return <AuthPanel mode="sign-up" title="Create your account" next={next} />
}
