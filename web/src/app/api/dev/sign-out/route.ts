import { devSignOut } from '@/lib/auth'

export const runtime = 'nodejs'

export async function POST(): Promise<Response> {
  await devSignOut()
  return Response.json({ ok: true })
}
