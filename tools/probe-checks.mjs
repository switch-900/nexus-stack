// Functional checks run by tools/probe.mjs after a module loads: does it
// actually work with the three.js this profile gives it? Each value is the
// source of an async function evaluated in the page; it returns a small JSON
// value on success and throws on failure.

// one triangle, buffer embedded as a data: URI
const TRIANGLE_GLTF = JSON.stringify({
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  buffers: [{ uri: 'data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAA', byteLength: 36 }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', max: [1, 1, 0], min: [0, 0, 0] }],
})

const revision = (want) => `async () => {
  const { REVISION } = await import('three')
  if (REVISION !== '${want}') throw new Error('three is r' + REVISION + ', expected r${want}')
  return 'r' + REVISION
}`

export const checks = {
  default: {
    three: revision(178),

    'gltf-draco': `async () => {
      const THREE = await import('three')
      const { GLTFLoader, DRACOLoader } = await import('gltf-draco')
      const loader = new GLTFLoader()
      loader.setDRACOLoader(new DRACOLoader())
      const gltf = await loader.parseAsync(${JSON.stringify(TRIANGLE_GLTF)}, '')
      let mesh
      gltf.scene.traverse((o) => { if (o.isMesh) mesh = o })
      if (!(mesh instanceof THREE.Mesh)) throw new Error('parsed mesh is not a Mesh of the page\\'s three.js')
      return { vertices: mesh.geometry.attributes.position.count }
    }`,

    'three-mesh-bvh': `async () => {
      const THREE = await import('three')
      const { MeshBVH, acceleratedRaycast, computeBoundsTree } = await import('three-mesh-bvh')
      const geometry = new THREE.BoxGeometry(2, 2, 2)
      geometry.boundsTree = new MeshBVH(geometry)
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
      mesh.raycast = acceleratedRaycast
      mesh.updateMatrixWorld()
      const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1))
      const hits = ray.intersectObject(mesh)
      if (!hits.length || Math.abs(hits[0].distance - 4) > 1e-4) throw new Error('raycast missed')
      return { distance: hits[0].distance, compute: typeof computeBoundsTree }
    }`,

    'buffer-geometry-utils': `async () => {
      const THREE = await import('three')
      const { mergeGeometries, mergeVertices } = await import('buffer-geometry-utils')
      const merged = mergeGeometries([new THREE.BoxGeometry(), new THREE.BoxGeometry().translate(2, 0, 0)])
      if (!(merged instanceof THREE.BufferGeometry)) throw new Error('not a BufferGeometry')
      return { merged: merged.attributes.position.count, welded: mergeVertices(merged).attributes.position.count }
    }`,

    'three-vrm': `async () => {
      const { GLTFLoader } = await import('gltf-draco')
      const { VRMLoaderPlugin, VRMUtils } = await import('three-vrm')
      const loader = new GLTFLoader()
      loader.register((parser) => new VRMLoaderPlugin(parser))
      const gltf = await loader.parseAsync(${JSON.stringify(TRIANGLE_GLTF)}, '')
      return { plugin: 'registered', vrm: gltf.userData.vrm ?? null, utils: typeof VRMUtils.rotateVRM0 }
    }`,

    'three-vrm-animation': `async () => {
      const { GLTFLoader } = await import('gltf-draco')
      const { VRMAnimationLoaderPlugin } = await import('three-vrm-animation')
      const loader = new GLTFLoader()
      loader.register((parser) => new VRMAnimationLoaderPlugin(parser))
      await loader.parseAsync(${JSON.stringify(TRIANGLE_GLTF)}, '')
      return 'registered'
    }`,

    'fbx-loader': `async () => {
      const THREE = await import('three')
      const { FBXLoader } = await import('fbx-loader')
      const loader = new FBXLoader()
      if (!(loader instanceof THREE.Loader)) throw new Error('FBXLoader does not extend the page\\'s THREE.Loader')
      return 'constructed'
    }`,

    'camera-controls': `async () => {
      const THREE = await import('three')
      const CameraControls = (await import('camera-controls')).default
      CameraControls.install({ THREE })
      const controls = new CameraControls(new THREE.PerspectiveCamera(), document.createElement('div'))
      controls.setLookAt(0, 2, 5, 0, 0, 0, false)
      controls.update(0.016)
      return 'updated'
    }`,

    tooloud: `async () => {
      const tooloud = (await import('tooloud')).default
      const n = tooloud.Perlin.noise(0.3, 0.7, 0.1)
      if (typeof n !== 'number' || Number.isNaN(n)) throw new Error('no noise value')
      return { perlin: +n.toFixed(4) }
    }`,

    lumamesh: `async () => {
      const m = await import('lumamesh')
      if (typeof m.connect !== 'function') throw new Error('no connect()')
      return m.VERSION
    }`,

    'bitmap-sdk': `async () => {
      const { VERSION, getBitmapMondrian, validateBitmap } = await import('bitmap-sdk')
      const m = await getBitmapMondrian(840000)
      const v = await validateBitmap(840000)
      if (!m.slots.length) throw new Error('empty layout')
      return { version: VERSION, parcels: m.slots.length, width: m.width, height: m.height, source: m.source, claimed: v.valid }
    }`,

    fflate: `async () => {
      const { gzipSync, gunzipSync, strToU8, strFromU8 } = await import('fflate')
      const text = 'nexus '.repeat(50)
      const packed = gzipSync(strToU8(text))
      if (strFromU8(gunzipSync(packed)) !== text) throw new Error('round trip failed')
      return { from: text.length, to: packed.length }
    }`,
  },

  r3f: {
    three: revision(163),

    '@react-three/fiber': `async () => {
      const THREE = await import('three')
      const React = await import('react')
      const { createRoot } = await import('react-dom/client')
      const { Canvas, useThree } = await import('@react-three/fiber')
      const host = document.getElementById('app')
      host.style.cssText = 'width:320px;height:240px'
      const seen = await new Promise((resolve, reject) => {
        const Probe = () => {
          const scene = useThree((s) => s.scene)
          React.useEffect(() => resolve(scene), [scene])
          return React.createElement('mesh', null, React.createElement('boxGeometry'))
        }
        createRoot(host).render(React.createElement(Canvas, { onError: reject }, React.createElement(Probe)))
        setTimeout(() => reject(new Error('Canvas never mounted')), 20000)
      })
      if (!(seen instanceof THREE.Scene)) throw new Error('fiber uses a different three.js than the page')
      return { children: seen.children.length, react: React.version }
    }`,

    rapier: `async () => {
      const m = await import('rapier')
      const R = m.rapier
      const world = new R.World({ x: 0, y: -9.81, z: 0 })
      const body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, 5, 0))
      world.createCollider(R.ColliderDesc.ball(0.5), body)
      for (let i = 0; i < 60; i++) world.step()
      const y = body.translation().y
      if (!(y < 5)) throw new Error('body did not fall')
      return { fellTo: +y.toFixed(3), Physics: typeof m.Physics, RigidBody: typeof m.RigidBody }
    }`,
  },
}
