// Nexus Stack Showcase: one page that uses each part of the stack, so you can see
// what it does and how far it goes on your device. Everything loads from chain
// through the stack's own loaders, exactly as in any game built on it.
//
//   three.js        the district, drawn as one instanced mesh
//   Bitmap SDK      the district's layout, and whether your wallet owns it
//   Lumamesh        a real room: anyone else with this page open walks beside you (orange)
//   wallet, 0NS     Connect wallet, then your address and your .0ns names
//   Rapier          Physics: balls dropped on the district
//   three/webgpu    Renderer: the WebGPU renderer
//   crowd           SIMULATED players (white), to load the multiplayer and drawing
//                   code without needing a thousand people. See src/sim/.
//
//   ?bitmap=840000  which district        ?nick=alice    the name other players see
//   ?crowd=1000     simulated players     ?balls=500     physics balls
//   ?boxes=20000    extra boxes to draw   ?gpu=webgpu    the WebGPU renderer

import * as THREE from 'three'
import { createEngine, createInput, loadDistrict, buildDistrict, joinRoom, loadRapier, ownsBitmap, connectWallet, onAccount, myNames } from './stack/index.js'
import { createSimMesh } from './sim/mesh.js'
import { addBots } from './sim/bots.js'
import { GAME } from './config.js'

const params = new URLSearchParams(location.search)
const count = (key, fallback) => Math.max(0, Math.floor(Number(params.get(key) ?? fallback)) || 0)
const bitmapNumber = Number(params.get('bitmap') ?? GAME.bitmap)
const nick = params.get('nick') || 'player-' + Math.random().toString(36).slice(2, 6)
const CROWD = count('crowd', GAME.crowd)
const BALLS = count('balls', 0)
const BOXES = count('boxes', 0)

document.title = GAME.title
const hud = document.getElementById('hud')
const status = { district: 'loading', players: 'offline', renderer: 'WebGL', wallet: 'not connected', physics: '', crowd: '', perf: '' }
/** A short reason for the HUD: a loader's own error names a long address. */
const why = (err) => (/dynamically imported module|^ord /.test(err.message) ? 'could not be read from chain' : err.message)
const drawHud = () =>
  (hud.textContent = [
    `${GAME.title} · ${bitmapNumber}.bitmap · ${status.district} · other players: ${status.players}`,
    `wallet: ${status.wallet}`,
    status.crowd,
    status.physics,
    `${status.renderer}${status.perf}`,
  ]
    .filter(Boolean)
    .join('\n'))
drawHud()

// ---- renderer: WebGL, or three's WebGPU renderer from chain -------------------

let renderer
if (params.get('gpu') === 'webgpu') {
  try {
    const { WebGPURenderer } = await import('three/webgpu')
    renderer = new WebGPURenderer({ antialias: true })
    await renderer.init()
    status.renderer = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGPU renderer on WebGL 2 (this browser has no WebGPU)'
  } catch (err) {
    renderer = undefined
    status.renderer = `WebGL (the WebGPU renderer ${why(err)})`
  }
}
const game = createEngine({ parent: document.getElementById('app'), ...(renderer ? { renderer } : {}) })
const input = createInput(game.renderer.domElement)

// ---- world: one box per transaction in the block ------------------------------

// in an inscription this throws if the chain cannot be read: say so on screen
const layout = await loadDistrict(bitmapNumber).catch((err) => {
  status.district = `cannot read this district from chain (${err.message})`
  drawHud()
  throw err
})
const district = buildDistrict(layout)
status.district = layout.standIn ? 'STAND-IN LAYOUT (no ord server)' : `${layout.slots.length} parcels`
drawHud()

const sun = new THREE.DirectionalLight(0xffe2b8, 1.7)
sun.position.set(0.6, 1.2, 0.4)
game.scene.add(district.mesh, sun, new THREE.HemisphereLight(0xbfd4ff, 0x1a1208, 0.6))

const matrix = new THREE.Matrix4()
/** One draw call for any number of copies of a shape. */
function instanced(geometry, color, n) {
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ color }), n)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.frustumCulled = false
  game.scene.add(mesh)
  return mesh
}

if (BOXES) {
  const boxes = instanced(new THREE.BoxGeometry(1, 1, 1), 0x3a6ea5, BOXES)
  const side = Math.ceil(Math.sqrt(BOXES))
  for (let i = 0; i < BOXES; i++) {
    const h = 1 + ((i * 2654435761) % 7)
    boxes.setMatrixAt(i, matrix.makeScale(0.8, h, 0.8).setPosition(((i % side) - side / 2) * 1.6, h / 2, district.size.z / 2 + 6 + Math.floor(i / side) * 1.6))
  }
}

// ---- players: real ones over Lumamesh -----------------------------------------

const shape = new THREE.CapsuleGeometry(0.28, 0.7, 4, 12).translate(0, 0.63, 0)
function addAvatar(color) {
  const mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color }))
  game.scene.add(mesh)
  return mesh
}
const player = addAvatar(0xf7931a)
const others = new Map() // peer id -> mesh

let room = null
joinRoom(`${GAME.name}-${bitmapNumber}`, { nick })
  .then((joined) => {
    room = joined
    status.players = room.peers.size
    drawHud()
  })
  .catch((err) => console.warn('[net] single player:', err.message))

// ---- players: a simulated crowd -------------------------------------------------
// The same joinRoom(), over a simulated mesh instead of Lumamesh: each bot holds a
// few links and messages are passed on, as in a large real room. Nothing is sent.

let crowd = null
if (CROWD) {
  const sim = createSimMesh({ degree: 6 })
  const simRoom = await joinRoom('crowd', { nick, mesh: sim })
  addBots(sim, simRoom.roomId, CROWD, { area: Math.min(district.size.x, district.size.z) })
  const shapeOf = sim.stats(simRoom.roomId)
  crowd = { sim, room: simRoom, mesh: instanced(shape, 0xffffff, CROWD), packets: 0, last: 0 }
  status.crowd = `crowd: ${CROWD} SIMULATED players · each holds about ${shapeOf.linksPerMember.toFixed(0)} links, not ${CROWD} · a message crosses the room in ${shapeOf.hopsMax} hops`
  drawHud()
}

// ---- physics: Rapier from chain -------------------------------------------------

let physics = null
if (BALLS) {
  status.physics = 'physics: loading Rapier from chain'
  drawHud()
  loadRapier()
    .then((RAPIER) => {
      const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
      world.createCollider(RAPIER.ColliderDesc.cuboid(district.size.x, 0.5, district.size.z).setTranslation(0, -0.5, 0))
      const bodies = []
      const side = Math.ceil(Math.cbrt(BALLS))
      for (let i = 0; i < BALLS; i++) {
        const body = world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic().setTranslation(((i % side) - side / 2) * 1.2, 12 + Math.floor(i / (side * side)) * 1.2, ((Math.floor(i / side) % side) - side / 2) * 1.2),
        )
        world.createCollider(RAPIER.ColliderDesc.ball(0.45).setRestitution(0.5), body)
        bodies.push(body)
      }
      physics = { world, bodies, mesh: instanced(new THREE.SphereGeometry(0.45, 12, 8), 0x7fd18b, BALLS), ms: 0, steps: 0 }
    })
    .catch((err) => {
      status.physics = `physics: Rapier ${why(err)}`
      drawHud()
    })
}

// ---- wallet, ownership, names ---------------------------------------------------

async function showAccount(account) {
  if (!account) return (status.wallet = 'not connected'), drawHud()
  const short = account.address.slice(0, 8) + '…' + account.address.slice(-4)
  status.wallet = `${account.wallet} ${short}`
  drawHud()
  // each of these is read from chain, so each can fail on its own
  const [owner, names] = await Promise.allSettled([ownsBitmap(account.address, bitmapNumber), myNames()])
  const parts = [`${account.wallet} ${short}`]
  if (names.status === 'fulfilled' && names.value.length) parts.push(names.value.map((r) => r.name + '.0ns').join(', '))
  parts.push(owner.status === 'rejected' ? 'ownership not checked (chain not reachable)' : owner.value ? `owns ${bitmapNumber}.bitmap` : `does not own ${bitmapNumber}.bitmap`)
  status.wallet = parts.join(' · ')
  if (owner.status === 'fulfilled' && owner.value) player.material.color.set(0xffd54a) // the owner walks in gold
  drawHud()
}
onAccount(showAccount).catch(() => {}) // the wallet SDK loads on first use: no chain, no wallet line

// ---- controls -------------------------------------------------------------------

const panel = document.getElementById('panel')
function button(label, onClick) {
  const b = document.createElement('button')
  b.textContent = label
  b.onclick = onClick
  panel.appendChild(b)
  return b
}
/** A button that steps a setting through its values and reloads the page with it. */
function cycle(label, key, current, values) {
  button(`${label}: ${current}`, () => {
    const next = values[(values.indexOf(String(current)) + 1) % values.length]
    params.set(key, next)
    location.search = params
  })
}
button('Connect wallet', async () => {
  status.wallet = 'connecting'
  drawHud()
  try {
    const out = await connectWallet()
    if (out?.redirected) status.wallet = 'opening your wallet app'
  } catch (err) {
    status.wallet = err.code === 'NO_WALLET' ? 'no Bitcoin wallet found in this browser' : `not connected (${why(err)})`
  }
  drawHud()
})
cycle('Crowd', 'crowd', CROWD, ['0', '200', '1000', '2000'])
cycle('Physics', 'balls', BALLS, ['0', '200', '1000'])
cycle('Boxes', 'boxes', BOXES, ['0', '20000', '100000'])
cycle('Renderer', 'gpu', params.get('gpu') === 'webgpu' ? 'webgpu' : 'webgl', ['webgl', 'webgpu'])

// ---- loop -----------------------------------------------------------------------

const SPEED = 8
let yaw = Math.PI / 4
let frames = 0
let since = performance.now()
let drawn = { calls: 0, triangles: 0 }

game.add({
  // fixed 60 times a second: movement and game rules go here
  update(dt) {
    const { x, y } = input.move
    player.position.x += (x * Math.cos(yaw) - y * Math.sin(yaw)) * SPEED * dt
    player.position.z -= (x * Math.sin(yaw) + y * Math.cos(yaw)) * SPEED * dt
    player.position.y = district.heightAt(player.position.x, player.position.z)
    const state = { x: player.position.x, y: player.position.y, z: player.position.z }
    room?.setState(state)
    crowd?.room.setState(state)
    if (physics) {
      const t = performance.now()
      physics.world.step()
      physics.ms += performance.now() - t
      physics.steps++
    }
  },
  // once per drawn frame: camera and other players
  frame() {
    yaw -= input.look().dx * 0.005
    const p = player.position
    game.camera.position.set(p.x + Math.sin(yaw) * 9, p.y + 6, p.z + Math.cos(yaw) * 9)
    game.camera.lookAt(p.x, p.y + 1, p.z)

    if (room) {
      for (const peer of room.peers.values()) {
        const state = peer.sample()
        if (!state) continue
        if (!others.has(peer.id)) others.set(peer.id, addAvatar(0xf7931a))
        others.get(peer.id).position.set(state.x, state.y, state.z)
      }
      for (const [id, mesh] of others)
        if (!room.peers.has(id)) {
          game.scene.remove(mesh)
          others.delete(id)
        }
      if (status.players !== room.peers.size) {
        status.players = room.peers.size
        drawHud()
      }
    }

    if (crowd) {
      let i = 0
      for (const peer of crowd.room.peers.values()) {
        const s = peer.sample()
        // a bot not heard from yet is parked out of sight: the instance count stays fixed
        crowd.mesh.setMatrixAt(i++, s ? matrix.makeTranslation(s.x, district.heightAt(s.x, s.z), s.z) : matrix.makeTranslation(0, -1000, 0))
      }
      crowd.mesh.instanceMatrix.needsUpdate = true
    }
    if (physics) {
      physics.bodies.forEach((body, i) => {
        const t = body.translation()
        physics.mesh.setMatrixAt(i, matrix.makeTranslation(t.x, t.y, t.z))
      })
      physics.mesh.instanceMatrix.needsUpdate = true
    }

    // the renderer's counts for this frame exist only once it has drawn, which is after this function
    setTimeout(() => {
      const info = game.renderer.info.render
      drawn = { calls: info.drawCalls ?? info.calls, triangles: info.triangles }
    })
    frames++
    const now = performance.now()
    if (now - since < 1000) return
    const secs = (now - since) / 1000
    status.perf = ` · ${Math.round(frames / secs)} fps · ${drawn.calls} draw calls · ${drawn.triangles.toLocaleString()} triangles`
    if (crowd) {
      const got = crowd.sim.counters.deliveries
      status.perf += ` · ${Math.round((got - crowd.last) / secs).toLocaleString()} crowd packets in /s`
      crowd.last = got
    }
    if (physics?.steps) {
      status.physics = `physics: ${BALLS} balls · ${(physics.ms / physics.steps).toFixed(1)} ms a step · Rapier from chain`
      physics.ms = physics.steps = 0
    }
    frames = 0
    since = now
    drawHud()
  },
})

game.start()
