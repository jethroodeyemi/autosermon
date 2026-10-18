/**
 * What each provider is sent, by the model it is sent to.
 *
 * OpenAI's reasoning models (o-series, gpt-5) and Anthropic's newer ones
 * refuse parameters the older ones take, as a 400 on the whole request: with
 * one of them picked in Settings every AI feature failed. And a conversation
 * with a model that thinks has to give its thinking back, as it was sent,
 * for the rest of the request it was written in.
 */
import { describe, expect, it } from 'vitest'
import { isReasoningModel, openaiBody } from '../../src/main/services/ai/openai'
import { acceptsTemperature, anthropicBody, thinksByDefault, toAnthropicMessages } from '../../src/main/services/ai/anthropic'
import type { AiCompletionRequest, AiMessage } from '../../src/shared/types'

const ask = (over: Partial<AiCompletionRequest>): AiCompletionRequest => ({
  provider: 'openai',
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: 'Two lines about grace.' }],
  temperature: 0.2,
  maxTokens: 600,
  ...over
})

describe('OpenAI', () => {
  it('sends a reasoning model max_completion_tokens with room to think, and no temperature', () => {
    for (const model of ['o1', 'o3', 'o4-mini', 'gpt-5', 'gpt-5-mini', 'gpt-5.1', 'openai/gpt-5']) {
      expect(isReasoningModel(model), model).toBe(true)
      const body = openaiBody(ask({ model }))
      expect(body.max_tokens, model).toBeUndefined()
      expect(body.temperature, model).toBeUndefined()
      expect(body.max_completion_tokens, model).toBeGreaterThanOrEqual(16_000)
    }
  })

  it('leaves the models that take them, and the other providers on the same wire, as they were', () => {
    for (const model of ['gpt-4o-mini', 'gpt-4.1', 'gpt-5-chat-latest', 'omni-moderation-latest']) {
      expect(isReasoningModel(model), model).toBe(false)
      expect(openaiBody(ask({ model }))).toMatchObject({ max_tokens: 600, temperature: 0.2 })
    }
    // Groq and Cloud share the body; a model id that looks like OpenAI's is not OpenAI's there.
    expect(openaiBody(ask({ provider: 'groq', model: 'gpt-5' }))).toMatchObject({ max_tokens: 600, temperature: 0.2 })
  })
})

describe('Anthropic', () => {
  it('sends a temperature only to a model that takes one', () => {
    for (const model of ['claude-sonnet-5', 'claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-fable-5-1']) {
      expect(acceptsTemperature(model), model).toBe(false)
      expect(anthropicBody(ask({ provider: 'anthropic', model })).temperature, model).toBeUndefined()
    }
    for (const model of ['claude-haiku-4-5', 'claude-sonnet-4-5-20250929', 'claude-opus-4-6', 'claude-3-5-sonnet-latest']) {
      expect(acceptsTemperature(model), model).toBe(true)
      expect(anthropicBody(ask({ provider: 'anthropic', model })).temperature, model).toBe(0.2)
    }
  })

  it('gives a model that thinks room to answer after thinking', () => {
    expect(thinksByDefault('claude-sonnet-5')).toBe(true)
    expect(thinksByDefault('claude-opus-4-8')).toBe(false)
    expect(anthropicBody(ask({ provider: 'anthropic', model: 'claude-sonnet-5' })).max_tokens).toBe(16_000)
    expect(anthropicBody(ask({ provider: 'anthropic', model: 'claude-haiku-4-5' })).max_tokens).toBe(600)
  })

  it('marks the instructions and the conversation so far for the cache, and leaves a plain prompt plain', () => {
    const head = 'You are the assistant. Rules…\nThe app now:\n'
    const messages: AiMessage[] = [
      { role: 'system', content: `${head}{"facts":1}`, stablePrefix: head.length },
      { role: 'user', content: 'Make a slide' }
    ]
    const tools = [{ name: 'act', description: 'Do one thing.', parameters: { type: 'object', properties: {} } }]
    const body = anthropicBody(ask({ provider: 'anthropic', model: 'claude-sonnet-5', messages, tools }))
    expect(body.system).toEqual([
      { type: 'text', text: head.trim(), cache_control: { type: 'ephemeral' } },
      { type: 'text', text: '{"facts":1}' }
    ])
    const wire = body.messages as Array<{ content: Array<Record<string, unknown>> }>
    expect(wire.at(-1)?.content.at(-1)?.cache_control).toEqual({ type: 'ephemeral' })

    const plain = anthropicBody(ask({ provider: 'anthropic', model: 'claude-haiku-4-5', messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }] }))
    expect(plain.system).toBe('Be brief.')
    expect(JSON.stringify(plain.messages)).not.toContain('cache_control')
  })

  it('gives this request’s thinking back as it came, and drops an earlier request’s', () => {
    const thought = { type: 'thinking', thinking: '', signature: 'sig-1' }
    const call = { id: 'toolu_1', name: 'read', args: { scope: 'props' } }
    const messages: AiMessage[] = [
      { role: 'user', content: 'First question' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'toolu_0', name: 'read', args: {} }],
        verbatim: { provider: 'anthropic', content: [{ type: 'thinking', thinking: '', signature: 'old' }, { type: 'tool_use', id: 'toolu_0', name: 'read', input: {} }] }
      },
      { role: 'tool', toolCallId: 'toolu_0', content: '{}' },
      { role: 'assistant', content: 'Done.' },
      { role: 'user', content: 'Second question' },
      {
        role: 'assistant',
        content: 'Looking.',
        toolCalls: [call],
        verbatim: {
          provider: 'anthropic',
          content: [thought, { type: 'text', text: 'Looking.', citations: null }, { type: 'tool_use', id: 'toolu_1', name: 'read', input: { scope: 'props' } }]
        }
      },
      { role: 'tool', toolCallId: 'toolu_1', content: '{"ok":true}' }
    ]
    const wire = toAnthropicMessages(messages).messages
    const assistants = wire.filter((m) => m.role === 'assistant')
    expect(JSON.stringify(assistants[0]), 'an earlier request’s thinking is not sent').not.toContain('thinking')
    expect(assistants.at(-1)?.content).toEqual([
      { type: 'thinking', thinking: '', signature: 'sig-1' },
      { type: 'text', text: 'Looking.' },
      { type: 'tool_use', id: 'toolu_1', name: 'read', input: { scope: 'props' } }
    ])
  })
})
