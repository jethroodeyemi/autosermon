/**
 * AutoSermon Cloud — the hosted tier.
 *
 * The service is not live (see `CLOUD_LIVE`), so this provider has no models
 * and every completion fails with a sentence that tells the operator to
 * choose another provider. Nothing selects it by default: the settings
 * sanitizer moves a saved choice of Cloud to "no provider". Once it is live
 * the endpoint speaks the OpenAI dialect at https://api.autosermon.app/v1/chat.
 */
import type { AiCompletionResponse, AiModelInfo } from '@shared/types'
import { CLOUD_LIVE } from '@shared/cloud'
import { openaiComplete, openaiListModels, type OpenAiCompatible } from './openai'
import {
  AiError,
  CLOUD_NOT_CONNECTED,
  DEFAULT_BASE_URLS,
  DEFAULT_MODELS,
  trimBase,
  type Provider,
  type ProviderKey
} from './providers'

const options = (key: ProviderKey, baseUrl?: string): OpenAiCompatible => ({
  provider: 'cloud',
  baseUrl: trimBase(baseUrl, DEFAULT_BASE_URLS.cloud),
  key,
  chatPath: '/chat',
  modelsPath: '/models'
})

export const cloudProvider: Provider = {
  id: 'cloud',
  name: 'AutoSermon Cloud',

  listModels: async (key, baseUrl): Promise<AiModelInfo[]> => {
    // No service, or no account: an empty list is the truthful answer.
    if (!CLOUD_LIVE || !key) return []
    const models = await openaiListModels(options(key, baseUrl))
    return models.length
      ? models
      : [{ id: DEFAULT_MODELS.cloud, name: 'AutoSermon Standard', vision: true }]
  },

  complete: async (req, key, baseUrl, signal): Promise<AiCompletionResponse> => {
    if (!CLOUD_LIVE || !key) throw new AiError('cloud', CLOUD_NOT_CONNECTED)
    return openaiComplete(options(key, baseUrl), req, signal)
  }
}
