// Your game starts here. This starter walks a Bitmap district with whoever else is in it.
//   ?bitmap=840000   which district        ?nick=alice   the name other players see
// README.md shows what else the stack gives you: wallets, ownership, physics, models, audio.

import * as THREE from 'three'
import { createEngine, createInput, loadDistrict, buildDistrict, joinRoom } from './stack/index.js'
import { GAME } from './config.js'

const params = new URLSearchParams(location.search)
const bitmapNumber = Number(params.get('bitmap') ?? GAME.bitmap)
const nick = params.get('nick') || 'player-' + Math.random().toString(36).slice(2, 6)

document.title = GAME.title
const hud = document.getElementById('hud')
const status = { district: 'loading', players: 'offline' }
const drawHud = () => (hud.textContent = `${GAME.title} · ${bitmapNumber}.bitmap · ${status.district} · other players: ${status.players}`)
drawHud()

const game = createEngine({ parent: document.getElementById('app') })
const input = createInput(game.renderer.domElement)

// ---- world: one box per transaction in the block ----------------------------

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

// ---- players ----------------------------------------------------------------

const shape = new THREE.CapsuleGeometry(0.28, 0.7, 4, 12).translate(0, 0.63, 0)
function addAvatar(color) {
  const mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color }))
  game.scene.add(mesh)
  return mesh
}
const player = addAvatar(0xffffff)
const others = new Map() // peer id -> mesh

let room = null
joinRoom(`${GAME.name}-${bitmapNumber}`, { nick })
  .then((joined) => {
    room = joined
    status.players = room.peers.size
    drawHud()
  })
  .catch((err) => console.warn('[net] single player:', err.message))

// ---- loop -------------------------------------------------------------------

const SPEED = 8
let yaw = Math.PI / 4

game.add({
  // fixed 60 times a second: movement and game rules go here
  update(dt) {
    const { x, y } = input.move
    player.position.x += (x * Math.cos(yaw) - y * Math.sin(yaw)) * SPEED * dt
    player.position.z -= (x * Math.sin(yaw) + y * Math.cos(yaw)) * SPEED * dt
    player.position.y = district.heightAt(player.position.x, player.position.z)
    room?.setState({ x: player.position.x, y: player.position.y, z: player.position.z })
  },
  // once per drawn frame: camera and other players
  frame() {
    yaw -= input.look().dx * 0.005
    const p = player.position
    game.camera.position.set(p.x + Math.sin(yaw) * 9, p.y + 6, p.z + Math.cos(yaw) * 9)
    game.camera.lookAt(p.x, p.y + 1, p.z)

    if (!room) return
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
  },
})

game.start()
