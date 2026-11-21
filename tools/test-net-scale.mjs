// Large-room test for src/stack/net.js: every member runs the real joinRoom()
// wrapper on top of the real lumamesh.js client, in one Node process.
//
//   node tools/test-net-scale.mjs [members=150] [linkLimit=12]
//   LUMAMESH=../../lumamesh   checkout to take lumamesh.js and its sim harness from
//
// Real: all of net.js, all of lumamesh's room, overlay, forwarding, roster and
// pacing code, its relay-message encryption, and a relay stand-in that follows
// lobby.go (sampled joins above JOIN_SAMPLE_OVER, rate limit). Not real: WebRTC.
// Links are simulated by lumamesh/tests/sim/fake-webrtc.mjs, so this checks the
// protocol and how net.js uses it, not NAT traversal or real latency.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const N = Number(process.argv[2] || 150)
const LIMIT = Number(process.argv[3] || 12)
const env = (k, d) => (process.env[k] ? Number(process.env[k]) : d)
const lm = path.resolve(process.env.LUMAMESH || '../../lumamesh')
const netFile = path.resolve(process.env.NET_JS || 'src/stack/net.js')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-net-'))

const { FakeRTCPeerConnection, sim } = await import(pathToFileURL(path.join(lm, 'tests/sim/fake-webrtc.mjs')).href)
const { MockRelay } = await import(pathToFileURL(path.join(lm, 'tests/join/mock-relay.js')).href)
globalThis.RTCPeerConnection = FakeRTCPeerConnection

// LUMAMESH_JS: test another build of the client, e.g. the inscription's exact bytes
const lmFile = path.resolve(process.env.LUMAMESH_JS || path.join(lm, 'lumamesh.js'))
const lmSrc = fs.readFileSync(lmFile, 'utf8')
// a minified build renames Network; connect() is always `new <Network>(opts)` then `_connect()`
const netClass = /\bclass Network\b/.test(lmSrc)
  ? 'Network'
  : lmSrc.match(/function \w+\(\w+\)\{const \w+=new ([\w$]+)\(\w+\);return await \w+\._connect\(\)/)?.[1]
if (!netClass) throw new Error(`cannot find the Network class in ${lmFile}`)
fs.writeFileSync(path.join(tmp, 'lumamesh.mjs'), lmSrc + `\nexport { ${netClass === 'Network' ? 'Network' : netClass + ' as Network'} };`)
const { Network, VERSION } = await import(pathToFileURL(path.join(tmp, 'lumamesh.mjs')).href)

// net.js imports the on-chain loader; point it at the client loaded above
const netSrc = fs
  .readFileSync(netFile, 'utf8')
  .replace(/import \* as sdk from '\.\/sdk\.js'/, 'const sdk = { lumamesh: async () => globalThis.__lumamesh }')
fs.writeFileSync(path.join(tmp, 'net.mjs'), netSrc)
const { joinRoom } = await import(pathToFileURL(path.join(tmp, 'net.mjs')).href)

const relay = new MockRelay()
relay.sampleOver = env('JOIN_SAMPLE_OVER', 64)
relay.sample = env('JOIN_SAMPLE', 32)
relay.enforceRateLimit = true

const hex = () => 'p_' + Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
const opts = { directPeerLimit: LIMIT, gossipBeaconMs: env('BEACON_MS', 4000), reconcileIntervalMs: env('RECONCILE_MS', 15000) }
globalThis.__lumamesh = {
  async connect(o) {
    const net = new Network(Object.assign({}, opts, o))
    const id = hex()
    relay.attach(net, id)
    net._iceServers = [{ urls: 'sim:' + id }]
    return net
  },
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const dist = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? `min ${s[0]}, median ${s[s.length >> 1]}, max ${s[s.length - 1]}` : 'none'
}
const t0 = Date.now()
const at = () => ((Date.now() - t0) / 1000).toFixed(0) + ' s'
const checks = []
const check = (name, ok, detail) => {
  checks.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`)
}

console.log(`lumamesh ${VERSION} from ${lmFile}\nnet.js from ${netFile}`)
console.log(`${N} players, ${LIMIT} links each; relay samples joins above ${relay.sampleOver} members (${relay.sample} per join)\n`)

// ---- join -------------------------------------------------------------------
const players = []
let errors = 0
let firstError = ''
const present = new Set()
async function join(i) {
  try {
    const g = await joinRoom('nexus-stack-bitmap-840000', { nick: 'm' + i, hz: 10 })
    g.i = i
    g.pings = new Map()
    g.wrongLeaves = 0
    g.on('ping', (d) => g.pings.set(d.n, (g.pings.get(d.n) || 0) + 1))
    g.on('leave', (p) => {
      if (present.has(p.id)) g.wrongLeaves++
    })
    present.add(g.id)
    players.push(g)
  } catch (e) {
    errors++
    firstError ||= String(e?.message || e)
  }
}
const JPS = env('JOINS_PER_SEC', 20)
for (let i = 0; i < N; i++) {
  join(i)
  if (i % JPS === JPS - 1) await sleep(1000)
}
while (players.length + errors < N) await sleep(100)
console.log(`all joined at ${at()}, ${errors} errors${firstError ? ' (' + firstError + ')' : ''}`)

// every player moves every tick, like a game loop calling setState()
let tick = 0
const loop = setInterval(() => {
  tick++
  for (const g of players) if (present.has(g.id)) g.setState({ x: g.i, y: 0, z: tick, r: 0 })
}, 50)

const SETTLE = env('SETTLE_S', 60)
let knowAt = null
for (let s = 0; s < SETTLE && !knowAt; s += 2) {
  await sleep(2000)
  if (players.every((g) => g.peers.size === players.length - 1)) knowAt = at()
}
check(
  'every player lists every other player in room.peers',
  !!knowAt,
  knowAt ? `at ${at()}` : `known: ${dist(players.map((g) => g.peers.size))} of ${players.length - 1}`,
)
check('room.size reports the whole room', players.every((g) => g.size === players.length), `size ${dist(players.map((g) => g.size))}`)
const sampled = players.filter((g) => g.raw._sampled).length
console.log(`      joins answered with a sample: ${sampled}`)

// ---- game state ---------------------------------------------------------------
await sleep(3000)
const open = (g) => [...g.raw.peers.values()].filter((p) => p.isOpen).map((p) => p.id)
const byId = new Map(players.map((g) => [g.id, g]))
let linkedFresh = 0
let linkedTotal = 0
let hopFresh = 0
let hopTotal = 0
const freshCounts = []
for (const g of players) {
  const links = new Set(open(g))
  const oneHop = new Set()
  for (const l of links) for (const x of open(byId.get(l) || { raw: { peers: new Map() } })) if (x !== g.id && !links.has(x)) oneHop.add(x)
  let fresh = 0
  for (const p of g.peers.values()) {
    const last = p.buffer[p.buffer.length - 1]
    const ok = !!last && performance.now() - last.at < 1500 && p.sample() !== null
    if (ok) fresh++
    if (links.has(p.id)) ((linkedTotal += 1), (linkedFresh += ok ? 1 : 0))
    else if (oneHop.has(p.id)) ((hopTotal += 1), (hopFresh += ok ? 1 : 0))
  }
  freshCounts.push(fresh)
}
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '-')
console.log(`      links per player: ${dist(players.map((g) => open(g).length))}`)
check('live state from every linked player', linkedFresh / linkedTotal > 0.99, `${linkedFresh}/${linkedTotal} = ${pct(linkedFresh, linkedTotal)}`)
check('live state from players one neighbour away', hopFresh / hopTotal > 0.95, `${hopFresh}/${hopTotal} = ${pct(hopFresh, hopTotal)}`)
console.log(`      players with live state, per player: ${dist(freshCounts)} of ${players.length - 1}`)

// ---- reliable events --------------------------------------------------------------
const sender = players[Math.floor(players.length / 3)]
await sender.emit('ping', { n: 1 })
await sleep(5000)
const others = players.filter((g) => g !== sender)
const once = others.filter((g) => g.pings.get(1) === 1).length
const dup = others.filter((g) => g.pings.get(1) > 1).length
check('room.emit() reaches every player exactly once', once === others.length, `once ${once}/${others.length}, duplicated ${dup}`)
check('no player was reported as leaving while still in the room', players.every((g) => g.wrongLeaves === 0), `${players.reduce((s, g) => s + g.wrongLeaves, 0)} wrong leave events`)

// ---- churn ------------------------------------------------------------------------
const leaving = players.filter((g, i) => i % 5 === 0 && g !== sender)
const gone = new Set(leaving.map((g) => g.id))
for (const id of gone) present.delete(id)
const tl = Date.now()
for (const g of leaving) g.leave()
const rest = players.filter((g) => !gone.has(g.id))
const stale = () => rest.reduce((s, g) => s + [...g.peers.keys()].filter((id) => gone.has(id)).length, 0)
const LEAVE_S = env('LEAVE_LIMIT_S', 120)
while (stale() && (Date.now() - tl) / 1000 < LEAVE_S) await sleep(1000)
const left = stale()
if (left) {
  const inMesh = rest.reduce((s, g) => s + [...g.peers.keys()].filter((id) => gone.has(id) && g.raw.members?.has(id)).length, 0)
  console.log(`      of the stale entries, lumamesh itself still lists ${inMesh}; the rest are net.js only`)
}
check(
  `${leaving.length} players leaving at once fire 'leave' everywhere`,
  left === 0,
  left ? `${left} stale entries after ${LEAVE_S} s` : `clean after ${((Date.now() - tl) / 1000).toFixed(0)} s`,
)
const missing = rest.reduce((s, g) => s + (rest.length - 1 - [...g.peers.keys()].filter((id) => !gone.has(id)).length), 0)
check('nobody still in the room was dropped', missing === 0 && rest.every((g) => g.wrongLeaves === 0), `${missing} missing entries`)
const s2 = rest[3]
await s2.emit('ping', { n: 2 })
await sleep(5000)
const o2 = rest.filter((g) => g !== s2)
check('room.emit() after the churn reaches everyone once', o2.every((g) => g.pings.get(2) === 1), `${o2.filter((g) => g.pings.get(2) === 1).length}/${o2.length}`)

clearInterval(loop)
const failed = checks.filter((c) => !c.ok).length
console.log(`\n${failed ? failed + ' failed' : 'all passed'} in ${at()}; relay requests ${relay.requests.length} (${(relay.requests.length / N).toFixed(1)} per player), rate-limited ${relay.rateLimited}, sim frames ${sim.frames}`)
for (const g of rest) g.leave()
process.exit(failed ? 1 : 0)
