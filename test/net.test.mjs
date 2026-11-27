// joinRoom() against a small in-memory stand-in for Lumamesh: every room member
// hears every broadcast. This tests the wrapper's own logic (who is a player,
// interpolation, send pacing, events). `npm run test:e2e` runs it through the
// real client and relay.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { joinRoom } from '../src/stack/net.js'

function makeMesh() {
  const rooms = new Map()
  const sent = [] // every broadcast: { from, payload, reliable }
  let count = 0
  const mesh = {
    async connect() {
      return {
        close() {},
        async joinRoom(roomId, { nick } = {}) {
          const id = 'p_' + String(++count).padStart(4, '0')
          if (!rooms.has(roomId)) rooms.set(roomId, new Map())
          const members = rooms.get(roomId)
          const handlers = new Map()
          const room = {
            roomId,
            peerId: id,
            nick,
            peers: new Map(),
            members: new Map(),
            get size() {
              return members.size
            },
            on: (type, fn) => handlers.set(type, [...(handlers.get(type) || []), fn]),
            fire: (type, arg) => (handlers.get(type) || []).forEach((fn) => fn(arg)),
            async broadcast(payload, { reliable } = {}) {
              sent.push({ from: id, payload, reliable })
              for (const other of members.values())
                if (other !== room) other.fire('message', { from: id, fromNick: nick, payload: structuredClone(payload) })
            },
            leave() {
              members.delete(id)
              for (const other of members.values()) (other.members.delete(id), other.fire('member-leave', { peerId: id }))
            },
            publish() {},
            unpublish() {},
          }
          for (const other of members.values()) {
            other.members.set(id, nick)
            other.fire('member-join', { peerId: id, nick })
            room.members.set(other.peerId, other.nick)
          }
          members.set(id, room)
          return room
        },
      }
    },
  }
  return { mesh, sent, rooms }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, ms = 2000) => {
  const end = Date.now() + ms
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting for: ' + fn)
    await wait(5)
  }
}

test('players appear by nick on both sides, including those already in the room', async (t) => {
  const { mesh } = makeMesh()
  const alice = await joinRoom('district', { nick: 'alice', mesh })
  const joined = []
  alice.on('join', (p) => joined.push(p.nick))
  const bob = await joinRoom('district', { nick: 'bob', mesh })
  t.after(() => (alice.leave(), bob.leave()))

  assert.deepEqual(joined, ['bob'])
  assert.deepEqual([...alice.peers.values()].map((p) => p.nick), ['bob'])
  assert.deepEqual([...bob.peers.values()].map((p) => p.nick), ['alice'])
  assert.equal(alice.size, 2)
  assert.equal(bob.peers.get(alice.id).sample(), null, 'no state before the first packet')
})

test('room ids are made safe for Lumamesh', async (t) => {
  const { mesh, rooms } = makeMesh()
  const room = await joinRoom(' my game/840000! ', { mesh })
  t.after(() => room.leave())
  assert.equal(room.roomId, 'my-game-840000')
  assert.deepEqual([...rooms.keys()], ['my-game-840000'])
})

test('state reaches the other player unreliably and is interpolated', async (t) => {
  const { mesh, sent } = makeMesh()
  const alice = await joinRoom('r', { mesh, hz: 100 })
  const bob = await joinRoom('r', { mesh, hz: 100, delayMs: 60 })
  t.after(() => (alice.leave(), bob.leave()))
  const seen = bob.peers.get(alice.id)

  alice.setState({ x: 0, name: 'a' })
  await until(() => seen.buffer.length === 1)
  assert.deepEqual(seen.sample(), { x: 0, name: 'a' }, 'one packet: that state as it is')

  alice.setState({ x: 10, name: 'b' })
  await until(() => seen.buffer.length === 2)
  // place the two packets around "60 ms ago", where bob samples, so the result
  // does not depend on how quickly this machine got here
  const now = performance.now()
  seen.buffer[0].at = now - 1060
  seen.buffer[1].at = now + 940
  const mid = seen.sample()
  assert.ok(mid.x > 4 && mid.x < 6, `x interpolated, got ${mid.x}`)
  assert.equal(mid.name, 'b', 'values that are not numbers take the newer state')

  seen.buffer[0].at = now - 2000
  seen.buffer[1].at = now - 1000
  assert.equal(seen.sample().x, 10, 'settles on the newest state')
  assert.ok(sent.every((s) => s.payload.k !== 's' || s.reliable === false), 'state is never queued for redelivery')
})

test('standing still costs a keep-alive, not a packet every tick', async (t) => {
  const { mesh, sent } = makeMesh()
  const alice = await joinRoom('r', { mesh, hz: 100 })
  const bob = await joinRoom('r', { mesh, hz: 100 })
  t.after(() => (alice.leave(), bob.leave()))

  const state = { x: 1, y: 2 }
  const loop = setInterval(() => alice.setState({ ...state }), 5) // a game loop calling setState every frame
  await wait(300)
  const idle = sent.filter((s) => s.from === alice.id).length
  assert.equal(idle, 1, `one packet for an unchanged state in 300 ms, sent ${idle}`)

  state.x = 2
  await wait(100)
  clearInterval(loop)
  assert.equal(sent.filter((s) => s.from === alice.id).length, 2, 'a change is sent once')
})

test('nothing is sent to an empty room', async (t) => {
  const { mesh, sent } = makeMesh()
  const alone = await joinRoom('r', { mesh, hz: 100 })
  t.after(() => alone.leave())
  alone.setState({ x: 1 })
  await wait(60)
  assert.equal(sent.length, 0)
})

test('emit() delivers reliable events with the sender, and on() returns an unsubscribe', async (t) => {
  const { mesh, sent } = makeMesh()
  const alice = await joinRoom('r', { mesh })
  const bob = await joinRoom('r', { mesh })
  t.after(() => (alice.leave(), bob.leave()))

  const got = []
  const off = bob.on('coin', (data, from) => got.push([data, from]))
  await alice.emit('coin', { n: 3 })
  assert.deepEqual(got, [[{ n: 3 }, alice.id]])
  assert.equal(sent.at(-1).reliable, true)

  off()
  await alice.emit('coin', { n: 4 })
  assert.equal(got.length, 1)
})

test('leaving fires leave once, and a late packet does not bring the player back', async (t) => {
  const { mesh } = makeMesh()
  const alice = await joinRoom('r', { mesh })
  const bob = await joinRoom('r', { mesh })
  t.after(() => bob.leave())
  const left = []
  bob.on('leave', (p) => left.push(p.id))
  const aliceId = alice.id

  alice.leave()
  assert.deepEqual(left, [aliceId])
  assert.equal(bob.peers.size, 0)

  // a packet that was still in flight when alice left
  bob.raw.fire('message', { from: aliceId, fromNick: 'alice', payload: { k: 's', s: { x: 1 } } })
  assert.equal(bob.peers.size, 0)
  assert.deepEqual(left, [aliceId])
})

test('malformed messages are ignored', async (t) => {
  const { mesh } = makeMesh()
  const alice = await joinRoom('r', { mesh })
  const bob = await joinRoom('r', { mesh })
  t.after(() => (alice.leave(), bob.leave()))
  for (const payload of [null, 'text', 42, {}, { k: 'x' }]) bob.raw.fire('message', { from: alice.id, payload })
  assert.equal(bob.peers.get(alice.id).buffer.length, 0)
})
