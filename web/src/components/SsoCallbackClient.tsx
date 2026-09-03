'use client'

import { useSearchParams } from 'next/navigation'
import { AuthenticateWithRedirectCallback } from '@clerk/nextjs'
import { safeNext } from '@/lib/next-url'

/**
 * Finishes the OAuth handshake and forwards on. Renders nothing.
 *
 * The destination rides along in `next` so a Google sign-in started from
 * device activation comes back to the activation page rather than dropping
 * the operator on the workspace with their code lost.
 */
export function SsoCallbackClient(): React.JSX.Element {
  const after = safeNext(useSearchParams().get('next'))
  return <AuthenticateWithRedirectCallback signInFallbackRedirectUrl={after} signUpFallbackRedirectUrl={after} />
}
