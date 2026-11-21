// Example game, 2D edition: the same Bitmap district from above, in Phaser.
//   npm run dev:2d      then /2d.html?bitmap=840000&nick=switch
// No three.js is loaded: this file imports only the parts of the stack that
// do not need it. Phaser comes from chain as a classic script (libs.phaser()).

import { ord } from '../stack/ord.js'
import { loadDistrict } from '../stack/bitmap.js'
import { joinRoom } from '../stack/net.js'
import { phaser } from '../stack/libs.js'

const params = new URLSearchParams(location.search)
const bitmapNumber = Number(params.get('bitmap') ?? 840000)
const nick = params.get('nick') || 'anon-' + Math.random().toString(36).slice(2, 6)

const CELL = 16 // pixels per Mondrian unit
const SPEED = 220

const hud = document.getElementById('hud')
const status = { source: 'loading', block: '-', peers: 'offline', parcel: '' }
const drawHud = () =>
  (hud.innerHTML = `<b>${bitmapNumber}.bitmap</b> · ${status.source}<br>block ${status.block} · peers ${status.peers}${status.parcel}`)
drawHud()

const [Phaser, layout] = await Promise.all([
  phaser(),
  loadDistrict(bitmapNumber).catch((err) => {
    status.source = `cannot read this district from chain (${err.message})`
    drawHud()
    throw err
  }),
])
status.source = layout.standIn ? 'STAND-IN LAYOUT (no ord server)' : `${layout.slots.length} parcels on chain`
drawHud()

// which parcel is under a world position
const owner = new Int32Array(layout.width * layout.height).fill(-1)
layout.slots.forEach((s, i) => {
  for (let y = s.y; y < s.y + s.size && y < layout.height; y++)
    for (let x = s.x; x < s.x + s.size && x < layout.width; x++) owner[y * layout.width + x] = i
})
const slotAt = (px, py) => {
  const x = Math.floor(px / CELL)
  const y = Math.floor(py / CELL)
  return x < 0 || y < 0 || x >= layout.width || y >= layout.height ? -1 : owner[y * layout.width + x]
}

let room = null
const remotes = new Map() // peer id -> Phaser circle

class District extends Phaser.Scene {
  create() {
    const w = layout.width * CELL
    const h = layout.height * CELL

    // every parcel in one Graphics object: orange for the big ones down to blue for 1x1
    const g = this.add.graphics()
    for (const s of layout.slots) {
      const hue = 0.62 - Math.min(s.size, 9) * 0.065
      g.fillStyle(Phaser.Display.Color.HSLToColor(hue, 0.55, 0.36).color, 1)
      g.fillRect(s.x * CELL + 1, s.y * CELL + 1, s.size * CELL - 2, s.size * CELL - 2)
    }

    this.player = this.add.circle(w / 2, h / 2, 6, 0xffffff).setDepth(2)
    this.cameras.main.setBounds(-200, -200, w + 400, h + 400).startFollow(this.player, true, 0.15, 0.15)
    this.keys = this.input.keyboard.addKeys('W,A,S,D,UP,LEFT,DOWN,RIGHT')

    joinRoom(`nexus-stack-bitmap-${bitmapNumber}`, { nick })
      .then((r) => {
        room = r
        const count = () => ((status.peers = room.peers.size), drawHud())
        count()
        room.on('join', (p) => {
          const tint = Phaser.Display.Color.HSLToColor((parseInt(p.id.slice(-6), 16) % 360) / 360 || 0.1, 0.7, 0.6).color
          remotes.set(p.id, this.add.circle(0, 0, 6, tint).setDepth(1).setVisible(false))
          count()
        })
        room.on('leave', (p) => {
          remotes.get(p.id)?.destroy()
          remotes.delete(p.id)
          count()
        })
      })
      .catch((err) => console.warn('[net] single player:', err.message))
  }

  update(_, deltaMs) {
    const k = this.keys
    let dx = (k.D.isDown || k.RIGHT.isDown ? 1 : 0) - (k.A.isDown || k.LEFT.isDown ? 1 : 0)
    let dy = (k.S.isDown || k.DOWN.isDown ? 1 : 0) - (k.W.isDown || k.UP.isDown ? 1 : 0)
    const pointer = this.input.activePointer
    if (pointer.isDown) {
      const to = pointer.positionToCamera(this.cameras.main)
      dx = to.x - this.player.x
      dy = to.y - this.player.y
      if (Math.hypot(dx, dy) < 4) dx = dy = 0
    }
    const len = Math.hypot(dx, dy)
    if (len) {
      const step = (SPEED * deltaMs) / 1000 / len
      this.player.x = Phaser.Math.Clamp(this.player.x + dx * step, 0, layout.width * CELL)
      this.player.y = Phaser.Math.Clamp(this.player.y + dy * step, 0, layout.height * CELL)
    }

    const i = slotAt(this.player.x, this.player.y)
    const here = i < 0 ? '' : ` · parcel ${layout.slots[i].parcelNumber}`
    if (here !== status.parcel) (status.parcel = here), drawHud()

    if (!room) return
    room.setState({ x: this.player.x, y: this.player.y })
    for (const [id, dot] of remotes) {
      const s = room.peers.get(id)?.sample()
      if (s) dot.setVisible(true).setPosition(s.x, s.y)
    }
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'app',
  backgroundColor: '#05070d',
  scale: { mode: Phaser.Scale.RESIZE },
  scene: District,
})

ord.onBlock((height) => {
  status.block = height.toLocaleString('en-GB')
  drawHud()
})
