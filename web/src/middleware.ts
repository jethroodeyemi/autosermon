/**
 * Clerk's request middleware.
 *
 * Without this, `auth()` cannot read the session cookie and answers null on
 * every server render. The failure is quiet and total: the app believes nobody
 * is ever signed in, device activation bounces back to the sign-in form even
 * with a live session, and that form then fails with "You're already signed
 * in" the moment it tries to start a second sign-in.
 *
 * `clerkMiddleware()` is exported directly rather than wrapped. Clerk hands
 * the session to the rest of the request through headers it sets on the
 * response it returns, and an extra async wrapper around it stopped `auth()`
 * seeing them.
 *
 * Nothing is protected here. Pages and route handlers do their own checks —
 * the workspace guard, `requireUser()`, the gateway's own token verification —
 * so this only has to make the session readable.
 */
import { clerkMiddleware } from '@clerk/nextjs/server'

export default clerkMiddleware()

export const config = {
  matcher: [
    // Everything except Next's internals and files with an extension, plus the
    // API routes, which need the session for the workspace-facing endpoints.
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)'
  ]
}
