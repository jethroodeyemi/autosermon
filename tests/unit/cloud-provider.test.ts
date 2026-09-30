/**
 * The desktop's AutoSermon Cloud provider against a stood-in gateway.
 *
 * `fetch` is replaced, so nothing leaves the machine. What is pinned: the
 * request goes to the account's gateway with the device token (never an API
 * key), names a plan feature when it serves one, and reads back what it cost;
 * and every refusal the gateway can send reaches the operator as the
 * gateway's own one-sentence fix, not a status code.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloudProvider } from '../../src/main/services/ai/cloud'
import { AiError, CLOUD_NOT_CONNECTED, CLOUD_UNREACHABLE } from '../../src/main/services/ai/providers'
import type { AiCompletionRequest } from '../../src/shared/types'

const BASE = 'http://gateway.test/api/v1'
const TOKEN = 'device-access-token'

const req = (over: Partial<AiCompletionRequest> = {}): AiCompletionRequest => ({
  provider: 'cloud',
  model: 'autosermon',
  messages: [{ role: 'user', content: 'Two lines about grace.' }],
  ...over
})

const reply = (status: number, body: unknown): Response =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': typeof body === 'string' ? 'text/html' : 'application/json' }
  })

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const signal = (): AbortSignal => new AbortController().signal

describe('a Cloud completion', () => {
  it('goes to the gateway’s chat route with the device token, and reads back the bill', async () => {
    fetchMock.mockResolvedValueOnce(
      reply(200, {
        model: 'glm-5.3-flash',
        choices: [{ message: { role: 'assistant', content: 'Grace upon grace.' } }],
        usage: { prompt_tokens: 40, completion_tokens: 6 },
        autosermon: { credits: 1, used: 101, allowance: 15000 }
      })
    )
    const res = await cloudProvider.complete(req({ maxTokens: 500, json: { type: 'object' } }), TOKEN, BASE, signal())
    expect(res.text).toBe('Grace upon grace.')
    expect(res.credits).toEqual({ charged: 1, used: 101 })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${BASE}/ai/chat`)
    const headers = init.headers as Record<string, string>
    expect(headers.authorization).toBe(`Bearer ${TOKEN}`)
    expect(headers['x-autosermon-feature']).toBeUndefined()
    const body = JSON.parse(String(init.body))
    expect(body.max_tokens).toBe(500)
    expect(body.response_format).toEqual({ type: 'json_object' })
  })

  it('names the plan feature a request serves, so the gateway can check it', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { choices: [{ message: { content: 'ok' } }] }))
    const res = await cloudProvider.complete(req({ feature: 'recapSlides' }), TOKEN, BASE, signal())
    const headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>
    expect(headers['x-autosermon-feature']).toBe('recapSlides')
    // No bill in the answer is no bill claimed.
    expect(res.credits).toBeUndefined()
  })

  it('refuses without a token, before any request', async () => {
    await expect(cloudProvider.complete(req(), null, BASE, signal())).rejects.toThrow(CLOUD_NOT_CONNECTED)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('what the operator reads when the gateway says no', () => {
  const refusal = async (status: number, body: unknown): Promise<AiError> => {
    fetchMock.mockResolvedValue(reply(status, body))
    try {
      await cloudProvider.complete(req(), TOKEN, BASE, signal())
    } catch (err) {
      return err as AiError
    }
    throw new Error('expected a refusal')
  }

  it.each([
    [402, 'This week’s AI credits are used up; upgrade to Standard or add an AI provider key.'],
    [403, 'Your AutoSermon subscription is inactive; update billing in the workspace.'],
    [403, 'Your Free plan covers 1 device for AutoSermon Cloud; sign one out in the workspace or upgrade.'],
    [429, 'Too many AI requests from this computer; try again in a minute.'],
    [401, 'Sign in again to use AutoSermon Cloud.']
  ])('%i: the gateway’s own sentence', async (status, error) => {
    const err = await refusal(status, { ok: false, error, code: 'x' })
    expect(err).toBeInstanceOf(AiError)
    expect(err.message).toBe(error)
    expect(err.status).toBe(status)
  })

  it('does not retry its own rate limit, which a retry only feeds', async () => {
    await refusal(429, { ok: false, error: 'Too many AI requests from this computer; try again in a minute.' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reads an HTML error page as the server being down, not as a sentence', async () => {
    const err = await refusal(502, '<html><body>Bad gateway</body></html>')
    expect(err.message).not.toContain('<html>')
    expect(err.message).toMatch(/AutoSermon Cloud is having trouble/)
  })

  it('says to check the connection when the gateway cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))
    await expect(cloudProvider.complete(req(), TOKEN, BASE, signal())).rejects.toThrow(CLOUD_UNREACHABLE)
  })
})

describe('the Cloud model list', () => {
  it('is what the gateway lists, with its vision flag kept for the schedule reader', async () => {
    fetchMock.mockResolvedValueOnce(
      reply(200, { data: [{ id: 'autosermon', name: 'AutoSermon Cloud', vision: true }], autosermon: { used: 3, allowance: 200 } })
    )
    const models = await cloudProvider.listModels(TOKEN, BASE)
    expect(models).toEqual([{ id: 'autosermon', name: 'AutoSermon Cloud', vision: true, embedding: false }])
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${BASE}/ai/models`)
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`)
  })
})
