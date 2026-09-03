/**
 * Post-sign-in redirect targets.
 *
 * `next` arrives in a URL anyone can send, so this is an open-redirect
 * surface: "sign in to AutoSermon" that lands on someone else's site is a
 * credible phish. It is also load-bearing for device activation, which breaks
 * silently if the value is dropped.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_AFTER_AUTH, safeNext } from '../src/lib/next-url'

const BACKSLASH = String.fromCharCode(92)

describe('safeNext', () => {
  it('keeps a same-origin path', () => {
    expect(safeNext('/workspace/billing')).toBe('/workspace/billing')
  })

  it('keeps the activation path with its code', () => {
    // The flow the desktop app depends on.
    expect(safeNext('%2Factivate%3Fcode%3DMRR4-G4DT')).toBe('/activate?code=MRR4-G4DT')
  })

  it('falls back when absent or empty', () => {
    expect(safeNext(null)).toBe(DEFAULT_AFTER_AUTH)
    expect(safeNext(undefined)).toBe(DEFAULT_AFTER_AUTH)
    expect(safeNext('   ')).toBe(DEFAULT_AFTER_AUTH)
  })

  it('refuses to leave the site', () => {
    for (const hostile of [
      'https://evil.com',
      'http://evil.com/x',
      '//evil.com',
      `/${BACKSLASH}evil.com`,
      '/https:/evil.com',
      'javascript:alert(1)',
      '%2F%2Fevil.com'
    ]) {
      expect(safeNext(hostile), hostile).toBe(DEFAULT_AFTER_AUTH)
    }
  })

  it('does not decode twice', () => {
    // "%252F%252Fevil.com" decodes once to "%2F%2Fevil.com", which is not a
    // path and is rejected. Decoding again would yield "//evil.com".
    expect(safeNext('%252F%252Fevil.com')).toBe(DEFAULT_AFTER_AUTH)
  })

  it('survives a malformed escape instead of throwing', () => {
    expect(safeNext('%E0%A4%A')).toBe(DEFAULT_AFTER_AUTH)
  })
})

/**
 * Where the desktop app's three account buttons land.
 *
 * All three used to open the same sign-in form, so "Create an account" asked
 * people to sign in to an account they had not made yet, and Google needed a
 * second press once the page loaded. The intent now rides on the URL and
 * /activate routes on it.
 */
const BASE = process.env.TEST_BASE_URL ?? 'http://localhost:3000'

/**
 * Reachability is decided at module scope: `skipIf` is evaluated while tests
 * are collected, before any hook runs.
 */
const up: boolean = await fetch(`${BASE}/`)
  .then((r) => r.ok)
  .catch(() => false)

describe.skipIf(!up)('activation intent routing', () => {
  /** Follows no redirects, so the Location header is the assertion. */
  const landing = async (intent: string): Promise<string> => {
    const q = intent ? `&intent=${intent}` : ''
    const res = await fetch(`${BASE}/activate?code=AB12-CD34${q}`, { redirect: 'manual' })
    return res.headers.get('location') ?? ''
  }

  it('sends Create an account to the sign-up form', async () => {
    expect(await landing('signup')).toContain('/sign-up?')
  })

  it('asks the sign-in page to start Google straight away', async () => {
    const url = await landing('google')
    expect(url).toContain('/sign-in?')
    expect(url).toContain('sso=google')
  })

  it('falls back to plain sign-in', async () => {
    for (const intent of ['', 'signin', 'nonsense']) {
      const url = await landing(intent)
      expect(url, intent).toContain('/sign-in?')
      expect(url, intent).not.toContain('sso=')
    }
  })

  it('always carries the code back, whichever way it went', async () => {
    for (const intent of ['', 'signin', 'signup', 'google']) {
      const url = await landing(intent)
      const next = new URL(url, BASE).searchParams.get('next')
      expect(safeNext(next), intent).toBe('/activate?code=AB12-CD34')
    }
  })
})
