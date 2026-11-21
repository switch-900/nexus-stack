import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ord, rng, hexToBytes, decodeCbor } from '../src/stack/ord.js'

/** Replace fetch with a table of path -> JSON for one test. */
function withFetch(t, table) {
  const calls = []
  const real = globalThis.fetch
  globalThis.fetch = async (path) => {
    calls.push(path)
    const body = typeof table === 'function' ? table(path) : table[path]
    return body === undefined
      ? { ok: false, status: 404, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => body, text: async () => String(body) }
  }
  t.after(() => (globalThis.fetch = real))
  return calls
}

test('rng: same seed, same sequence; different seed, different sequence', () => {
  const a = rng('000000000000000000024bead8df69990852c202db0e0097c1a12ea637d7e96d')
  const b = rng('000000000000000000024bead8df69990852c202db0e0097c1a12ea637d7e96d')
  const c = rng('another block')
  const xs = Array.from({ length: 50 }, a)
  assert.deepEqual(xs, Array.from({ length: 50 }, b))
  assert.notDeepEqual(xs, Array.from({ length: 50 }, c))
  assert.ok(xs.every((x) => x >= 0 && x < 1))
})

test('rng: range, int and pick stay inside their bounds', () => {
  const r = rng(840000)
  for (let i = 0; i < 500; i++) {
    const f = r.range(-2, 3)
    assert.ok(f >= -2 && f < 3)
    const n = r.int(4, 7)
    assert.ok(Number.isInteger(n) && n >= 4 && n <= 7)
    assert.ok(['a', 'b', 'c'].includes(r.pick(['a', 'b', 'c'])))
  }
  const seen = new Set(Array.from({ length: 200 }, () => r.int(1, 3)))
  assert.deepEqual([...seen].sort(), [1, 2, 3], 'int() reaches both ends')
})

test('hexToBytes', () => {
  assert.deepEqual([...hexToBytes('00ff10')], [0, 255, 16])
  assert.equal(hexToBytes('').length, 0)
})

test('decodeCbor: the shapes inscription metadata uses', () => {
  // {"name": "Nexus", "n": 840000, "tags": ["a", -1, true, null], "f": 1.5}
  const bytes = hexToBytes('a4646e616d65654e65787573616e1a000cd140647461677384616120f5f6616' + '6f93e00')
  assert.deepEqual(decodeCbor(bytes), { name: 'Nexus', n: 840000, tags: ['a', -1, true, null], f: 1.5 })
})

test('decodeCbor: indefinite lengths, byte strings, 64-bit ints, doubles, tags', () => {
  assert.deepEqual(decodeCbor(hexToBytes('9f0102ff')), [1, 2]) // indefinite array
  assert.deepEqual(decodeCbor(hexToBytes('bf616101ff')), { a: 1 }) // indefinite map
  assert.equal(decodeCbor(hexToBytes('7f61616162ff')), 'ab') // chunked text
  assert.deepEqual([...decodeCbor(hexToBytes('4301ff02'))], [1, 255, 2]) // bytes
  assert.equal(decodeCbor(hexToBytes('1b000000e8d4a51000')), 1e12) // uint64
  assert.equal(decodeCbor(hexToBytes('fb400921fb54442d18')), Math.PI) // float64
  assert.equal(decodeCbor(hexToBytes('c11a514b67b0')), 1363896240) // tag 1 -> its value
  assert.equal(decodeCbor(hexToBytes('f97c00')), Infinity) // float16
})

test('ord: endpoints hit the documented recursive paths', async (t) => {
  const id = 'a'.repeat(64) + 'i0'
  const calls = withFetch(t, () => ({ id, ids: [], more: false, address: 'bc1powner' }))
  await ord.blockheight()
  await ord.blockhash()
  await ord.blockhash(840000)
  await ord.blockinfo(840000)
  await ord.inscription(id)
  await ord.children(id, 2)
  await ord.childrenInfo(id)
  await ord.parents(id)
  await ord.sat(123, 1)
  await ord.utxo('ab:0')
  await ord.tx('ab')
  assert.equal(await ord.satAt(123), id)
  assert.deepEqual(calls, [
    '/r/blockheight',
    '/r/blockhash',
    '/r/blockhash/840000',
    '/r/blockinfo/840000',
    `/r/inscription/${id}`,
    `/r/children/${id}/2`,
    `/r/children/${id}/inscriptions/0`,
    `/r/parents/${id}/0`,
    '/r/sat/123/1',
    '/r/utxo/ab:0',
    '/r/tx/ab',
    '/r/sat/123/at/-1',
  ])
  assert.equal(ord.contentUrl(id), `/content/${id}`)
  assert.equal(ord.satContentUrl(5), '/r/sat/5/at/-1/content')
  assert.equal(ord.undelegatedUrl(id), `/r/undelegated-content/${id}`)
})

test('ord: ownerOf and owns read the current holder', async (t) => {
  const id = 'b'.repeat(64) + 'i0'
  withFetch(t, { [`/r/inscription/${id}`]: { id, address: 'bc1pholder' } })
  assert.equal(await ord.ownerOf(id), 'bc1pholder')
  assert.equal(await ord.owns('bc1pholder', id), true)
  assert.equal(await ord.owns('bc1pother', id), false)
  assert.equal(await ord.owns(null, id), false)
})

test('ord: a failing endpoint throws with the path and status', async (t) => {
  withFetch(t, {})
  await assert.rejects(ord.blockinfo(1), /\/r\/blockinfo\/1 -> 404/)
})

test('ord: allChildren follows pages and respects max', async (t) => {
  const id = 'c'.repeat(64) + 'i0'
  withFetch(t, (path) => {
    const page = Number(path.split('/').pop())
    return { ids: Array.from({ length: 100 }, (_, i) => `child-${page}-${i}`), more: page < 2 }
  })
  assert.equal((await ord.allChildren(id)).length, 300)
  assert.equal((await ord.allChildren(id, 150)).length, 150)
})

test('ord: onBlock fires once per new height and survives a failing node', async (t) => {
  let height = 100
  let fail = false
  withFetch(t, () => {
    if (fail) throw new Error('node down')
    return height
  })
  const seen = []
  const stop = ord.onBlock((h) => seen.push(h), 10)
  t.after(stop)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  await wait(40)
  assert.deepEqual(seen, [100])
  fail = true
  await wait(30)
  fail = false
  height = 101
  await wait(40)
  assert.deepEqual(seen, [100, 101])
  stop()
  height = 102
  await wait(30)
  assert.deepEqual(seen, [100, 101], 'nothing after stop()')
})

test('ord: selfId is null outside an inscription page', () => {
  assert.equal(ord.selfId(), null)
})
