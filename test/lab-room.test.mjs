// joinRoom() in a 1,000-player room, over the simulated partial mesh in
// lab/sim-mesh.js. Every player here is a real joinRoom() wrapper. This tests
// the stack's own multiplayer code at that size; it does not test Lumamesh,
// the relay or WebRTC. `npm run lab:bench` prints the costs.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { joinRoom } from '../src/stack/net.js'
import { createSimMesh } from '../lab/sim-mesh.js'

const N = 1000

async function fill(sim, n = N) {
  const rooms = []
  for (let i = 0; i < n; i++) rooms.push(await joinRoom('big', { nick: 'p' + i, mesh: sim }))
  return rooms
}
const leaveAll = (rooms) => rooms.forEach((r) => r.leave())

test('1,000 players all see each other while each holds only a few links', async (t) => {
  const sim = createSimMesh({ degree: 6 })
  const rooms = await fill(sim)
  t.after(() => leaveAll(rooms))

  for (const room of rooms) {
    assert.equal(room.peers.size, N - 1)
    assert.equal(room.size, N)
  }
  const shape = sim.stats('big')
  assert.ok(shape.onePiece, 'no player is cut off')
  assert.ok(shape.linksPerMember < 8, `about 6 links each, got ${shape.linksPerMember}`)
  assert.ok(shape.links < shape.linksIfEveryoneLinked / 100, 'under 1% of the links a full mesh needs')
  assert.ok(shape.hopsMax <= 8, `a message crosses the room in a few hops, worst ${shape.hopsMax}`)
})

test('an event reaches all 999 others exactly once', async (t) => {
  const sim = createSimMesh({ degree: 6 })
  const rooms = await fill(sim)
  t.after(() => leaveAll(rooms))

  const got = new Map()
  for (const room of rooms) room.on('coin', (data, from) => got.set(room.id, [...(got.get(room.id) || []), [data.n, from]]))
  await rooms[0].emit('coin', { n: 7 })

  assert.equal(got.size, N - 1)
  assert.ok(!got.has(rooms[0].id), 'not echoed to the sender')
  for (const hits of got.values()) assert.deepEqual(hits, [[7, rooms[0].id]])
})

test("one player's movement reaches everyone, through neighbours or passed on", async (t) => {
  const sim = createSimMesh({ degree: 6 })
  const rooms = await fill(sim, 300)
  t.after(() => leaveAll(rooms))

  const mover = rooms[42]
  mover.setState({ x: 5, y: 0, z: -3 })
  const end = Date.now() + 2000
  const seenBy = () => rooms.filter((r) => r !== mover && r.peers.get(mover.id).buffer.length).length
  while (seenBy() < 299 && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
  assert.equal(seenBy(), 299)
  assert.deepEqual(rooms[0].peers.get(mover.id).sample(), { x: 5, y: 0, z: -3 })
  assert.ok(mover.raw.peers.size < 30, 'the mover is linked to a handful of them')
})

test('100 players leaving at once: the rest still see and reach each other', async (t) => {
  const sim = createSimMesh({ degree: 6 })
  const rooms = await fill(sim)
  const gone = rooms.splice(100, 100)
  t.after(() => leaveAll(rooms))

  const left = []
  rooms[0].on('leave', (p) => left.push(p.id))
  leaveAll(gone)

  assert.equal(left.length, 100)
  for (const room of rooms) assert.equal(room.peers.size, N - 101)
  assert.ok(sim.stats('big').onePiece, 'the overlay healed')

  let heard = 0
  for (const room of rooms) room.on('ping', () => heard++)
  await rooms[5].emit('ping')
  assert.equal(heard, N - 101)
})

test('a lossy network drops state packets but never events', async (t) => {
  const sim = createSimMesh({ degree: 6, loss: 0.1 })
  const rooms = await fill(sim, 200)
  t.after(() => leaveAll(rooms))

  let heard = 0
  for (const room of rooms) room.on('ping', () => heard++)
  await rooms[0].emit('ping')
  assert.equal(heard, 199, 'reliable: all arrive')

  await rooms[0].raw.broadcast({ k: 's', s: { x: 1 } }, { reliable: false })
  const arrived = rooms.filter((r) => r !== rooms[0] && r.peers.get(rooms[0].id).buffer.length).length
  assert.ok(sim.counters.dropped > 0 && arrived < 199 && arrived > 100, `some state lost on the way, ${arrived} of 199 arrived`)
})
