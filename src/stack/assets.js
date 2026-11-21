import * as THREE from 'three'
import { rng } from './ord.js'
import { gltf } from './libs.js'

/**
 * Scatter one geometry many times in a single draw call, each copy with its own
 * size, turn and tint, so one inscribed rock or tree reads as a whole forest.
 *
 *   scatter(rockGeometry, rockMaterial, 400, (i, rand) => ({ x, y, z }), { seed: bitmapNumber })
 *
 * `place` may return null to skip a copy. The material's colour is multiplied by the tint.
 */
export function scatter(geometry, material, count, place, { seed = 0, scale = [0.7, 1.4], hue = 0.04, light = 0.12 } = {}) {
  const rand = rng('scatter:' + seed)
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const pos = new THREE.Vector3()
  const size = new THREE.Vector3()
  const color = new THREE.Color()
  let n = 0
  for (let i = 0; i < count; i++) {
    const p = place(i, rand)
    if (!p) continue
    const s = rand.range(scale[0], scale[1])
    m.compose(pos.set(p.x, p.y ?? 0, p.z), q.setFromAxisAngle(up, rand() * Math.PI * 2), size.set(s, s * rand.range(0.85, 1.15), s))
    mesh.setMatrixAt(n, m)
    mesh.setColorAt(n, color.setHSL(0, 0, 1).offsetHSL(rand.range(-hue, hue), 0, -rand() * light))
    n++
  }
  mesh.count = n
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  return mesh
}

/**
 * Load a glTF / GLB inscription: `const gltf = await loadGLTF('/content/<id>')`.
 *
 * The loader is itself an inscription (GLTFLoader + DRACOLoader + MeshoptDecoder in
 * one module), fetched on the first call. Draco- and Meshopt-compressed models work;
 * KTX2 textures do not (no transcoder is on chain). Pass `importLoader` to use
 * another loader module.
 */
export async function loadGLTF(url, importLoader = gltf) {
  const mod = await importLoader()
  const Loader = mod.GLTFLoader || mod.default?.GLTFLoader || mod.default
  if (typeof Loader !== 'function') throw new Error('loadGLTF: module does not export GLTFLoader')
  const loader = new Loader()
  const Draco = mod.DRACOLoader || mod.default?.DRACOLoader
  if (Draco && loader.setDRACOLoader) loader.setDRACOLoader(new Draco())
  if (mod.MeshoptDecoder && loader.setMeshoptDecoder) loader.setMeshoptDecoder(mod.MeshoptDecoder)
  return loader.loadAsync(url)
}
