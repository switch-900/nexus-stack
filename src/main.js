// Example game: walk a Bitmap district with whoever else is in it.
//   ?bitmap=840000   which district          [ and ] walk to the districts next door
//   ?nick=switch     name shown to peers
// Connect a wallet to see whether the district is yours.
// Multiplayer degrades to single player when the mesh cannot be reached. In
// development a missing ord server gives a stand-in layout (the HUD says so);
// inside an inscription it is an error. Replace this file with your game.

import * as THREE from 'three'
import { createEngine, createInput, ord, rng, loadDistrict, buildDistrict, bitmapInfo, connectWallet, joinRoom } from './stack/index.js'

const params = new URLSearchParams(location.search)
const bitmapNumber = Number(params.get('bitmap') ?? 840000)
const nick = params.get('nick') || 'anon-' + Math.random().toString(36).slice(2, 6)

const SPEED = 6
const JUMP = 7.5
const GRAVITY = 22
const STEP = 0.5 // ledges up to this height are walked up; taller ones need a jump
const COINS = 21

const hud = document.getElementById('hud')
const status = { source: 'loading', owner: '', block: '-', coins: 0, peers: 'offline' }
const drawHud = () =>
  (hud.innerHTML = `<b>${bitmapNumber}.bitmap</b> · ${status.source}${status.owner}<br>block ${status.block} · sats ${status.coins}/${COINS} · peers ${status.peers}`)
drawHud()
const short = (address) => address.slice(0, 6) + '…' + address.slice(-4)

const game = createEngine({ parent: document.getElementById('app') })
const { scene, camera } = game
const input = createInput(game.renderer.domElement)

// ---- world -----------------------------------------------------------------

const layout = await loadDistrict(bitmapNumber).catch((err) => {
  status.source = `cannot read this district from chain (${err.message})`
  drawHud()
  throw err
})
const district = buildDistrict(layout)
status.source = layout.standIn ? 'STAND-IN LAYOUT (no ord server)' : `${layout.slots.length} parcels on chain`
scene.add(district.mesh)
drawHud()

// the district's own block hash seeds everything random, so every visitor sees the same world
const seed = await ord.blockhash(bitmapNumber).catch(() => 'offline:' + bitmapNumber)
const rand = rng(seed)

const sky = new THREE.Color().setHSL(rand(), 0.45, 0.07)
scene.background = sky
scene.fog = new THREE.Fog(sky, 30, 140)
scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x1a1208, 0.55))
const sun = new THREE.DirectionalLight(0xffe2b8, 1.7)
sun.position.set(rand.range(-1, 1), 1.2, rand.range(-1, 1))
scene.add(sun)

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(district.size.x + 80, district.size.z + 80).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x080b12, roughness: 1 }),
)
ground.position.y = -0.01
scene.add(ground)

// ---- sats to collect, placed by the block hash -----------------------------

const coinGeo = new THREE.OctahedronGeometry(0.32)
const coinMat = new THREE.MeshStandardMaterial({ color: 0xf7931a, emissive: 0xf7931a, emissiveIntensity: 0.6, roughness: 0.3 })
const coins = []
const pickedSlots = new Set()
while (coins.length < Math.min(COINS, layout.slots.length)) {
  const i = rand.int(0, layout.slots.length - 1)
  if (pickedSlots.has(i)) continue
  pickedSlots.add(i)
  const coin = new THREE.Mesh(coinGeo, coinMat)
  district.slotTop(i, coin.position).y += 0.9
  coin.userData.baseY = coin.position.y
  scene.add(coin)
  coins.push(coin)
}

// ---- player ----------------------------------------------------------------

const avatarGeo = new THREE.CapsuleGeometry(0.28, 0.7, 4, 12).translate(0, 0.63, 0)
const makeAvatar = (color) => new THREE.Mesh(avatarGeo, new THREE.MeshStandardMaterial({ color, roughness: 0.5 }))

const player = makeAvatar(0xffffff)
scene.add(player)
const pos = new THREE.Vector3(0.01, 0, 0.01)
pos.y = district.heightAt(pos.x, pos.z)
const prev = pos.clone()
let vy = 0
let grounded = true
let yaw = Math.PI / 4
let pitch = 0.45
const halfX = district.size.x / 2 + 6
const halfZ = district.size.z / 2 + 6

// ---- multiplayer: one room per Bitmap --------------------------------------

let room = null
const remotes = new Map()
joinRoom(`nexus-stack-bitmap-${bitmapNumber}`, { nick })
  .then((r) => {
    room = r
    const count = () => ((status.peers = room.peers.size), drawHud())
    count()
    room.on('join', (p) => {
      const mesh = makeAvatar(new THREE.Color().setHSL(rng(p.id)(), 0.7, 0.55))
      mesh.visible = false
      scene.add(mesh)
      remotes.set(p.id, mesh)
      count()
    })
    room.on('leave', (p) => {
      scene.remove(remotes.get(p.id))
      remotes.delete(p.id)
      count()
    })
  })
  .catch((err) => console.warn('[net] single player:', err.message))

// ---- who owns this district, and is it you? ----------------------------------

let account = null
const claim = layout.standIn ? null : bitmapInfo(bitmapNumber).catch(() => null)
const showOwner = async () => {
  const info = await claim
  if (!info) return
  status.owner = !info.valid ? ' · unclaimed' : info.owner === account?.address ? ' · <b>yours</b>' : ` · owner ${info.owner ? short(info.owner) : 'unknown'}`
  drawHud()
}
showOwner()

const walletButton = document.getElementById('wallet')
walletButton.onclick = async () => {
  walletButton.disabled = true
  try {
    const result = await connectWallet()
    if (result.redirected) return // a phone: the wallet app is opening this page
    account = result
    walletButton.textContent = short(account.address)
    showOwner()
  } catch (err) {
    walletButton.textContent = err.code === 'NO_WALLET' ? 'no wallet found' : 'connect wallet'
    console.warn('[wallet]', err.message)
  } finally {
    walletButton.disabled = false
  }
}

// ---- travel: the districts either side of this block --------------------------

addEventListener('keydown', (e) => {
  const step = e.code === 'BracketRight' ? 1 : e.code === 'BracketLeft' ? -1 : 0
  if (!step || bitmapNumber + step < 0) return
  params.set('bitmap', bitmapNumber + step)
  location.search = params
})

// ---- chain clock -----------------------------------------------------------

let pulse = 0
ord.onBlock((height) => {
  status.block = height.toLocaleString('en-GB')
  pulse = 1 // every new Bitcoin block flashes the sun
  drawHud()
})

// ---- systems ---------------------------------------------------------------

game.add({
  update(dt, time) {
    prev.copy(pos)

    const { x, y } = input.move
    const sin = Math.sin(yaw)
    const cos = Math.cos(yaw)
    const dx = (x * cos - y * sin) * SPEED * dt
    const dz = (-x * sin - y * cos) * SPEED * dt

    // move one axis at a time so you slide along walls instead of sticking
    const nx = THREE.MathUtils.clamp(pos.x + dx, -halfX, halfX)
    if (district.heightAt(nx, pos.z) <= pos.y + STEP) pos.x = nx
    const nz = THREE.MathUtils.clamp(pos.z + dz, -halfZ, halfZ)
    if (district.heightAt(pos.x, nz) <= pos.y + STEP) pos.z = nz

    if (input.action() && grounded) {
      vy = JUMP
      grounded = false
    }
    vy -= GRAVITY * dt
    pos.y += vy * dt
    const floor = district.heightAt(pos.x, pos.z)
    if (pos.y <= floor) {
      pos.y = floor
      vy = 0
      grounded = true
    } else grounded = false

    if (x || y) player.rotation.y = Math.atan2(dx, dz)

    for (const coin of coins) {
      if (!coin.visible) continue
      coin.rotation.y = time * 2
      coin.position.y = coin.userData.baseY + Math.sin(time * 3 + coin.position.x) * 0.12
      if (coin.position.distanceToSquared(pos) < 1.6) {
        coin.visible = false
        status.coins++
        drawHud()
      }
    }

    room?.setState({ x: pos.x, y: pos.y, z: pos.z, r: player.rotation.y, c: status.coins })
  },

  frame(alpha, dt) {
    player.position.lerpVectors(prev, pos, alpha)

    const look = input.look()
    yaw -= look.dx * 0.005
    pitch = THREE.MathUtils.clamp(pitch + look.dy * 0.004, 0.08, 1.35)
    const dist = 9
    camera.position.set(
      player.position.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      player.position.y + 1.2 + Math.sin(pitch) * dist,
      player.position.z + Math.cos(yaw) * Math.cos(pitch) * dist,
    )
    camera.lookAt(player.position.x, player.position.y + 1.1, player.position.z)

    if (room)
      for (const [id, mesh] of remotes) {
        const s = room.peers.get(id)?.sample()
        if (!s) continue
        mesh.visible = true
        mesh.position.set(s.x, s.y, s.z)
        mesh.rotation.y = s.r
      }

    pulse = Math.max(0, pulse - dt * 0.8)
    sun.intensity = 1.7 + pulse * 4
  },
})

game.start()
