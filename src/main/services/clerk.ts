/**
 * Signing in without leaving the app.
 *
 * The device-code flow sends the operator to a browser, which is the right
 * ceremony for a shared media-desk machine but a lot of it for someone typing
 * their own email on their own laptop. This talks to Clerk's Frontend API
 * directly so the form can live in the app.
 *
 * Why it runs in the main process rather than the renderer: the Frontend API
 * is built for browsers and checks the request origin, which an Electron
 * renderer cannot satisfy. From Node there is no origin and no CORS, so the
 * calls simply work — and the password never touches renderer code that a
 * misbehaving page could reach.
 *
 * Two things Clerk deliberately does NOT allow from here, both anti-abuse
 * measures worth respecting rather than working around:
 *
 *  - Creating an account. Sign-up requires a bot-check token that only a real
 *    browser can produce, so `/v1/client/sign_ups` answers
 *    `captcha_missing_token`. New accounts are made in the browser.
 *  - Google. Google refuses OAuth inside embedded web views, so that button
 *    opens the system browser too.
 *
 * The session token this produces is short-lived and is traded immediately for
 * a device refresh token at the gateway, which re-verifies it against Clerk's
 * keys. Nothing here is trusted on the app's word.
 */
import { tr } from '../../shared/i18n'
import { log } from '../log'

/**
 * Clerk pins its Frontend API behaviour to the calling SDK's version. A
 * version this high selects the current behaviour without shipping the SDK.
 */
const JS_VERSION = '5.999.0'
const TIMEOUT_MS = 15_000

export interface ClerkFactor {
  strategy: string
  emailAddressId?: string
  safeIdentifier?: string
}

/** What the caller has to do next, in the app's own vocabulary. */
export type SignInStep =
  | { kind: 'complete'; sessionToken: string }
  | { kind: 'code'; sentTo: string | null; reason: 'first' | 'second' }
  | { kind: 'password' }

export class ClerkError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
    this.name = 'ClerkError'
  }
}

interface Reply {
  status: number
  body: Record<string, unknown> | null
}

/**
 * One Frontend API conversation.
 *
 * Clerk tracks the client in a bearer token it returns on every reply, so the
 * whole exchange has to share an instance. The renderer only ever holds an
 * opaque handle to one of these.
 */
export class ClerkSession {
  private auth: string | null = null
  private signInId: string | null = null
  /** Factors the instance offered, so the caller need not re-ask. */
  private factors: ClerkFactor[] = []

  constructor(private readonly frontendApi: string) {}

  private async request(path: string, form?: Record<string, string>): Promise<Reply> {
    const url = `${this.frontendApi}${path}${path.includes('?') ? '&' : '?'}_clerk_js_version=${JS_VERSION}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      const res = await fetch(url, {
        method: form === undefined ? 'PUT' : 'POST',
        headers: {
          accept: 'application/json',
          ...(form !== undefined ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
          ...(this.auth ? { authorization: this.auth } : {})
        },
        body: form === undefined ? undefined : new URLSearchParams(form),
        signal: controller.signal
      })
      // Every reply carries the client context forward.
      const next = res.headers.get('authorization')
      if (next) this.auth = next

      const text = await res.text()
      let body: Record<string, unknown> | null = null
      try {
        body = text ? (JSON.parse(text) as Record<string, unknown>) : null
      } catch {
        body = null
      }
      return { status: res.status, body }
    } finally {
      clearTimeout(timer)
    }
  }

  /** Turns Clerk's error array into one sentence, keeping its own wording. */
  private static problem(reply: Reply): ClerkError {
    const errors = (reply.body?.errors ?? []) as Array<{
      long_message?: string
      message?: string
      code?: string
    }>
    const first = errors[0]
    if (first) {
      return new ClerkError(first.long_message ?? first.message ?? tr('Sign-in failed. Try again.'), first.code ?? 'unknown')
    }
    if (reply.status === 0) return new ClerkError(tr('Could not reach the sign-in service. Check the internet connection.'), 'network')
    return new ClerkError(tr('Sign-in failed. Try again.'), 'unknown')
  }

  private static asFactors(raw: unknown): ClerkFactor[] {
    if (!Array.isArray(raw)) return []
    return raw.map((f) => {
      const o = f as Record<string, unknown>
      return {
        strategy: String(o.strategy ?? ''),
        emailAddressId: typeof o.email_address_id === 'string' ? o.email_address_id : undefined,
        safeIdentifier: typeof o.safe_identifier === 'string' ? o.safe_identifier : undefined
      }
    })
  }

  /** Opens the client context Clerk hangs the rest of the flow off. */
  async open(): Promise<void> {
    const reply = await this.request('/v1/client')
    if (reply.status >= 400) throw ClerkSession.problem(reply)
  }

  /**
   * Starts a sign-in.
   *
   * Sends the password straight away when one was typed — Clerk accepts
   * identifier and password in a single call, which saves a round trip on the
   * common path. When the account has no password, or asks for more, the
   * returned step says what to do instead.
   */
  async begin(email: string, password: string): Promise<SignInStep> {
    const form: Record<string, string> = { identifier: email }
    if (password) {
      form.strategy = 'password'
      form.password = password
    }
    const reply = await this.request('/v1/client/sign_ins', form)
    if (reply.status >= 400) throw ClerkSession.problem(reply)

    const response = (reply.body?.response ?? {}) as Record<string, unknown>
    this.signInId = String(response.id ?? '')
    this.factors = ClerkSession.asFactors(response.supported_first_factors)
    // Leaving the password blank is a request for the emailed code, not an
    // invitation to ask for a password again.
    return this.step(response, { preferCode: !password })
  }

  /** Asks Clerk to email a code, for whichever factor is outstanding. */
  async sendCode(which: 'first' | 'second'): Promise<SignInStep> {
    if (!this.signInId) throw new ClerkError(tr('The sign-in expired. Start again.'), 'no_attempt')

    if (which === 'second') {
      const reply = await this.request(`/v1/client/sign_ins/${this.signInId}/prepare_second_factor`, {
        strategy: 'email_code'
      })
      if (reply.status >= 400) throw ClerkSession.problem(reply)
      return this.step((reply.body?.response ?? {}) as Record<string, unknown>)
    }

    const factor = this.factors.find((f) => f.strategy === 'email_code')
    if (!factor?.emailAddressId) {
      throw new ClerkError(tr('That account cannot be signed in with an emailed code.'), 'no_email_factor')
    }
    const reply = await this.request(`/v1/client/sign_ins/${this.signInId}/prepare_first_factor`, {
      strategy: 'email_code',
      email_address_id: factor.emailAddressId
    })
    if (reply.status >= 400) throw ClerkSession.problem(reply)
    return this.step((reply.body?.response ?? {}) as Record<string, unknown>)
  }

  /** Submits an emailed code against whichever factor asked for it. */
  async submitCode(code: string, which: 'first' | 'second'): Promise<SignInStep> {
    if (!this.signInId) throw new ClerkError(tr('The sign-in expired. Start again.'), 'no_attempt')
    const path = which === 'second' ? 'attempt_second_factor' : 'attempt_first_factor'
    const reply = await this.request(`/v1/client/sign_ins/${this.signInId}/${path}`, {
      strategy: 'email_code',
      code
    })
    if (reply.status >= 400) throw ClerkSession.problem(reply)
    return this.step((reply.body?.response ?? {}) as Record<string, unknown>)
  }

  /** Sends a password-reset code to the account's email. */
  async beginReset(email: string): Promise<SignInStep> {
    const reply = await this.request('/v1/client/sign_ins', {
      identifier: email,
      strategy: 'reset_password_email_code'
    })
    if (reply.status >= 400) throw ClerkSession.problem(reply)
    const response = (reply.body?.response ?? {}) as Record<string, unknown>
    this.signInId = String(response.id ?? '')
    this.factors = ClerkSession.asFactors(response.supported_first_factors)
    return { kind: 'code', sentTo: email, reason: 'first' }
  }

  /** Completes a reset by setting the new password with the emailed code. */
  async submitReset(code: string, password: string): Promise<SignInStep> {
    if (!this.signInId) throw new ClerkError(tr('The password reset expired. Start again.'), 'no_attempt')
    const reply = await this.request(`/v1/client/sign_ins/${this.signInId}/attempt_first_factor`, {
      strategy: 'reset_password_email_code',
      code,
      password
    })
    if (reply.status >= 400) throw ClerkSession.problem(reply)
    return this.step((reply.body?.response ?? {}) as Record<string, unknown>)
  }

  /**
   * Reads a sign-in attempt and says what is still needed.
   *
   * On completion it fetches a session token, because that is the only thing
   * the gateway will accept.
   */
  private async step(
    response: Record<string, unknown>,
    opts: { preferCode?: boolean } = {}
  ): Promise<SignInStep> {
    const status = String(response.status ?? '')

    if (status === 'complete') {
      const sessionId = String(response.created_session_id ?? '')
      if (!sessionId) throw new ClerkError(tr('Sign-in failed. Try again.'), 'no_session')
      return { kind: 'complete', sessionToken: await this.token(sessionId) }
    }

    if (status === 'needs_second_factor') {
      const second = ClerkSession.asFactors(response.supported_second_factors)
      const email = second.find((f) => f.strategy === 'email_code')
      return { kind: 'code', sentTo: email?.safeIdentifier ?? null, reason: 'second' }
    }

    if (status === 'needs_first_factor') {
      this.factors = ClerkSession.asFactors(response.supported_first_factors)
      const verification = response.first_factor_verification as Record<string, unknown> | null
      // A prepared email_code means the message is already sent.
      if (verification && String(verification.strategy ?? '') === 'email_code') {
        const email = this.factors.find((f) => f.strategy === 'email_code')
        return { kind: 'code', sentTo: email?.safeIdentifier ?? null, reason: 'first' }
      }
      const hasEmailCode = this.factors.some((f) => f.strategy === 'email_code')
      if (opts.preferCode && hasEmailCode) return this.sendCode('first')
      if (this.factors.some((f) => f.strategy === 'password')) return { kind: 'password' }
      if (hasEmailCode) return this.sendCode('first')
      throw new ClerkError(tr('That account cannot be signed in from the app. Use the browser instead.'), 'unsupported')
    }

    if (status === 'needs_identifier') {
      throw new ClerkError(tr('Enter the email address on the account.'), 'needs_identifier')
    }

    log.warn(`clerk: unexpected sign-in status "${status}"`)
    throw new ClerkError(tr('Sign-in could not be completed here. Use the browser instead.'), 'unsupported')
  }

  /** Mints a short-lived JWT for the session, for the gateway to verify. */
  private async token(sessionId: string): Promise<string> {
    const reply = await this.request(`/v1/client/sessions/${sessionId}/tokens`, {})
    if (reply.status >= 400) throw ClerkSession.problem(reply)
    const jwt = reply.body?.jwt
    if (typeof jwt !== 'string' || !jwt) throw new ClerkError(tr('Sign-in failed. Try again.'), 'no_token')
    return jwt
  }
}
