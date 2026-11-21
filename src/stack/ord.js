// Recursive-endpoint client. Same-origin only, so it works inside an inscription
// and against the dev server unchanged. Every call is a plain GET.

const json = async (path) => {
  const res = await fetch(path)
  if (!res.ok) throw new Error(`ord ${path} -> ${res.status}`)
  return res.json()
}

const ID = /[0-9a-f]{64}i\d+/

export const ord = {
  /** Inscription id of the page this code runs in, or null (dev server). */
  selfId: () => (typeof location === 'undefined' ? null : (location.pathname.match(ID)?.[0] ?? null)),

  // chain
  blockheight: () => json('/r/blockheight'),
  blocktime: () => json('/r/blocktime'),
  blockhash: (height) => json(height == null ? '/r/blockhash' : `/r/blockhash/${height}`),
  blockinfo: (heightOrHash) => json(`/r/blockinfo/${heightOrHash}`),
  /** Raw block as hex. Large: hundreds of KB to MB. */
  block: (heightOrHash) => json(`/r/block/${heightOrHash}`),
  tx: (txid) => json(`/r/tx/${txid}`),
  /** Assets held by an unspent output: { inscriptions, runes, sat_ranges, value }. */
  utxo: (outpoint) => json(`/r/utxo/${outpoint}`),

  // inscriptions
  inscription: (id) => json(`/r/inscription/${id}`),
  /** Address holding an inscription right now, or null (burned, or held by a non-standard script). */
  ownerOf: async (id) => (await json(`/r/inscription/${id}`)).address ?? null,
  /** True when `address` holds the inscription right now. */
  owns: async (address, id) => !!address && (await ord.ownerOf(id)) === address,
  metadata: async (id) => decodeCbor(hexToBytes(await json(`/r/metadata/${id}`))),
  children: (id, page = 0) => json(`/r/children/${id}/${page}`),
  childrenInfo: (id, page = 0) => json(`/r/children/${id}/inscriptions/${page}`),
  parents: (id, page = 0) => json(`/r/parents/${id}/${page}`),
  parentsInfo: (id, page = 0) => json(`/r/parents/${id}/inscriptions/${page}`),
  /** Every child id, following pages. `max` caps the walk. */
  async allChildren(id, max = 10_000) {
    const ids = []
    for (let page = 0; ids.length < max; page++) {
      const res = await ord.children(id, page)
      ids.push(...res.ids)
      if (!res.more) break
    }
    return ids.slice(0, max)
  },

  // sats (the ord server must run with --index-sats)
  sat: (sat, page = 0) => json(`/r/sat/${sat}/${page}`),
  satAt: async (sat, index = -1) => (await json(`/r/sat/${sat}/at/${index}`)).id,
  satContentUrl: (sat, index = -1) => `/r/sat/${sat}/at/${index}/content`,

  // content
  contentUrl: (id) => `/content/${id}`,
  /** Content with delegation ignored. */
  undelegatedUrl: (id) => `/r/undelegated-content/${id}`,
  content: (id) => fetch(`/content/${id}`),
  text: async (id) => (await fetch(`/content/${id}`)).text(),
  json: (id) => json(`/content/${id}`),

  /**
   * Call `fn(height)` once now and again on every new block.
   * Returns a stop function. Failures are swallowed so a flaky node never kills a game loop.
   */
  onBlock(fn, intervalMs = 30_000) {
    let last = -1
    const tick = async () => {
      try {
        const h = await ord.blockheight()
        if (h !== last) fn((last = h))
      } catch {}
    }
    tick()
    const timer = setInterval(tick, intervalMs)
    return () => clearInterval(timer)
  },
}

/**
 * Deterministic random numbers from any string: an inscription id, a block hash,
 * a Bitmap number. Every player who seeds with the same chain data sees the same world.
 */
export function rng(seed) {
  let h = 1779033703 ^ String(seed).length
  for (const ch of String(seed)) {
    h = Math.imul(h ^ ch.charCodeAt(0), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  let a = h >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  next.range = (min, max) => min + next() * (max - min)
  next.int = (min, max) => Math.floor(next.range(min, max + 1))
  next.pick = (list) => list[Math.floor(next() * list.length)]
  return next
}

export function hexToBytes(hex) {
  const out = new Uint8Array(hex.length >> 1)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16)
  return out
}

/** Minimal CBOR decoder, enough for inscription metadata. */
export function decodeCbor(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let pos = 0
  const text = new TextDecoder()
  const length = (info) => {
    if (info < 24) return info
    if (info === 24) return view.getUint8(pos++)
    if (info === 25) return (pos += 2), view.getUint16(pos - 2)
    if (info === 26) return (pos += 4), view.getUint32(pos - 4)
    if (info === 27) return (pos += 8), Number(view.getBigUint64(pos - 8))
    if (info === 31) return -1
    throw new Error('cbor: bad length')
  }
  const read = () => {
    const head = view.getUint8(pos++)
    const major = head >> 5
    const info = head & 31
    if (major === 7) {
      if (info === 20) return false
      if (info === 21) return true
      if (info === 22) return null
      if (info === 23) return undefined
      if (info === 25) {
        const h = view.getUint16(pos)
        pos += 2
        const e = (h >> 10) & 31
        const f = h & 1023
        const v = e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (f + 1024) * 2 ** (e - 25)
        return h & 0x8000 ? -v : v
      }
      if (info === 26) return (pos += 4), view.getFloat32(pos - 4)
      if (info === 27) return (pos += 8), view.getFloat64(pos - 8)
      return info
    }
    const n = length(info)
    const atBreak = () => view.getUint8(pos) === 0xff && ++pos
    switch (major) {
      case 0:
        return n
      case 1:
        return -1 - n
      case 2:
      case 3: {
        let chunk
        if (n < 0) {
          const parts = []
          while (!atBreak()) parts.push(read())
          if (major === 3) return parts.join('')
          chunk = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
          parts.reduce((o, p) => (chunk.set(p, o), o + p.length), 0)
          return chunk
        }
        chunk = bytes.subarray(pos, (pos += n))
        return major === 3 ? text.decode(chunk) : chunk
      }
      case 4: {
        const list = []
        if (n < 0) while (!atBreak()) list.push(read())
        else for (let i = 0; i < n; i++) list.push(read())
        return list
      }
      case 5: {
        const map = {}
        if (n < 0) while (!atBreak()) map[read()] = read()
        else for (let i = 0; i < n; i++) map[read()] = read()
        return map
      }
      default:
        return read() // tag: return the tagged value
    }
  }
  return read()
}
