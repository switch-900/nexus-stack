// One place that knows which ord servers to ask and how.
// Used by the Vite plugin, verify, pin and the browser tools, so they can never disagree.
//
//   ORD_HOST=https://my-node:8080            one server
//   ORD_HOST=https://a.example,https://b.example   tried in order
//
// The server needs --index-sats for sat: refs.

export const DEFAULT_ORD_HOSTS = ['https://api.0rdinals.com', 'https://ordinals.com']

const MAX_WAIT = 20_000 // a dev server must not hang for a minute on one request
const OFFLINE = new Set(['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH']) // no point asking again
const closedUntil = new Map() // host -> time before which it will only refuse

export function ordHosts(value = process.env.ORD_HOST) {
  const list = Array.isArray(value) ? value : String(value || '').split(',')
  const hosts = list.map((h) => String(h).trim().replace(/\/+$/, '')).filter(Boolean)
  return hosts.length ? hosts : DEFAULT_ORD_HOSTS
}

/**
 * GET one /content or /r path. Hosts are tried in order and the first 200 wins.
 * Returns { status: 200, type, body, host } or { status, error, host } from the first host
 * (status 0 = no server could be reached at all).
 */
export async function ordGet(urlPath, { hosts = ordHosts(), timeoutMs = 20_000, retries = 3 } = {}) {
  let first = null
  for (const host of hosts) {
    let out
    for (let tries = 0; ; tries++) {
      try {
        // a host that said its window is spent is left alone until the window reopens,
        // so requests in flight together do not all retry into the same limit
        const closed = (closedUntil.get(host) || 0) - Date.now()
        if (closed > 0) await new Promise((r) => setTimeout(r, Math.min(closed, MAX_WAIT)))
        const res = await fetch(host + urlPath, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: '*/*' } })
        if (res.headers.get('x-ratelimit-remaining') === '0') {
          const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000
          if (reset > Date.now()) closedUntil.set(host, Math.min(reset, Date.now() + MAX_WAIT))
        }
        if (res.ok)
          return {
            status: 200,
            type: res.headers.get('content-type') || 'application/octet-stream',
            body: Buffer.from(await res.arrayBuffer()),
            host,
          }
        out = { status: res.status, error: `${host} answered ${res.status}`, host }
        // public ord hosts limit requests per window: wait it out instead of failing
        const wait = retryDelay(res, tries)
        if (wait === null || tries >= retries) break
        await new Promise((r) => setTimeout(r, wait))
      } catch (err) {
        const timeout = err.name === 'TimeoutError'
        out = { status: 0, error: timeout ? 'timeout' : err.cause?.code || err.message, host }
        // A public host drops the odd connection, and a megabyte block can run out of time:
        // ask again before moving on. A host that is not there at all is not asked twice.
        if (OFFLINE.has(out.error) || tries >= (timeout ? 1 : Math.min(retries, 2))) break
        await new Promise((r) => setTimeout(r, 500 * 3 ** tries))
      }
    }
    // an HTTP answer says more than a network failure
    if (!first || (first.status === 0 && out.status !== 0)) first = out
  }
  return first
}

/** Milliseconds to wait before asking again, or null when the answer is final. */
export function retryDelay(res, tries, now = Date.now()) {
  // a bot challenge is the same answer however often it is asked
  if (res.headers.get('cf-mitigated')) return null
  const remaining = res.headers.get('x-ratelimit-remaining')
  // 403 is also what a front end says when it will never serve scripts (a bot challenge):
  // retry it while the limit is spent, or once when the host does not say
  const limited = res.status === 429 || (res.status === 403 && (remaining === '0' || (remaining === null && tries === 0)))
  if (!limited && ![502, 503, 504].includes(res.status)) return null
  const after = Number(res.headers.get('retry-after'))
  const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000 - now
  const hinted = after > 0 ? after * 1000 : reset > 0 ? reset : 0
  return Math.min(hinted || 1000 * 2 ** tries, MAX_WAIT)
}

export async function ordJson(urlPath, options) {
  const out = await ordGet(urlPath, options)
  if (out.status !== 200) throw new Error(out.status ? String(out.status) : out.error)
  return JSON.parse(out.body.toString('utf8'))
}
