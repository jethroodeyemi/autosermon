/**
 * Secrets typed into the assistant: taken out before anything is kept or
 * sent.
 *
 * An API key, a PIN or a password belongs in Settings, where it is stored
 * encrypted and never shown again. Typed into the drawer it would be sent to
 * the model provider on this turn and every turn after, kept in the
 * conversation, and copied with the transcript. So it is replaced here,
 * before the question is stored, with a note saying what was there; the
 * assistant is told to send the operator to the right Settings page, and the
 * drawer shows the question with the secret masked.
 */
import type { AiProviderId } from '@shared/types'

export interface SecretFound {
  kind: 'apiKey' | 'pin' | 'password' | 'token'
  provider?: AiProviderId
  /** The Settings page it is entered on. */
  page: 'ai' | 'network' | 'account'
  /** For the note: "an OpenAI API key". */
  what: string
}

interface Rule {
  pattern: RegExp
  /** The capture group holding the secret itself; the whole match when absent. */
  group?: number
  found: Omit<SecretFound, 'what'> & { what: string }
}

const RULES: Rule[] = [
  { pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/g, found: { kind: 'apiKey', provider: 'anthropic', page: 'ai', what: 'an Anthropic API key' } },
  { pattern: /\bsk-(?:proj-|svcacct-|None-)?[A-Za-z0-9_-]{16,}/g, found: { kind: 'apiKey', provider: 'openai', page: 'ai', what: 'an OpenAI API key' } },
  { pattern: /\bAIza[0-9A-Za-z_-]{30,}/g, found: { kind: 'apiKey', provider: 'gemini', page: 'ai', what: 'a Google API key' } },
  { pattern: /\bgsk_[A-Za-z0-9]{20,}/g, found: { kind: 'apiKey', provider: 'groq', page: 'ai', what: 'a Groq API key' } },
  {
    pattern: /\b(?:api[\s_-]?key|access[\s_-]?token|token|secret|bearer)\b\s*(?:is|=|:|to|as)?\s*["']?([A-Za-z0-9_\-.]{16,})/gi,
    group: 1,
    found: { kind: 'token', page: 'ai', what: 'a key or token' }
  },
  {
    pattern: /\b(?:pin|pin\s*code|passcode|pass\s*code)\b\s*(?:number\s*)?(?:is|=|:|to|as|of)?\s*["']?(\d{3,10})\b/gi,
    group: 1,
    found: { kind: 'pin', page: 'network', what: 'a PIN' }
  },
  {
    // A connecting word is required: "reset my password" names no password.
    pattern: /\b(?:password|passphrase|pwd)\b\s*(?:is|=|:|to|as)\s*["']?([^\s"']{3,})/gi,
    group: 1,
    found: { kind: 'password', page: 'account', what: 'a password' }
  }
]

/** The text with every secret replaced by `replace(found)`, and what was found. */
export const redactSecrets = (
  text: string,
  replace: (found: SecretFound) => string = (f) => `[${f.what} was removed and not kept]`
): { text: string; found: SecretFound[] } => {
  const found: SecretFound[] = []
  let out = text
  for (const rule of RULES) {
    out = out.replace(rule.pattern, (match: string, ...groups: unknown[]) => {
      const secret = rule.group ? String(groups[rule.group - 1] ?? '') : match
      if (!secret || secret.startsWith('[')) return match
      const hit: SecretFound = { ...rule.found }
      found.push(hit)
      return rule.group ? match.replace(secret, replace(hit)) : replace(hit)
    })
  }
  return { text: out, found }
}

/** Whether a value an action was given carries a secret (so it is never stored). */
export const holdsSecret = (value: unknown): boolean => {
  if (typeof value === 'string') return redactSecrets(value).found.some((f) => f.kind === 'apiKey')
  if (Array.isArray(value)) return value.some(holdsSecret)
  if (value && typeof value === 'object') return Object.values(value).some(holdsSecret)
  return false
}
