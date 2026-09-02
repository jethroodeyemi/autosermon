/**
 * AutoSermon Cloud — the hosted tier.
 *
 * The service is not live yet, so an unconfigured install must fail honestly
 * rather than pretend: no models, and a completion error that tells the
 * operator exactly what to do. Once a key exists the endpoint speaks the
 * OpenAI dialect at https://api.autosermon.app/v1/chat.
 */
import type { AiCompletionResponse, AiModelInfo } from '@shared/types'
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
    // No key means no account: an empty list is the truthful answer, and the
    // Settings panel renders its "Unable to load / Retry" state from it.
    if (!key) return []
    const models = await openaiListModels(options(key, baseUrl))
    return models.length
      ? models
      : [{ id: DEFAULT_MODELS.cloud, name: 'AutoSermon Standard', vision: true }]
  },

  complete: async (req, key, baseUrl, signal): Promise<AiCompletionResponse> => {
    if (!key) throw new AiError('cloud', CLOUD_NOT_CONNECTED)
    return openaiComplete(options(key, baseUrl), req, signal)
  }
}
