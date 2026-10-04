/**
 * A scripted OpenAI-compatible model, for driving the assistant end to end.
 *
 * Each chat request takes the next entry of the script: words, tool calls, or
 * a function of the request that decides them (to use an id the app put in
 * front of the model). Every request is kept, so a spec can check what the
 * model was sent — that an attachment was described, that a key typed in the
 * chat never left the app.
 */
import { createServer, type Server } from 'node:http'

export interface ScriptedCall {
  name: string
  args: Record<string, unknown>
}

export interface ScriptedReply {
  content?: string
  calls?: ScriptedCall[]
  /** Holds the answer this long, for a spec that presses Stop. */
  delayMs?: number
}

export interface ChatRequest {
  model?: string
  messages: Array<{ role: string; content: unknown; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string }>
  tools?: Array<{ function: { name: string } }>
  max_tokens?: number
}

export interface FakeModel {
  /** The base URL to give the openai provider: `${url}/v1`. */
  url: string
  requests: ChatRequest[]
  script: Array<ScriptedReply | ((req: ChatRequest) => ScriptedReply)>
  /** Every tool call it has made, with the id it gave each, in order. */
  issued: Array<ScriptedCall & { id: string }>
  /** The models /models lists; change it to make a provider gain or lose one. */
  models: string[]
  /** How many times /models was asked. */
  modelListCalls: number
  /**
   * Answers a request before the script is looked at, when it returns a
   * reply: the app's own AI features (proofreading, reading a run sheet)
   * ask the same model the assistant does, and are answered here without
   * taking the assistant's next scripted turn.
   */
  answer?: (req: ChatRequest) => ScriptedReply | null
  close: () => Promise<void>
}

/** A call to the assistant's `act` tool. */
export const act = (action: string, args: Record<string, unknown> = {}, explicit?: boolean): ScriptedCall => ({
  name: 'act',
  args: { action, args, ...(explicit === undefined ? {} : { explicit }) }
})

/** A call to its `read` tool. */
export const read = (scope: string, params: Record<string, unknown> = {}): ScriptedCall => ({ name: 'read', args: { scope, ...params } })

/** The text of every message of a request, for looking an id up in what the model was shown. */
export const textOf = (req: ChatRequest): string =>
  req.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''))).join('\n')

/** The results the window and the main process sent back, by the call they answer. */
export const toolResults = (req: ChatRequest): Array<Record<string, unknown>> =>
  req.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(String(m.content)) as Record<string, unknown>)

/** `models` is what /models lists: name a vision model ("gpt-4o-mini") for the features that read a picture. */
export async function startFakeModel(options: { models?: string[] } = {}): Promise<FakeModel> {
  const model: FakeModel = {
    url: '',
    requests: [],
    script: [],
    issued: [],
    models: options.models ?? ['fake-assistant'],
    modelListCalls: 0,
    close: async () => undefined
  }
  let calls = 0
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0]
      const json = (code: number, value: unknown): void => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      if (path.endsWith('/models')) {
        model.modelListCalls += 1
        return json(200, { data: model.models.map((id) => ({ id })) })
      }
      if (!path.endsWith('/chat/completions')) return json(404, { error: `no route for ${path}` })
      let body: ChatRequest = { messages: [] }
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ChatRequest
      } catch {
        // An unreadable body is answered like any other.
      }
      model.requests.push(body)
      const answered = model.answer?.(body) ?? null
      const next = answered ? null : model.script.shift()
      const reply: ScriptedReply = answered ?? (typeof next === 'function' ? next(body) : next ?? { content: 'OK.' })
      const message = {
        role: 'assistant',
        content: reply.content ?? null,
        ...(reply.calls?.length
          ? {
              tool_calls: reply.calls.map((c) => {
                const id = `fake-call-${++calls}`
                model.issued.push({ ...c, id })
                return { id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }
              })
            }
          : {})
      }
      const send = (): void => json(200, { model: 'fake-assistant', choices: [{ index: 0, finish_reason: 'stop', message }], usage: { prompt_tokens: 100, completion_tokens: 10 } })
      if (reply.delayMs) setTimeout(send, reply.delayMs)
      else send()
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as { port: number }
  model.url = `http://127.0.0.1:${port}`
  model.close = () => new Promise<void>((done) => server.close(() => done()))
  return model
}
