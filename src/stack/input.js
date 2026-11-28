/**
 * Keyboard + touch in one place. Mobile first: the left half of the screen is a
 * floating thumb stick, the right half is look-drag, a short tap anywhere is "action".
 *
 *   const input = createInput(canvas)
 *   input.move      // { x, y } each -1..1 (y = forward)
 *   input.look()    // { dx, dy } pixels dragged since the last call
 *   input.action()  // true once per jump/tap press
 */
export function createInput(el = document.body) {
  const keys = new Set()
  const move = { x: 0, y: 0 }
  let lookX = 0
  let lookY = 0
  let actionQueued = false

  // keys typed into a text field (a search box, even inside a shadow root) are not for the game
  const typing = (e) => {
    const el = e.composedPath?.()[0] ?? e.target
    return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
  }
  const onKey = (down) => (e) => {
    if (down) {
      if (typing(e)) return
      if (e.code === 'Space' && !keys.has('Space')) actionQueued = true
      keys.add(e.code)
    } else keys.delete(e.code)
  }
  const keyDown = onKey(true)
  const keyUp = onKey(false)
  addEventListener('keydown', keyDown)
  addEventListener('keyup', keyUp)
  addEventListener('blur', () => keys.clear())

  // pointers: id -> { role, startX, startY, x, y, t, moved }
  const pointers = new Map()
  const stick = { x: 0, y: 0 }
  const RADIUS = 56

  const down = (e) => {
    const touch = e.pointerType === 'touch'
    const role = touch && e.clientX < innerWidth / 2 && ![...pointers.values()].some((p) => p.role === 'stick') ? 'stick' : 'look'
    pointers.set(e.pointerId, { role, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, t: performance.now(), moved: 0 })
    el.setPointerCapture?.(e.pointerId)
  }
  const drag = (e) => {
    const p = pointers.get(e.pointerId)
    if (!p) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    p.x = e.clientX
    p.y = e.clientY
    p.moved += Math.abs(dx) + Math.abs(dy)
    if (p.role === 'look') {
      lookX += dx
      lookY += dy
    } else {
      const sx = (p.x - p.startX) / RADIUS
      const sy = (p.y - p.startY) / RADIUS
      const len = Math.max(1, Math.hypot(sx, sy))
      stick.x = sx / len
      stick.y = -sy / len
    }
  }
  const up = (e) => {
    const p = pointers.get(e.pointerId)
    if (!p) return
    pointers.delete(e.pointerId)
    if (p.role === 'stick') stick.x = stick.y = 0
    if (e.pointerType === 'touch' && p.moved < 12 && performance.now() - p.t < 250) actionQueued = true
  }
  el.addEventListener('pointerdown', down)
  el.addEventListener('pointermove', drag)
  el.addEventListener('pointerup', up)
  el.addEventListener('pointercancel', up)
  el.addEventListener('contextmenu', (e) => e.preventDefault())

  const key = (...codes) => codes.some((c) => keys.has(c))

  return {
    get move() {
      const kx = (key('KeyD', 'ArrowRight') ? 1 : 0) - (key('KeyA', 'ArrowLeft') ? 1 : 0)
      const ky = (key('KeyW', 'ArrowUp') ? 1 : 0) - (key('KeyS', 'ArrowDown') ? 1 : 0)
      const x = kx + stick.x
      const y = ky + stick.y
      const len = Math.max(1, Math.hypot(x, y))
      move.x = x / len
      move.y = y / len
      return move
    },
    look() {
      const out = { dx: lookX, dy: lookY }
      lookX = lookY = 0
      return out
    },
    action() {
      const was = actionQueued
      actionQueued = false
      return was
    },
    pressed: (code) => keys.has(code),
    dispose() {
      removeEventListener('keydown', keyDown)
      removeEventListener('keyup', keyUp)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', drag)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    },
  }
}
