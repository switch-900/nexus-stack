// Stress lab: the stack's engine, multiplayer, Bitmap, wallet, names and market
// code running together at a size you choose. It is built like a game: one page,
// with three.js and Rapier loaded from chain. The players, wallet, names, market
// and Bitmap claims are stand-ins (lab/sim/): no relay, no WebRTC, no wallet
// extension, no bitcoin.
//
//   ?players=1000   room size                 ?boxes=20000    extra instanced boxes to load the GPU
//   ?degree=6       links per member          ?hz=12          state packets a second, per player
//   ?moving=1       share of players moving   ?physics=0      Rapier balls to drop
//   ?gpu=webgpu     three's WebGPU renderer (it uses WebGL 2 where there is no WebGPU)

import * as THREE from 'three'
import { createEngine } from '../src/stack/engine.js'
import { joinRoom } from '../src/stack/net.js'
import { loadDistrict, ownsParcel } from '../src/stack/bitmap.js'
import { loadRapier } from '../src/stack/physics.js'
import { buildDistrict } from '../src/stack/district.js'
import { connectWallet, signMessage } from '../src/stack/wallet.js'
import { myNames } from '../src/stack/names.js'
import * as market from '../src/stack/market.js'
import { world } from './sim/world.js'
import { mesh as sim } from './sim/lumamesh.js'
import { addBots } from './bots.js'

const q = new URLSearchParams(location.search)
const num = (key, fallback) => (q.has(key) ? Number(q.get(key)) : fallback)
const PLAYERS = num('players', 1000)
const BOXES = num('boxes', 20000)
const HZ = num('hz', 12)
const BALLS = num('physics', 0)
const AREA = Math.max(60, Math.sqrt(PLAYERS) * 4)
const BITMAP = 840000
const hud = document.getElementById('hud')
const stats = (window.__lab = { ready: false })

// One function, with no await at the top level of the file: in the single-file build
// the stand-in SDKs are part of this file and are defined after this code, so
// nothing may wait on them until the whole file has run.
async function start() {
  // ---- renderer ---------------------------------------------------------------
  let renderer
  stats.renderer = 'WebGL'
  if (q.get('gpu') === 'webgpu') {
    const { WebGPURenderer } = await import('three/webgpu')
    renderer = new WebGPURenderer({ antialias: true })
    await renderer.init()
    stats.renderer = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGPURenderer on WebGL 2 (no WebGPU in this browser)'
  }
  const game = createEngine({ parent: document.getElementById('app'), ...(renderer ? { renderer } : {}) })

  // ---- a made-up chain: you, your parcels, a name, something to buy ------------
  world.install()
  const me = world.addWallet('UniSat').accounts[0]
  const stranger = world.account(99).address
  world.claimBitmap(BITMAP, stranger)
  for (let p = 0; p < 60; p++) world.claimParcel(p * 7, BITMAP, p % 3 === 0 ? me.address : stranger)
  world.registerName('you', me.address)
  const forSale = world.claimParcel(5, BITMAP, stranger)
  world.list(forSale, 40_000)

  // ---- world: the district, drawn the way the starter draws it -----------------
  const layout = await loadDistrict(BITMAP, { claims: true })
  const district = buildDistrict(layout)
  const sun = new THREE.DirectionalLight(0xffe2b8, 1.7)
  sun.position.set(0.6, 1.2, 0.4)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(AREA * 3, AREA * 3).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x10151f }))
  ground.position.y = -0.02
  game.scene.add(district.mesh, sun, new THREE.HemisphereLight(0xbfd4ff, 0x1a1208, 0.6), ground)

  // ---- wallet, ownership, names, buying ----------------------------------------
  const account = await connectWallet()
  const readsBefore = world.reads
  const claimed = layout.slots.filter((s) => s.claimed)
  const paintMine = async () => {
    const mine = []
    for (const s of claimed) if (await ownsParcel(account.address, s.parcelNumber, BITMAP)) mine.push(s.parcelNumber)
    for (const n of mine) district.paint(layout.slots.findIndex((s) => s.parcelNumber === n), 0xf7931a)
    return mine.length
  }
  const ownedBefore = await paintMine()
  const quote = await market.estimateBuy(forSale)
  const bought = await market.buy(forSale)
  stats.wallet = {
    wallet: account.wallet,
    address: account.address.slice(0, 10) + '…',
    names: (await myNames()).map((r) => r.name + '.0ns'),
    signed: (await signMessage('lab')).signature.startsWith('simsig:'),
    parcelsClaimed: claimed.length,
    ownedBefore,
    boughtFor: bought.totalSats,
    quoted: quote.totalSats,
    ownedAfter: await paintMine(),
    ordReads: world.reads - readsBefore,
  }

  // ---- players ------------------------------------------------------------------
  const room = await joinRoom('stress-lab', { nick: 'you', hz: HZ, mesh: sim })
  addBots(sim, room.roomId, PLAYERS - 1, { hz: HZ, area: AREA, moving: num('moving', 1) })
  const shape = sim.stats(room.roomId)

  // every other player is one instance of one capsule: one draw call for the whole crowd
  const crowd = new THREE.InstancedMesh(
    new THREE.CapsuleGeometry(0.28, 0.7, 4, 12).translate(0, 0.63, 0),
    new THREE.MeshStandardMaterial({ color: 0xffffff }),
    Math.max(1, PLAYERS - 1),
  )
  crowd.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  crowd.frustumCulled = false
  game.scene.add(crowd)

  // GPU load: a block of boxes beside the district, also one draw call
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

  // ---- physics: balls dropped on the ground, stepped by the Rapier that is on chain ----
  let physics = null
  if (BALLS > 0) {
    stats.physicsFrom = 'chain'
    const RAPIER = await loadRapier().catch(async (err) => {
      // dev server only, and left out of the build: with no chain to read, use the npm copy
      if (!__LAB_DEV_SERVER__) throw err
      const npm = (await import('@dimforge/rapier3d-compat')).default
      await npm.init()
      stats.physicsFrom = 'npm (chain not reachable)'
      return npm
    })
    const sim3d = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
    sim3d.createCollider(RAPIER.ColliderDesc.cuboid(AREA * 2, 0.5, AREA * 2).setTranslation(0, -0.5, 0))
    const bodies = []
    const side = Math.ceil(Math.cbrt(BALLS))
    for (let i = 0; i < BALLS; i++) {
      const body = sim3d.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(((i % side) - side / 2) * 1.3 - AREA * 0.7, 3 + Math.floor(i / (side * side)) * 1.3, (Math.floor(i / side) % side - side / 2) * 1.3),
      )
      sim3d.createCollider(RAPIER.ColliderDesc.ball(0.5).setRestitution(0.4), body)
      bodies.push(body)
    }
    const balls = new THREE.InstancedMesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshStandardMaterial({ color: 0x7fd18b }), BALLS)
    balls.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    balls.frustumCulled = false
    game.scene.add(balls)
    physics = { sim3d, bodies, balls, ms: 0, steps: 0 }
  }

  // ---- loop ----------------------------------------------------------------------
  const matrix = new THREE.Matrix4()
  let frames = 0
  let worst = 0
  let sampleMs = 0
  let lastHud = performance.now()
  let lastDeliveries = sim.counters.deliveries
  let angle = 0
  let drawn = { calls: 0, triangles: 0 }

  game.add({
    update(dt) {
      angle += dt * 0.1
      room.setState({ x: Math.cos(angle * 3) * 4, y: 0, z: Math.sin(angle * 3) * 4 })
      if (physics) {
        const t = performance.now()
        physics.sim3d.step()
        physics.ms += performance.now() - t
        physics.steps++
      }
    },
    frame(alpha, dt) {
      const t = performance.now()
      let shown = 0
      let slot = 0
      for (const peer of room.peers.values()) {
        const s = peer.sample()
        // the instance count stays fixed (the WebGPU renderer does not follow a changing one):
        // a player not heard from yet is parked out of sight
        if (s) (shown++, matrix.makeTranslation(s.x, district.heightAt(s.x, s.z), s.z))
        else matrix.makeTranslation(0, -1000, 0)
        crowd.setMatrixAt(slot++, matrix)
      }
      crowd.instanceMatrix.needsUpdate = true
      sampleMs += performance.now() - t

      if (physics) {
        physics.bodies.forEach((body, i) => {
          const p = body.translation()
          physics.balls.setMatrixAt(i, matrix.makeTranslation(p.x, p.y, p.z))
        })
        physics.balls.instanceMatrix.needsUpdate = true
      }

      game.camera.position.set(Math.sin(angle) * AREA * 0.9, AREA * 0.45, Math.cos(angle) * AREA * 0.9)
      game.camera.lookAt(0, 0, 0)

      // the renderer's counts for this frame exist only once it has drawn, which is after this function
      setTimeout(() => {
        const info = game.renderer.info.render
        drawn = { calls: info.drawCalls ?? info.calls, triangles: info.triangles }
      })
      frames++
      worst = Math.max(worst, dt * 1000)
      const now = performance.now()
      if (now - lastHud < 1000) return
      const secs = (now - lastHud) / 1000
      Object.assign(stats, {
        ready: true,
        players: room.size,
        shown,
        fps: Math.round(frames / secs),
        worstFrameMs: Math.round(worst),
        packetsIn: Math.round((sim.counters.deliveries - lastDeliveries) / secs),
        sampleMsPerFrame: +(sampleMs / frames).toFixed(2),
        drawCalls: drawn.calls,
        triangles: drawn.triangles,
        links: room.raw.peers.size,
        hopsWorst: shape.hopsMax,
        physicsBalls: BALLS,
        physicsMsPerStep: physics?.steps ? +(physics.ms / physics.steps).toFixed(2) : 0,
      })
      const w = stats.wallet
      hud.textContent =
        `SIMULATED · ${stats.players} players, ${shown} drawn · you hold ${stats.links} links (full mesh: ${stats.players - 1}) · worst path ${stats.hopsWorst} hops\n` +
        `${stats.renderer} · ${stats.fps} fps · worst frame ${stats.worstFrameMs} ms · ${stats.drawCalls} draw calls · ${stats.triangles.toLocaleString()} triangles\n` +
        `${stats.packetsIn.toLocaleString()} state packets in /s · reading every player ${stats.sampleMsPerFrame} ms a frame` +
        (physics ? ` · ${BALLS} balls, ${stats.physicsMsPerStep} ms a physics step, Rapier from ${stats.physicsFrom}` : '') +
        `\n${w.wallet} ${w.address} · ${w.names.join(', ')} · owned ${w.ownedBefore} of ${w.parcelsClaimed} claimed parcels, ${w.ownedAfter} after buying one for ${w.boughtFor.toLocaleString()} sats · ${w.ordReads} ord reads`
      frames = 0
      worst = 0
      sampleMs = 0
      if (physics) (physics.ms = 0), (physics.steps = 0)
      lastHud = now
      lastDeliveries = sim.counters.deliveries
    },
  })
  game.start()
}

start().catch((err) => {
  hud.textContent = 'The lab stopped: ' + err.message
  throw err
})
