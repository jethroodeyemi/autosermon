import { AuthPanel } from '@/components/AuthPanel'

export const metadata = { title: 'Create your workspace — AutoSermon' }
export const dynamic = 'force-dynamic'

export default async function SignUpPage({
  searchParams
}: {
  searchParams: Promise<{ next?: string }>
}): Promise<React.JSX.Element> {
  const { next } = await searchParams
  return (
    <AuthPanel
      mode="sign-up"
      title="Create your workspace"
      sub="Free plan, one device, no card required."
      next={next}
    />
  )
}
