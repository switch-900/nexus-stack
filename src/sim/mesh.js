// A simulated Lumamesh: thousands of room members in one page, with no relay and
// no WebRTC. The showcase uses it for its crowd, and the tests for 1,000-player
// rooms. Pass it to joinRoom() as `mesh`:
//
//   const sim = createSimMesh({ degree: 6 })
//   const room = await joinRoom('crowd', { mesh: sim })
//
// What it models: a partial mesh. Each member holds about `degree` direct links
// and a broadcast floods across them, each member passing a message on once.
// What it does not model: Lumamesh's own overlay rules, the relay, WebRTC
// set-up, NAT, or real bandwidth. Numbers from it describe the shape of the
// problem (links, hops, packets), not what the live network will do.
//
// Members are either real (they joined through connect().joinRoom() and get
// events) or bots (addBot(): they send but receive nothing, so 1,000 of them
// cost little). Link traffic is counted from the graph, not replayed.

export function createSimMesh({ degree = 6, linkMs = 0, loss = 0, seed = 1 } = {}) {
  const rooms = new Map()
  const counters = { broadcasts: 0, deliveries: 0, dropped: 0, linkSends: 0 }
  let count = 0

  // mulberry32: the same seed builds the same overlay
  let s = seed >>> 0
  const rng = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const roomOf = (roomId) => {
    if (!rooms.has(roomId)) rooms.set(roomId, { nodes: [], reals: new Set(), version: 0, edges: 0 })
    return rooms.get(roomId)
  }

  // ---- delivery: now, or after hops * linkMs ---------------------------------
  const queue = []
  let pump = null
  const dispatch = (to, from, payload) => {
    if (!to.alive) return
    counters.deliveries++
    const link = to.real.links.get(from.id)
    // a direct neighbour's data arrives on the link; anyone else's is passed on
    if (link) for (const fn of link.handlers.data || []) fn(payload)
    else to.real.fire('message', { from: from.id, fromNick: from.nick, payload, viaPeer: true })
  }
  const flush = () => {
    const now = performance.now()
    let i = 0
    for (; i < queue.length && queue[i].at <= now; i++) dispatch(queue[i].to, queue[i].from, queue[i].payload)
    if (i) queue.splice(0, i)
    if (!queue.length) (clearInterval(pump), (pump = null))
  }

  // ---- overlay ---------------------------------------------------------------
  const link = (r, a, b) => {
    if (a === b || a.links.has(b)) return
    a.links.add(b)
    b.links.add(a)
    r.edges++
    for (const [me, other] of [[a, b], [b, a]]) {
      if (!me.real) continue
      const peer = { id: other.id, nick: other.nick, handlers: {}, on: (type, fn) => (peer.handlers[type] ||= []).push(fn) }
      me.real.links.set(other.id, peer)
      me.real.room.peers.set(other.id, peer)
      me.real.fire('peer', peer)
    }
  }
  const unlink = (r, a, b) => {
    if (!a.links.delete(b)) return
    b.links.delete(a)
    r.edges--
    for (const [me, other] of [[a, b], [b, a]]) {
      me.real?.links.delete(other.id)
      me.real?.room.peers.delete(other.id)
    }
  }

  /** hops from a real member to everyone, recomputed only when the overlay changed */
  const hopsFrom = (r, start) => {
    if (start.hopsVersion === r.version) return start.hops
    const hops = new Map([[start, 0]])
    let frontier = [start]
    while (frontier.length) {
      const next = []
      for (const n of frontier) for (const m of n.links) if (!hops.has(m)) (hops.set(m, hops.get(n) + 1), next.push(m))
      frontier = next
    }
    start.hops = hops
    start.hopsVersion = r.version
    return hops
  }

  const add = (roomId, nick, real) => {
    const r = roomOf(roomId)
    const node = { id: 'sim_' + String(++count).padStart(5, '0'), nick, links: new Set(), real, alive: true }
    // everyone hears about the newcomer, whether or not they link to them
    for (const m of r.reals) (m.real.room.members.set(node.id, nick), m.real.fire('member-join', { peerId: node.id, nick }))
    if (real) for (const m of r.nodes) real.room.members.set(m.id, m.nick)
    // links: the newest member (so the overlay is always one piece) plus random others.
    // Each link serves two members, so asking for degree / 2 gives about `degree` each.
    const want = Math.min(r.nodes.length, Math.max(1, Math.ceil(degree / 2)))
    if (want) link(r, node, r.nodes[r.nodes.length - 1])
    for (let tries = 0; node.links.size < want && tries < want * 8; tries++) link(r, node, r.nodes[Math.floor(rng() * r.nodes.length)])
    r.nodes.push(node)
    if (real) r.reals.add(node)
    r.version++
    return { r, node }
  }

  const remove = (r, node) => {
    if (!node.alive) return
    node.alive = false
    r.nodes.splice(r.nodes.indexOf(node), 1)
    r.reals.delete(node)
    const orphans = [...node.links]
    for (const n of orphans) unlink(r, node, n)
    // the neighbours it leaves behind link up in a line, so the overlay stays one piece
    for (let i = 1; i < orphans.length; i++) link(r, orphans[i - 1], orphans[i])
    r.version++
    for (const m of r.reals) (m.real.room.members.delete(node.id), m.real.fire('member-leave', { peerId: node.id }))
  }

  const broadcast = (r, from, payload, reliable) => {
    if (!from.alive) return
    counters.broadcasts++
    // a flood where each member passes a message on once: the sender uses all its
    // links, everyone else all but the one it came in on
    counters.linkSends += Math.max(0, 2 * r.edges - (r.nodes.length - 1))
    if (!r.reals.size) return
    const wire = structuredClone(payload) // one copy, as if it had crossed the wire
    for (const to of r.reals) {
      if (to === from) continue
      const hops = hopsFrom(r, to).get(from)
      if (hops === undefined) continue // cut off: cannot happen while the overlay is one piece
      if (!reliable && loss && rng() > (1 - loss) ** hops) {
        counters.dropped++
        continue
      }
      if (!linkMs) dispatch(to, from, wire)
      else {
        queue.push({ at: performance.now() + hops * linkMs, to, from, payload: wire })
        pump ??= setInterval(flush, 4)
      }
    }
  }

  return {
    VERSION: 'sim',
    counters,
    async connect() {
      return {
        close() {},
        async joinRoom(roomId, { nick } = {}) {
          const handlers = {}
          const real = {
            links: new Map(),
            fire: (type, arg) => (handlers[type] || []).forEach((fn) => fn(arg)),
          }
          const room = (real.room = {
            roomId,
            nick,
            peers: new Map(), // direct links only
            members: new Map(), // everyone else in the room
            on: (type, fn) => (handlers[type] ||= []).push(fn),
            publish() {},
            unpublish() {},
          })
          const { r, node } = add(roomId, nick, real)
          room.peerId = node.id
          Object.defineProperty(room, 'size', { get: () => r.nodes.length })
          room.broadcast = async (payload, { reliable } = {}) => broadcast(r, node, payload, reliable)
          room.leave = () => remove(r, node)
          return room
        },
      }
    },
    /** A member that only sends. Returns { id, broadcast(payload, { reliable }), leave() }. */
    addBot(roomId, nick) {
      const { r, node } = add(roomId, nick, null)
      return { id: node.id, nick, broadcast: (payload, { reliable } = {}) => broadcast(r, node, payload, reliable), leave: () => remove(r, node) }
    },
    /** The shape of a room's overlay: members, links per member, hops, and what one broadcast costs. */
    stats(roomId) {
      const r = roomOf(roomId)
      const n = r.nodes.length
      let maxLinks = 0
      for (const node of r.nodes) maxLinks = Math.max(maxLinks, node.links.size)
      let hopSum = 0
      let hopMax = 0
      let pairs = 0
      let onePiece = true
      const step = Math.max(1, Math.floor(n / 32))
      for (let i = 0; i < n; i += step) {
        const hops = hopsFrom(r, r.nodes[i])
        if (hops.size !== n) onePiece = false
        for (const h of hops.values()) if (h) (hopSum += h, pairs++, (hopMax = Math.max(hopMax, h)))
      }
      return {
        members: n,
        links: r.edges,
        linksIfEveryoneLinked: (n * (n - 1)) / 2,
        linksPerMember: n ? (2 * r.edges) / n : 0,
        maxLinks,
        hopsMean: pairs ? hopSum / pairs : 0,
        hopsMax: hopMax,
        linkSendsPerBroadcast: Math.max(0, 2 * r.edges - (n - 1)),
        onePiece,
      }
    },
  }
}
