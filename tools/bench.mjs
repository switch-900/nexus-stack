// npm run bench
// One real player (the joinRoom() wrapper) in a simulated room of N, everyone
// else a bot moving at the send rate. Prints what the room costs that player.
// Simulated: see the note at the top of src/sim/mesh.js.

import { joinRoom } from '../src/stack/net.js'
import { createSimMesh } from '../src/sim/mesh.js'
import { addBots } from '../src/sim/bots.js'

const HZ = 12
const SECONDS = 3
const BYTES = JSON.stringify({ k: 's', s: { x: -12.345678, y: 0.123456, z: 31.456789 } }).length

const rows = []
for (const n of [50, 200, 500, 1000, 2000])
  for (const degree of n === 1000 ? [4, 6, 10] : [6]) {
    const sim = createSimMesh({ degree })
    const me = await joinRoom('bench', { mesh: sim, hz: HZ })
    const crowd = addBots(sim, me.roomId, n - 1, { hz: 0 })
    const shape = sim.stats(me.roomId)

    const before = sim.counters.deliveries
    let receiveMs = 0
    for (let i = 0; i < HZ * SECONDS; i++) {
      const t = performance.now()
      crowd.tick(1 / HZ) // delivery is synchronous, so this times the wrapper taking the packets in
      receiveMs += performance.now() - t
    }
    const packets = (sim.counters.deliveries - before) / SECONDS

    let t = performance.now()
    for (let f = 0; f < 60; f++) for (const p of me.peers.values()) p.sample()
    const sampleMs = performance.now() - t

    rows.push({
      players: n,
      'links each': shape.linksPerMember.toFixed(1),
      'full mesh links each': n - 1,
      'hops mean / worst': `${shape.hopsMean.toFixed(1)} / ${shape.hopsMax}`,
      'packets in /s': Math.round(packets),
      'KB in /s': Math.round((packets * BYTES) / 1024),
      'KB out /s (passing on)': Math.round((shape.linkSendsPerBroadcast * HZ * BYTES) / 1024),
      'CPU ms/s receive': (receiveMs / SECONDS).toFixed(1),
      'CPU ms/s sample at 60fps': sampleMs.toFixed(1),
    })
    crowd.stop()
    me.leave()
  }

console.log(`\nOne player's cost in a room where everyone moves, state sent ${HZ} times a second (${BYTES} bytes as JSON)\n`)
console.table(rows)
