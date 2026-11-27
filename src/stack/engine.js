import * as THREE from 'three'

/**
 * Renderer + scene + camera + a fixed-timestep loop.
 *
 *   const game = createEngine({ parent })
 *   game.add({ update(dt, time) {}, frame(alpha, dt) {} })
 *   game.start()
 *
 * `update` runs at a fixed rate (deterministic: safe to mirror across peers),
 * `frame` runs once per rendered frame with the interpolation factor.
 *
 * Pass `renderer` to use your own, for example the WebGPU renderer from 'three/webgpu':
 *   createEngine({ parent, renderer: new WebGPURenderer({ antialias: true }) })
 */
export function createEngine({
  parent = document.body,
  hz = 60,
  maxDpr = 2,
  antialias = true,
  background = 0x05070d,
  fov = 55,
  renderer = new THREE.WebGLRenderer({ antialias, powerPreference: 'high-performance' }),
} = {}) {
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, maxDpr))
  parent.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(background)
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 2000)

  const resize = () => {
    const w = parent.clientWidth || innerWidth
    const h = parent.clientHeight || innerHeight
    renderer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  resize()
  addEventListener('resize', resize)

  const systems = []
  const step = 1 / hz
  let acc = 0
  let last = 0
  let time = 0
  let running = false

  const loop = (now) => {
    if (!running) return
    // clamp so a backgrounded tab does not replay minutes of simulation
    const dt = Math.min((now - last) / 1000, 0.1)
    last = now
    acc += dt
    while (acc >= step) {
      for (const s of systems) s.update?.(step, time)
      time += step
      acc -= step
    }
    const alpha = acc / step
    for (const s of systems) s.frame?.(alpha, dt)
    renderer.render(scene, camera)
  }

  return {
    THREE,
    renderer,
    scene,
    camera,
    get time() {
      return time
    },
    add(system) {
      systems.push(typeof system === 'function' ? { update: system } : system)
      return system
    },
    remove(system) {
      const i = systems.findIndex((s) => s === system || s.update === system)
      if (i >= 0) systems.splice(i, 1)
    },
    start() {
      if (running) return
      running = true
      last = performance.now()
      renderer.setAnimationLoop(loop)
    },
    stop() {
      running = false
      renderer.setAnimationLoop(null)
    },
    dispose() {
      this.stop()
      removeEventListener('resize', resize)
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
