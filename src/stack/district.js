import * as THREE from 'three'
import { rng } from './ord.js'

/**
 * Turn a layout into one InstancedMesh (a single draw call however many parcels).
 * Bigger parcels are taller. Returns helpers for walking on it.
 */
export function buildDistrict(layout, { cell = 2, gap = 0.12, seed = layout.bitmapNumber } = {}) {
  const { width, height, slots } = layout
  const rand = rng('paint:' + seed)

  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0) // origin at the base
  const material = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.1 })
  const mesh = new THREE.InstancedMesh(box, material, slots.length)

  const heights = new Float32Array(slots.length)
  const owner = new Int32Array(width * height).fill(-1)
  const m = new THREE.Matrix4()
  const color = new THREE.Color()
  const offX = (-width * cell) / 2
  const offZ = (-height * cell) / 2

  slots.forEach((s, i) => {
    const h = (heights[i] = 0.25 + s.size * 0.42 + rand() * 0.2)
    const span = s.size * cell
    m.makeScale(span - gap, h, span - gap)
    m.setPosition(offX + s.x * cell + span / 2, 0, offZ + s.y * cell + span / 2)
    mesh.setMatrixAt(i, m)
    // orange for the big parcels down to deep blue for 1x1, each one slightly different
    color.setHSL(0.62 - Math.min(s.size, 9) * 0.065 + rand.range(-0.02, 0.02), 0.55, 0.3 + rand() * 0.14)
    mesh.setColorAt(i, color)
    for (let y = s.y; y < s.y + s.size && y < height; y++)
      for (let x = s.x; x < s.x + s.size && x < width; x++) owner[y * width + x] = i
  })
  mesh.instanceMatrix.needsUpdate = true
  mesh.instanceColor.needsUpdate = true

  /** Index into layout.slots under a world position, or -1 off the district. */
  const slotAt = (wx, wz) => {
    const x = Math.floor((wx - offX) / cell)
    const y = Math.floor((wz - offZ) / cell)
    return x < 0 || y < 0 || x >= width || y >= height ? -1 : owner[y * width + x]
  }
  const heightAt = (wx, wz) => {
    const i = slotAt(wx, wz)
    return i < 0 ? 0 : heights[i]
  }
  /** World position of the centre of a slot's roof. */
  const slotTop = (i, out = new THREE.Vector3()) => {
    const s = slots[i]
    const span = s.size * cell
    return out.set(offX + s.x * cell + span / 2, heights[i], offZ + s.y * cell + span / 2)
  }

  /** Recolour one parcel, for example to mark the ones the player owns. */
  const paint = (i, value) => {
    mesh.setColorAt(i, color.set(value))
    mesh.instanceColor.needsUpdate = true
  }

  return { mesh, layout, cell, heightAt, slotAt, slotTop, paint, size: { x: width * cell, z: height * cell } }
}
