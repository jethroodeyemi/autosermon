/**
 * Groq — OpenAI-compatible, hosted on very fast inference hardware.
 *
 * This is the low-latency path used for anything that has to keep up with a
 * live service, so it reuses the OpenAI transport with a different base URL.
 */
import type { AiModelInfo } from '@shared/types'
import { openaiComplete, openaiListModels, type OpenAiCompatible } from './openai'
import { DEFAULT_BASE_URLS, trimBase, type Provider, type ProviderKey } from './providers'

const options = (key: ProviderKey, baseUrl?: string): OpenAiCompatible => ({
  provider: 'groq',
  baseUrl: trimBase(baseUrl, DEFAULT_BASE_URLS.groq),
  key
})

/** Groq hosts speech and guard models on the same list; keep the chat ones. */
const CHAT_ONLY = /^(llama|mixtral|gemma|qwen|deepseek|kimi|moonshot|compound|openai\/gpt|meta-llama)/i

export const groqProvider: Provider = {
  id: 'groq',
  name: 'Groq',

  listModels: async (key, baseUrl): Promise<AiModelInfo[]> => {
    const models = await openaiListModels(options(key, baseUrl))
    const chat = models.filter((model) => CHAT_ONLY.test(model.id))
    return (chat.length ? chat : models).map((model) => ({
      ...model,
      vision: model.vision || /llama-?4|scout|maverick|vision/i.test(model.id)
    }))
  },

  complete: (req, key, baseUrl, signal) => openaiComplete(options(key, baseUrl), req, signal)
}
