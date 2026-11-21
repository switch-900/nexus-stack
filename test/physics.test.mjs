import { test } from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import { envelopeBodies, joinParts } from '../src/stack/physics.js'

const push = (bytes) => {
  const n = bytes.length
  if (n <= 75) return [n, ...bytes]
  if (n <= 255) return [76, n, ...bytes]
  return [77, n & 255, n >> 8, ...bytes]
}
const text = (s) => [...Buffer.from(s)]
/** One inscription envelope: OP_FALSE OP_IF "ord" 1 <type> 0 <body pushes> OP_ENDIF */
const envelope = (contentType, ...chunks) => [0x00, 0x63, ...push(text('ord')), 0x01, 0x01, ...push(text(contentType)), 0x00, ...chunks.flatMap(push), 0x68]
const hex = (bytes) => Buffer.from(bytes).toString('hex')

test('envelopeBodies: joins the body pushes of each envelope, in order', () => {
  const big = Array.from({ length: 520 }, (_, i) => i % 251)
  const tx = Uint8Array.from([
    1, 2, 3, 4, // whatever precedes the witness
    ...envelope('text/plain', text('hello '), text('world')),
    9, 9,
    ...envelope('application/wasm', big, big, [7]), // OP_PUSHDATA2 chunks, as real inscriptions use
    5,
  ])
  const bodies = envelopeBodies(tx)
  assert.equal(bodies.length, 2)
  assert.equal(Buffer.from(bodies[0]).toString(), 'hello world')
  assert.deepEqual([...bodies[1]], [...big, ...big, 7])
})

test('envelopeBodies: the content type is not mistaken for body, and no envelope means no bodies', () => {
  const [body] = envelopeBodies(Uint8Array.from(envelope('text/javascript', text('x'))))
  assert.equal(Buffer.from(body).toString(), 'x')
  assert.deepEqual(envelopeBodies(Uint8Array.from([1, 2, 3, 0x63, 4])), [])
})

test('joinParts: parts spread over transactions become the original brotli stream', async (t) => {
  const original = Buffer.from('export const answer = 42;\n'.repeat(400))
  const packed = zlib.brotliCompressSync(original)
  const cut = [0, Math.floor(packed.length / 3), Math.floor((2 * packed.length) / 3), packed.length]
  const parts = [0, 1, 2].map((i) => [...packed.subarray(cut[i], cut[i + 1])])
  const chunked = (bytes) => {
    const out = []
    for (let i = 0; i < bytes.length; i += 520) out.push(bytes.slice(i, i + 520))
    return out
  }
  const txA = 'a'.repeat(64)
  const txB = 'b'.repeat(64)
  // tx A holds part 0; tx B holds parts 1 and 2 as inscriptions i0 and i1
  const table = {
    [`/r/tx/${txA}`]: hex(envelope('application/javascript', ...chunked(parts[0]))),
    [`/r/tx/${txB}`]: hex([...envelope('application/javascript', ...chunked(parts[1])), ...envelope('application/javascript', ...chunked(parts[2]))]),
  }
  const calls = []
  const real = globalThis.fetch
  globalThis.fetch = async (path) => (calls.push(path), { ok: path in table, status: path in table ? 200 : 404, json: async () => table[path] })
  t.after(() => (globalThis.fetch = real))

  const joined = await joinParts([`${txA}i0`, `${txB}i0`, `${txB}i1`])
  assert.deepEqual(Buffer.from(joined), packed)
  assert.equal(calls.length, 2, 'a transaction holding two parts is fetched once')
  // brotliDecode() itself needs a browser: npm run test:e2e covers the native path and the on-chain decoder
  assert.deepEqual(zlib.brotliDecompressSync(joined), original)

  await assert.rejects(joinParts([`${txA}i3`]), /no inscription/)
  await assert.rejects(joinParts(['c'.repeat(64) + 'i0']), /-> 404/)
})
