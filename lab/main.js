// Stress lab: you, in a simulated room of ?players=, drawn with the stack's own
// engine and joinRoom(). Every other player is a bot on the simulated mesh, so
// this loads the renderer and the multiplayer wrapper, not the network.
//
//   ?players=1000   room size            ?boxes=100000   extra instanced boxes to load the GPU
//   ?degree=6       links per member     ?hz=12          state packets a second, per player
//   ?moving=1       share of players that keep moving (the rest stand still and stay quiet)

import * as THREE from 'three'
import { createEngine } from '../src/stack/engine.js'
import { joinRoom } from '../src/stack/net.js'
import { createSimMesh } from './sim-mesh.js'
import { addBots } from './bots.js'

const q = new URLSearchParams(location.search)
const num = (key, fallback) => (q.has(key) ? Number(q.get(key)) : fallback)
const PLAYERS = num('players', 1000)
const BOXES = num('boxes', 20000)
const DEGREE = num('degree', 6)
const HZ = num('hz', 12)
const MOVING = num('moving', 1)
const AREA = Math.max(60, Math.sqrt(PLAYERS) * 4)

const game = createEngine({ parent: document.getElementById('app') })
const sim = createSimMesh({ degree: DEGREE })
const room = await joinRoom('stress-lab', { nick: 'you', mesh: sim, hz: HZ })
addBots(sim, room.roomId, PLAYERS - 1, { hz: HZ, area: AREA, moving: MOVING })

const sun = new THREE.DirectionalLight(0xffe2b8, 1.7)
sun.position.set(0.6, 1.2, 0.4)
const ground = new THREE.Mesh(new THREE.PlaneGeometry(AREA * 3, AREA * 3).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x10151f }))
game.scene.add(sun, new THREE.HemisphereLight(0xbfd4ff, 0x1a1208, 0.6), ground)

// every other player is one instance of one capsule: one draw call for the whole crowd
const crowd = new THREE.InstancedMesh(
  new THREE.CapsuleGeometry(0.28, 0.7, 4, 12).translate(0, 0.63, 0),
  new THREE.MeshStandardMaterial({ color: 0xf7931a }),
  Math.max(1, PLAYERS),
)
crowd.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
crowd.frustumCulled = false
game.scene.add(crowd)

// GPU load: a ring of boxes around the crowd, also one draw call
if (BOXES > 0) {
  const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x3a6ea5 }), BOXES)
  const m = new THREE.Matrix4()
  const side = Math.ceil(Math.sqrt(BOXES))
  for (let i = 0; i < BOXES; i++) {
    const h = 1 + ((i * 2654435761) % 7)
    m.makeScale(0.8, h, 0.8).setPosition(((i % side) - side / 2) * 1.6, h / 2 - 0.01, AREA * 0.9 + Math.floor(i / side) * 1.6)
    boxes.setMatrixAt(i, m)
  }
  boxes.frustumCulled = false
  game.scene.add(boxes)
}

const hud = document.getElementById('hud')
const shape = sim.stats(room.roomId)
const matrix = new THREE.Matrix4()
let frames = 0
let worst = 0
let sampleMs = 0
let lastHud = performance.now()
let lastDeliveries = 0
let angle = 0

game.add({
  update(dt) {
    angle += dt * 0.1
    room.setState({ x: Math.cos(angle * 3) * 4, y: 0, z: Math.sin(angle * 3) * 4 })
  },
  frame(alpha, dt) {
    const t = performance.now()
    let shown = 0
    for (const peer of room.peers.values()) {
      const s = peer.sample()
      if (!s) continue
      crowd.setMatrixAt(shown++, matrix.makeTranslation(s.x, s.y, s.z))
    }
    crowd.count = shown
    crowd.instanceMatrix.needsUpdate = true
    sampleMs += performance.now() - t

    game.camera.position.set(Math.sin(angle) * AREA * 0.9, AREA * 0.45, Math.cos(angle) * AREA * 0.9)
    game.camera.lookAt(0, 0, 0)

    frames++
    worst = Math.max(worst, dt * 1000)
    const now = performance.now()
    if (now - lastHud < 1000) return
    const secs = (now - lastHud) / 1000
    const info = game.renderer.info.render
    const stats = {
      players: room.size,
      shown,
      fps: Math.round(frames / secs),
      worstFrameMs: Math.round(worst),
      packetsIn: Math.round((sim.counters.deliveries - lastDeliveries) / secs),
      sampleMsPerFrame: +(sampleMs / frames).toFixed(2),
      drawCalls: info.calls,
      triangles: info.triangles,
      links: room.raw.peers.size,
      hopsWorst: shape.hopsMax,
    }
    window.__lab = stats // read by anything driving the page
    hud.textContent =
      `SIMULATED ROOM · ${stats.players} players, ${stats.shown} drawn · you hold ${stats.links} links (full mesh: ${stats.players - 1}) · worst path ${stats.hopsWorst} hops\n` +
      `${stats.fps} fps · worst frame ${stats.worstFrameMs} ms · ${stats.drawCalls} draw calls · ${stats.triangles.toLocaleString()} triangles\n` +
      `${stats.packetsIn.toLocaleString()} state packets in /s · reading every player ${stats.sampleMsPerFrame} ms a frame`
    frames = 0
    worst = 0
    sampleMs = 0
    lastHud = now
    lastDeliveries = sim.counters.deliveries
  },
})
game.start()
