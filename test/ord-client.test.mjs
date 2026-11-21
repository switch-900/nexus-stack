import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ordGet, ordJson, retryDelay } from '../tools/ord-client.js'

const response = (status, body = '', headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  arrayBuffer: async () => Buffer.from(body),
})

/** Replace fetch with a script of answers per host; records every URL asked. */
function withFetch(t, handler) {
  const calls = []
  const real = globalThis.fetch
  globalThis.fetch = async (url) => (calls.push(url), handler(url, calls.length))
  t.after(() => (globalThis.fetch = real))
  return calls
}

test('retryDelay: final answers are not retried', () => {
  for (const status of [400, 404, 500]) assert.equal(retryDelay(response(status), 0), null)
  assert.equal(retryDelay(response(403, '', { 'x-ratelimit-remaining': '42' }), 0), null, '403 with budget left is a refusal')
  assert.equal(retryDelay(response(403), 1), null, 'an unexplained 403 is retried once only')
})

test('retryDelay: rate limits wait for the window, capped, and back off when unhinted', () => {
  const now = 1_000_000
  assert.equal(retryDelay(response(429, '', { 'retry-after': '3' }), 0, now), 3000)
  assert.equal(retryDelay(response(403, '', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((now + 5000) / 1000) }), 0, now), 5000)
  assert.equal(retryDelay(response(429, '', { 'retry-after': '600' }), 0, now), 20_000, 'never hangs for minutes')
  assert.equal(retryDelay(response(503), 0, now), 1000)
  assert.equal(retryDelay(response(503), 2, now), 4000)
  assert.equal(retryDelay(response(403), 0, now), 1000)
})

test('ordGet: the first host that answers 200 wins, and later hosts are not asked', async (t) => {
  const calls = withFetch(t, () => response(200, 'hello', { 'content-type': 'text/plain' }))
  const out = await ordGet('/content/x', { hosts: ['https://a', 'https://b'] })
  assert.equal(out.status, 200)
  assert.equal(out.body.toString(), 'hello')
  assert.equal(out.type, 'text/plain')
  assert.equal(out.host, 'https://a')
  assert.deepEqual(calls, ['https://a/content/x'])
})

test('ordGet: falls through to the next host on an error or an unreachable server', async (t) => {
  const calls = withFetch(t, (url) => {
    if (url.startsWith('https://down')) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
    if (url.startsWith('https://nosats')) return response(404)
    return response(200, '{"id":"abc"}')
  })
  assert.deepEqual(await ordJson('/r/sat/1/at/-1', { hosts: ['https://down', 'https://nosats', 'https://good'] }), { id: 'abc' })
  assert.equal(calls.length, 3)
})

test('ordGet: when every host fails, an HTTP answer is reported over a network failure', async (t) => {
  withFetch(t, (url) => {
    if (url.startsWith('https://down')) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } })
    return response(404)
  })
  const out = await ordGet('/content/x', { hosts: ['https://down', 'https://b'] })
  assert.equal(out.status, 404)
  assert.equal(out.host, 'https://b')
  await assert.rejects(ordJson('/content/x', { hosts: ['https://down', 'https://b'] }), /404/)

  const none = await ordGet('/content/x', { hosts: ['https://down'] })
  assert.equal(none.status, 0)
  await assert.rejects(ordJson('/content/x', { hosts: ['https://down'] }), /ENOTFOUND/)
})

test('ordGet: a rate-limited request is retried on the same host and then succeeds', async (t) => {
  const calls = withFetch(t, (url, n) => (n < 3 ? response(429, '', { 'retry-after': '0.01' }) : response(200, 'ok')))
  const out = await ordGet('/r/blockheight', { hosts: ['https://a', 'https://b'] })
  assert.equal(out.status, 200)
  assert.deepEqual(calls, ['https://a/r/blockheight', 'https://a/r/blockheight', 'https://a/r/blockheight'])
})

test('ordGet: retries are bounded', async (t) => {
  const calls = withFetch(t, () => response(429, '', { 'retry-after': '0.005' }))
  const out = await ordGet('/r/blockheight', { hosts: ['https://a'], retries: 2 })
  assert.equal(out.status, 429)
  assert.equal(calls.length, 3, 'the first try plus two retries')
})

test('ordGet: a host whose window is spent is not asked again until it reopens', async (t) => {
  const times = []
  withFetch(t, () => {
    times.push(Date.now())
    const first = times.length === 1
    return response(200, 'ok', first ? { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((Date.now() + 300) / 1000) } : {})
  })
  await ordGet('/r/blockheight', { hosts: ['https://spent'] })
  await ordGet('/r/blocktime', { hosts: ['https://spent'] })
  assert.ok(times[1] - times[0] >= 250, `waited ${times[1] - times[0]} ms`)
})

test('ordGet: a dropped connection is asked again on the same host; a host that is not there is not', async (t) => {
  const calls = withFetch(t, (url, n) => {
    if (url.startsWith('https://gone')) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
    if (n < 3) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } })
    return response(200, 'ok')
  })
  const out = await ordGet('/content/x', { hosts: ['https://gone', 'https://flaky', 'https://never'] })
  assert.equal(out.status, 200)
  assert.deepEqual(calls, ['https://gone/content/x', 'https://flaky/content/x', 'https://flaky/content/x'])
})

test('retryDelay: a bot challenge is final', () => {
  assert.equal(retryDelay(response(403, '', { 'cf-mitigated': 'challenge' }), 0), null)
})
