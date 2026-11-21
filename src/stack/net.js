import * as sdk from './sdk.js'

/**
 * Multiplayer over Lumamesh, shaped for games.
 *
 *   const room = await joinRoom('my-game-bitmap-840000', { nick: 'switch' })
 *   room.setState({ x, y, z, ry })           // call every tick; sent at `hz`, unreliable
 *   room.emit('coin', { n: 3 })              // rare events; reliable
 *   room.on('coin', (data, peerId) => {})
 *   for (const p of room.peers.values()) p.sample()   // interpolated remote state
 *
 * Options: nick, secret (private room), hz (state send rate), delayMs (interpolation
 * delay), connect (options passed to Lumamesh connect()).
 *
 * State travels over the unreliable channel (late packets are dropped, never
 * queued) and is played back `delayMs` behind real time so motion stays smooth.
 */
export async function joinRoom(roomId, { nick, secret, hz = 12, delayMs = 120, connect: connectOpts, mesh } = {}) {
  // Lumamesh rejects room ids with characters such as "/" or spaces, so anything
  // outside letters, digits, "-" and "_" becomes "-"
  roomId = String(roomId).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  // mesh: a Lumamesh module to use instead of the one on chain (a local build, a test double)
  const { connect } = mesh || (await sdk.lumamesh())
  const net = await connect(connectOpts)
  const room = await net.joinRoom(roomId, { nick, secret })

  const peers = new Map()
  const handlers = new Map()
  const fire = (type, ...args) => handlers.get(type)?.forEach((fn) => fn(...args))

  const peerOf = (id, peerNick) => {
    let p = peers.get(id)
    if (!p) {
      p = {
        id,
        nick: peerNick || id.slice(0, 6),
        buffer: [], // [{ at, s }]
        /** Remote state interpolated `delayMs` in the past, or null before the first packet. */
        sample() {
          const b = p.buffer
          if (!b.length) return null
          const t = performance.now() - delayMs
          while (b.length > 2 && b[1].at <= t) b.shift()
          const [a, c] = b
          if (!c || t <= a.at) return a.s
          const k = Math.min(1, (t - a.at) / (c.at - a.at || 1))
          const out = {}
          for (const key in c.s) {
            const from = a.s[key]
            const to = c.s[key]
            out[key] = typeof to === 'number' && typeof from === 'number' ? from + (to - from) * k : to
          }
          return out
        },
      }
      peers.set(id, p)
      fire('join', p)
    }
    return p
  }

  const receive = (from, msg, fromNick) => {
    if (!msg || typeof msg !== 'object') return
    // a late packet from someone who already left must not bring them back:
    // lumamesh 0.3+ lists every sender before delivering, and no second leave would come
    if (room.members && !room.members.has(from)) return
    const p = peerOf(from, fromNick)
    if (msg.k === 's') {
      p.buffer.push({ at: performance.now(), s: msg.s })
      if (p.buffer.length > 30) p.buffer.shift()
    } else if (msg.k === 'e') fire(msg.e, msg.d, from)
  }

  const drop = (id) => {
    const p = peers.get(id)
    if (p && peers.delete(id)) fire('leave', p)
  }

  // A Peer is a direct link, not a player. In a large room (Lumamesh 0.4+) you
  // link to only some members, links are replaced as the overlay settles, and
  // a closed link does not mean the player left. Players come from member
  // events; links only carry data.
  const wired = new WeakSet()
  const onLink = (peer) => {
    if (wired.has(peer)) return
    wired.add(peer)
    peerOf(peer.id, peer.nick)
    peer.on('data', (msg) => receive(peer.id, msg, peer.nick))
    peer.on('track', (t) => fire('track', t, peer.id))
  }
  room.on('peer', onLink)
  // members can link to us while joinRoom() is still being answered
  for (const peer of room.peers.values()) onLink(peer)
  // 0.3+: everyone in the room, linked or not
  room.on('member-join', ({ peerId, nick: n }) => peerOf(peerId, n))
  room.on('member-leave', ({ peerId }) => drop(peerId))
  if (room.members) for (const [id, n] of room.members) peerOf(id, n)
  // messages from members we are not linked to: passed on by a neighbour (viaPeer) or the relay
  room.on('message', ({ from, fromNick, payload }) => receive(from, payload, fromNick))
  // 0.2.x has no member events; peer-leave is its definite departure
  room.on('peer-leave', (who) => drop(typeof who === 'string' ? who : who?.id ?? who?.peerId))

  let state = null
  let dirty = false
  let lastSent = 0
  const timer = setInterval(() => {
    if (!state || !peers.size) return
    const now = performance.now()
    if (!dirty && now - lastSent < 1000) return // idle: 1 Hz keep-alive
    room.broadcast({ k: 's', s: state }, { reliable: false })
    dirty = false
    lastSent = now
  }, 1000 / hz)

  let micStream = null

  return {
    id: room.peerId,
    roomId,
    peers,
    /** Players in the room including you, as the relay counts them (larger than peers.size + 1 in a sampled room). */
    get size() {
      return room.size ?? peers.size + 1
    },
    /** The underlying Lumamesh room, for anything not wrapped here (room.btc, rotateKey...). */
    raw: room,
    setState(next) {
      // only a real change is worth a packet; standing still costs 1 packet a second
      if (!state) dirty = true
      else for (const key in next) if (next[key] !== state[key]) dirty = true
      state = next
    },
    emit: (type, data) => room.broadcast({ k: 'e', e: type, d: data }, { reliable: true }),
    /** Events: 'join' (peer), 'leave' (peer), 'track' ({track, stream}, peerId), plus your own emit() types. */
    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set())
      handlers.get(type).add(fn)
      return () => handlers.get(type).delete(fn)
    },
    voice: {
      /** Needs a user gesture and microphone permission. Remote audio plays automatically. */
      async start() {
        if (micStream) return
        micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
        room.publish(micStream, { kind: 'voice' })
      },
      stop() {
        if (!micStream) return
        room.unpublish(micStream)
        micStream.getTracks().forEach((t) => t.stop())
        micStream = null
      },
    },
    leave() {
      clearInterval(timer)
      this.voice.stop()
      room.leave()
      net.close()
    },
  }
}

/** Attach remote voice tracks to hidden <audio> elements. Call once per room. */
export function playRemoteAudio(room) {
  const els = new Map()
  room.on('track', ({ stream, kind }, peerId) => {
    if (kind && kind !== 'voice' && kind !== 'audio') return
    const el = els.get(peerId) || new Audio()
    el.srcObject = stream
    el.autoplay = true
    els.set(peerId, el)
    el.play().catch(() => {})
  })
  room.on('leave', (p) => {
    els.get(p.id)?.remove()
    els.delete(p.id)
  })
}
