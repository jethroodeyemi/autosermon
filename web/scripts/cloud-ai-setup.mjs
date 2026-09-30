/**
 * Checks the AutoSermon Cloud AI key and puts it where the site reads it.
 *
 * DigitalOcean no longer creates model access keys through its API (the POST
 * answers 410), so the key is made by hand in the control panel and saved to
 * .secrets/do-inference.key at the repo root. This script then:
 *
 *   1. checks the key against DigitalOcean: the model list, then one tiny
 *      request each for plain text, JSON output, tool calling and an image,
 *      exactly as the gateway sends them (a fraction of a cent in all);
 *   2. writes DO_INFERENCE_KEY into web/.env.production;
 *   3. with --app, adds it to the DigitalOcean app `autosermon` (id in
 *      .secrets/do-app-id) as a RUN_TIME SECRET on the `web` service, which
 *      redeploys the site. No other app is touched: the script stops unless
 *      the app it reads is named `autosermon`.
 *
 * The key is never printed.
 *
 *   node scripts/cloud-ai-setup.mjs          # check, and write .env.production
 *   node scripts/cloud-ai-setup.mjs --app    # also set it on the DO app
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = resolve(WEB, '..')
const SECRETS = join(REPO, '.secrets')
const NL = String.fromCharCode(10)

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim() : '')

const KEY = read(join(SECRETS, 'do-inference.key'))
if (!KEY) {
  console.error('No key in .secrets/do-inference.key. Create a model access key in the DigitalOcean control panel and save it there.')
  process.exit(1)
}

// Kept equal to src/lib/ai.ts by hand; the script is plain JS so it runs without a build.
const MODEL = process.env.DO_INFERENCE_MODEL?.trim() || 'glm-5.3-flash'
const INFERENCE = 'https://inference.do-ai.run/v1'

/* ------------------------------------------------------------ 1. the key */

async function call(label, body) {
  const started = Date.now()
  const res = await fetch(`${INFERENCE}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_completion_tokens: 300, stream: false, ...body })
  })
  const ms = Date.now() - started
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  if (!res.ok) {
    const err = json?.error ?? json ?? {}
    console.log(`  ${label}: FAILED ${res.status} ${err.type ?? ''} ${String(err.message ?? text).slice(0, 160)}`)
    return null
  }
  const message = json?.choices?.[0]?.message ?? {}
  const usage = json?.usage ?? {}
  const thinking = message.reasoning_content ?? message.reasoning ?? null
  console.log(
    `  ${label}: ok in ${ms} ms, ${usage.prompt_tokens ?? '?'} in / ${usage.completion_tokens ?? '?'} out` +
      (thinking ? ', with reasoning text' : '')
  )
  return message
}

async function check() {
  console.log(`Checking the key against DigitalOcean (${MODEL})`)
  const list = await fetch(`${INFERENCE}/models`, { headers: { authorization: `Bearer ${KEY}` } })
  if (!list.ok) {
    console.error(`  model list: ${list.status}. The key was refused; check it was copied whole.`)
    process.exit(1)
  }
  const ids = ((await list.json()).data ?? []).map((m) => m.id)
  if (!ids.includes(MODEL)) {
    console.error(`  ${MODEL} is not available to this key. Scope the key to it, or to all models.`)
    process.exit(1)
  }
  console.log(`  model list: ok, ${MODEL} available`)
  // The model list needs no balance; every request does. --no-requests stores
  // a valid key before the team's Serverless Inference prepayment is added.
  if (process.argv.includes('--no-requests')) {
    console.log('  requests: skipped (--no-requests); they need a Serverless Inference balance')
    return
  }

  const results = []
  const plain = await call('plain text, reasoning off', {
    messages: [{ role: 'user', content: 'Say hello in three words.' }],
    reasoning_effort: 'none'
  })
  if (!plain) {
    // The gateway retries this way on its own; say whether it would work.
    results.push(await call('plain text, reasoning left on', { messages: [{ role: 'user', content: 'Say hello in three words.' }] }))
  } else results.push(plain)

  results.push(
    await call('JSON output', {
      messages: [
        { role: 'system', content: 'Reply with one JSON object {"book": string, "chapter": number} and nothing else.' },
        { role: 'user', content: 'Where is "For God so loved the world"?' }
      ],
      response_format: { type: 'json_object' },
      reasoning_effort: 'none'
    })
  )

  const tools = await call('tool calling', {
    messages: [{ role: 'user', content: 'Put John 3:16 on the screen.' }],
    tools: [
      {
        type: 'function',
        function: {
          name: 'show_verse',
          description: 'Shows a Bible verse on the projector',
          parameters: { type: 'object', properties: { reference: { type: 'string' } }, required: ['reference'] }
        }
      }
    ],
    tool_choice: 'auto',
    reasoning_effort: 'none'
  })
  if (tools && !tools.tool_calls?.length) console.log('  tool calling: answered, but called no tool')
  results.push(tools)

  // An 8x8 red PNG.
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAIAQMAAAD+wSzIAAAABlBMVEX/AAD///9BHTQRAAAAEUlEQVQI12P4z8DAwMAAAgAXAAH/8cPwXQAAAABJRU5ErkJggg=='
  results.push(
    await call('image input', {
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What colour is this image? One word.' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${png}` } }
          ]
        }
      ],
      reasoning_effort: 'none'
    })
  )

  if (results.some((r) => r === null)) {
    console.error('The key works, but not everything Cloud needs does; see above. A 402 means the team has no Serverless Inference balance.')
    process.exit(1)
  }
}

/* --------------------------------------------------- 2. .env.production */

function writeEnv() {
  const file = join(WEB, '.env.production')
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split(NL) : []
  const at = lines.findIndex((l) => l.trim().startsWith('DO_INFERENCE_KEY='))
  const line = `DO_INFERENCE_KEY="${KEY}"`
  if (at >= 0) lines[at] = line
  else {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    lines.push(line, '')
  }
  writeFileSync(file, lines.join(NL))
  console.log('Wrote DO_INFERENCE_KEY to web/.env.production')
}

/* ------------------------------------------------------ 3. the DO app */

async function setOnApp() {
  const token = read(join(SECRETS, 'do.token'))
  const appId = read(join(SECRETS, 'do-app-id'))
  if (!token || !appId) {
    console.error('Needs .secrets/do.token and .secrets/do-app-id.')
    process.exit(1)
  }
  const api = (path, init = {}) =>
    fetch(`https://api.digitalocean.com/v2${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) }
    })

  const got = await api(`/apps/${appId}`)
  if (!got.ok) {
    console.error(`Could not read the app: ${got.status}`)
    process.exit(1)
  }
  const { app } = await got.json()
  if (app?.spec?.name !== 'autosermon') {
    console.error(`App ${appId} is "${app?.spec?.name}", not autosermon. Stopping without changing anything.`)
    process.exit(1)
  }
  const spec = app.spec
  const web = (spec.services ?? []).find((s) => s.name === 'web')
  if (!web) {
    console.error('The app has no service named web. Stopping without changing anything.')
    process.exit(1)
  }
  web.envs = (web.envs ?? []).filter((e) => e.key !== 'DO_INFERENCE_KEY')
  web.envs.push({ key: 'DO_INFERENCE_KEY', value: KEY, type: 'SECRET', scope: 'RUN_TIME' })

  const put = await api(`/apps/${appId}`, { method: 'PUT', body: JSON.stringify({ spec }) })
  if (!put.ok) {
    console.error(`DigitalOcean refused the update: ${put.status} ${(await put.text()).slice(0, 200)}`)
    process.exit(1)
  }
  const updated = await put.json()
  const deployment = updated.app?.pending_deployment?.id ?? updated.app?.in_progress_deployment?.id ?? 'queued'
  console.log(`Set DO_INFERENCE_KEY (SECRET, RUN_TIME) on autosermon/web. Deployment: ${deployment}`)
}

await check()
writeEnv()
if (process.argv.includes('--app')) await setOnApp()
