import { once } from './sdk.js'
import { hexToBytes } from './ord.js'

/**
 * Rapier 3D physics for plain three.js, from the copy already on chain.
 *
 *   const RAPIER = await loadRapier()
 *   const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
 *   const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 5, 0))
 *   world.createCollider(RAPIER.ColliderDesc.ball(0.5), body)
 *   world.step()
 *
 * The on-chain Rapier (the "RapierOC" family, parent 1f80599c...4d2ai0) is
 * @dimforge/rapier3d-compat split across ten inscriptions: two brotli streams,
 * one for the JavaScript and one for the wasm, cut into 100 KB parts. Its own
 * entry module also loads @react-three/rapier and so needs React; in the R3F
 * profile just `import { Physics, RigidBody } from 'rapier'`. This loader reads
 * the same parts and stops before the React layer.
 *
 * About 1 MB is fetched on the first call, so call it behind a loading screen.
 */

const WASM_PARTS = [
  'e97c8a04520b72d64020a84afd868e7960b8fb1a9ea124d3d9e0d452469d5313i0',
  '9fd71501b6ee2ad80d5af2a6a49b7c7b7e510f0ffe74841d74fc05fc9e50b372i0',
  '9fd71501b6ee2ad80d5af2a6a49b7c7b7e510f0ffe74841d74fc05fc9e50b372i1',
  '9fd71501b6ee2ad80d5af2a6a49b7c7b7e510f0ffe74841d74fc05fc9e50b372i2',
]
const COMPAT_JS_PARTS = [
  '0dbc9ea9f87f52fe9077c900439784f7b44362d3a63d338a97c4195d689a6fc5i0',
  '0dbc9ea9f87f52fe9077c900439784f7b44362d3a63d338a97c4195d689a6fc5i1',
  '0dbc9ea9f87f52fe9077c900439784f7b44362d3a63d338a97c4195d689a6fc5i2',
  'e04e76526e6ac338d3be7ce371c1492ff12192960a53cb8f4fec3b4abe941f42i0',
  'e04e76526e6ac338d3be7ce371c1492ff12192960a53cb8f4fec3b4abe941f42i1',
  'e04e76526e6ac338d3be7ce371c1492ff12192960a53cb8f4fec3b4abe941f42i2',
]
const BROTLI_DECODER = '/content/b1d16a7a1ada08b5c7f51837478f578c0abd0973809c439228f28ccd5c38e44ai0'

/**
 * Body bytes of every inscription envelope in a raw transaction, in order.
 * An envelope is OP_FALSE OP_IF "ord" <tag pushes> OP_0 <body pushes> OP_ENDIF.
 */
export function envelopeBodies(tx) {
  const MARK = [0x00, 0x63, 0x03, 0x6f, 0x72, 0x64]
  const bodies = []
  scan: for (let i = 0; i <= tx.length - MARK.length; i++) {
    for (let k = 0; k < MARK.length; k++) if (tx[i + k] !== MARK[k]) continue scan
    let p = i + MARK.length
    let inBody = false
    const chunks = []
    while (p < tx.length) {
      const op = tx[p++]
      if (op === 0x68) break // OP_ENDIF
      if (op === 0x00) {
        inBody = true // the empty push that separates tags from the body
        continue
      }
      let len
      if (op <= 75) len = op
      else if (op === 76) len = tx[p++]
      else if (op === 77) (len = tx[p] | (tx[p + 1] << 8)), (p += 2)
      else if (op === 78) (len = (tx[p] | (tx[p + 1] << 8) | (tx[p + 2] << 16) | (tx[p + 3] << 24)) >>> 0), (p += 4)
      else continue // OP_1..OP_16 and friends carry no data
      if (inBody) chunks.push(tx.subarray(p, p + len))
      p += len
    }
    const body = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
    let at = 0
    for (const c of chunks) body.set(c, at), (at += c.length)
    bodies.push(body)
    i = p - 1
  }
  return bodies
}

/**
 * Join inscriptions that are parts of one file. Parts are read from /r/tx,
 * because a part is not valid content on its own and some ord front ends
 * answer /content with an error for it.
 */
export async function joinParts(ids) {
  const txs = new Map()
  const tx = (txid) => {
    if (!txs.has(txid))
      txs.set(
        txid,
        fetch(`/r/tx/${txid}`).then(async (res) => {
          if (!res.ok) throw new Error(`ord /r/tx/${txid} -> ${res.status}`)
          return envelopeBodies(hexToBytes(await res.json()))
        }),
      )
    return txs.get(txid)
  }
  const parts = await Promise.all(
    ids.map(async (id) => {
      const [txid, index] = id.split('i')
      const body = (await tx(txid))[Number(index)]
      if (!body) throw new Error(`no inscription ${id} in its transaction`)
      return body
    }),
  )
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) out.set(p, at), (at += p.length)
  return out
}

/** Brotli-decompress bytes: natively where the browser can, else with the decoder inscribed on chain. */
export async function brotliDecode(bytes) {
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('br'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {}
  if (typeof globalThis.BrotliDecode !== 'function') {
    const res = await fetch(BROTLI_DECODER)
    if (!res.ok) throw new Error(`brotli decoder -> ${res.status}`)
    // the inscription declares `const BrotliDecode` and exports nothing
    await importText(`${await res.text()};globalThis.BrotliDecode=BrotliDecode;`)
  }
  return new Uint8Array(globalThis.BrotliDecode(bytes).buffer)
}

async function importText(code) {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  try {
    return await import(/* @vite-ignore */ url)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The @dimforge/rapier3d-compat module, initialised and ready to use. */
export const loadRapier = /* @__PURE__ */ once(async () => {
  const [wasm, js] = await Promise.all([joinParts(WASM_PARTS).then(brotliDecode), joinParts(COMPAT_JS_PARTS).then(brotliDecode)])
  const mod = await importText(new TextDecoder().decode(js))
  const init = mod.init || mod.default?.init || mod.default
  if (typeof init !== 'function') throw new Error('Rapier module has no init()')
  await init(wasm.buffer)
  return mod.World ? mod : mod.default
})
