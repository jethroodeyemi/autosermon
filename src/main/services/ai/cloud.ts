/**
 * AutoSermon Cloud — AI on the plan's credits.
 *
 * Talks to the site's gateway (the account's own, see `baseUrlFor`) with the
 * device's short-lived bearer token instead of an API key:
 *
 *   POST {gateway}/api/v1/ai/chat     an OpenAI-shaped chat body
 *   GET  {gateway}/api/v1/ai/models   one model, and the Test button
 *
 * The gateway chooses the model, caps the answer, checks the plan and credits
 * and meters the tokens, so this sends the request as it is and reads back
 * what it cost. A refusal (credits spent, subscription inactive, too many
 * requests) arrives as one sentence that names the fix, and `mapStatus` in
 * providers.ts shows it as it is.
 */
import type { AiCompletionResponse, AiModelInfo } from '@shared/types'
import { fromOpenAi, openaiBody, type WireChatResponse } from './openai'
import {
  AiError,
  CLOUD_NOT_CONNECTED,
  DEFAULT_BASE_URLS,
  asArray,
  asNumber,
  asRecord,
  asString,
  httpJson,
  trimBase,
  type Provider
} from './providers'

interface CloudBill {
  autosermon?: { credits?: unknown; used?: unknown }
}

const base = (baseUrl?: string): string => trimBase(baseUrl, DEFAULT_BASE_URLS.cloud)

export const cloudProvider: Provider = {
  id: 'cloud',
  name: 'AutoSermon Cloud',

  listModels: async (key, baseUrl): Promise<AiModelInfo[]> => {
    if (!key) throw new AiError('cloud', CLOUD_NOT_CONNECTED)
    const res = await httpJson<{ data?: unknown }>({
      provider: 'cloud',
      url: `${base(baseUrl)}/ai/models`,
      headers: { authorization: `Bearer ${key}` },
      timeoutMs: 20_000
    })
    const models: AiModelInfo[] = []
    for (const entry of asArray(res.data)) {
      const record = asRecord(entry)
      const id = asString(record?.id)
      if (!id) continue
      models.push({ id, name: asString(record?.name) || id, vision: record?.vision === true, embedding: false })
    }
    return models
  },

  complete: async (req, key, baseUrl, signal): Promise<AiCompletionResponse> => {
    if (!key) throw new AiError('cloud', CLOUD_NOT_CONNECTED)
    const res = await httpJson<WireChatResponse & CloudBill>({
      provider: 'cloud',
      url: `${base(baseUrl)}/ai/chat`,
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        ...(req.feature ? { 'x-autosermon-feature': req.feature } : {})
      },
      body: openaiBody(req),
      signal
    })
    const charged = asNumber(res.autosermon?.credits)
    const used = asNumber(res.autosermon?.used)
    return {
      ...fromOpenAi(res, req),
      ...(charged !== null && used !== null ? { credits: { charged, used } } : {})
    }
  }
}
