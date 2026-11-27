// Functional checks run by tools/probe.mjs after a module loads: does it
// actually work with the three.js this profile gives it? Each value is the
// source of an async function evaluated in the page; it returns a small JSON
// value on success and throws on failure.

import fs from 'node:fs'

const registry = JSON.parse(fs.readFileSync(new URL('../inscriptions.json', import.meta.url), 'utf8')).modules
/** A registry entry's chain path, as a string literal for check source. */
const url = (name) => JSON.stringify(`/content/${registry[name].ref}`)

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

/**
 * What a page must do before a module can be imported at all. Each value is an
 * expression that resolves when the page is ready; libs.js does the same at run time.
 */
export const before = {
  // troika reads a global THREE instead of importing three
  'troika-three-text': `import('three').then((m) => { window.THREE = m })`,
}

const revision = (want) => `async () => {
  const { REVISION } = await import('three')
  if (REVISION !== '${want}') throw new Error('three is r' + REVISION + ', expected r${want}')
  return 'r' + REVISION
}`

// One frame through three/webgpu: WebGPU where the browser has it, its WebGL 2 backend where not.
// Expects THREE, G (three/webgpu) and material in scope; leaves `backend` behind.
const oneFrame = `
      const renderer = new G.WebGPURenderer({ antialias: false })
      renderer.setSize(64, 64)
      await renderer.init()
      const scene = new THREE.Scene()
      scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 16, 8), material), new THREE.AmbientLight(0xffffff, 2))
      const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 10)
      camera.position.z = 3
      renderer.render(scene, camera)
      const backend = renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2'
      renderer.dispose()`

export const checks = {
  default: {
    three: revision(185),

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

    'orbit-controls': `async () => {
      const THREE = await import('three')
      const { OrbitControls } = await import('orbit-controls')
      const camera = new THREE.PerspectiveCamera()
      camera.position.set(0, 2, 5)
      const controls = new OrbitControls(camera, document.createElement('div'))
      controls.target.set(0, 1, 0)
      controls.update()
      if (!(controls instanceof THREE.EventDispatcher)) throw new Error('OrbitControls is not built on the page\\'s three.js')
      const dir = camera.getWorldDirection(new THREE.Vector3())
      if (!(dir.y < 0 && dir.z < 0)) throw new Error('camera does not look at the target')
      return 'updated'
    }`,

    'transform-controls': `async () => {
      const THREE = await import('three')
      const { TransformControls } = await import('transform-controls')
      const controls = new TransformControls(new THREE.PerspectiveCamera(), document.createElement('div'))
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
      const scene = new THREE.Scene()
      scene.add(mesh, controls)
      controls.attach(mesh)
      controls.setMode('rotate')
      scene.updateMatrixWorld(true)
      if (!(controls instanceof THREE.Object3D) || controls.object !== mesh) throw new Error('gizmo is not attached')
      return { mode: controls.mode }
    }`,

    'gltf-exporter': `async () => {
      const THREE = await import('three')
      window.THREE = { ...THREE } // the script assigns THREE.GLTFExporter, and a module namespace is read-only
      await new Promise((resolve, reject) => {
        const el = document.createElement('script')
        el.src = ${url('gltf-exporter')}
        el.onload = resolve
        el.onerror = () => reject(new Error('script failed to load'))
        document.head.appendChild(el)
      })
      if (typeof window.THREE.GLTFExporter !== 'function') throw new Error('THREE.GLTFExporter was not set')
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0xf7931a }))
      const gltf = await new Promise((resolve, reject) => {
        new window.THREE.GLTFExporter().parse(mesh, resolve, {})
        setTimeout(() => reject(new Error('export never finished')), 20000)
      })
      if (gltf.asset?.version !== '2.0' || gltf.meshes?.length !== 1) throw new Error('not a one-mesh glTF 2.0')
      return { meshes: gltf.meshes.length, accessors: gltf.accessors.length }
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

    pako: `async () => {
      const { gzip, ungzip } = await import('pako')
      const text = 'nexus '.repeat(50)
      const packed = gzip(new TextEncoder().encode(text))
      if (new TextDecoder().decode(ungzip(packed)) !== text) throw new Error('round trip failed')
      return { from: text.length, to: packed.length }
    }`,

    htm: `async () => {
      const htm = (await import('htm')).default
      const html = htm.bind((type, props, ...children) => ({ type, props, children }))
      const node = html(['<a href="/x">hi</a>'])
      if (node.type !== 'a' || node.props.href !== '/x' || node.children[0] !== 'hi') throw new Error(JSON.stringify(node))
      return node
    }`,

    // classic scripts: the probe has already added the script, so its global is there
    cannon: `async () => {
      const C = window.CANNON
      const world = new C.World()
      world.gravity.set(0, -9.82, 0)
      const body = new C.Body({ mass: 1, shape: new C.Sphere(0.5) })
      body.position.set(0, 5, 0)
      world.addBody(body)
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      if (!(body.position.y < 5)) throw new Error('body did not fall')
      return { version: C.version, fellTo: +body.position.y.toFixed(3) }
    }`,

    'gl-matrix': `async () => {
      const { vec3, mat4 } = window.glMatrix
      const out = vec3.transformMat4(vec3.create(), [1, 0, 0], mat4.fromTranslation(mat4.create(), [0, 2, 0]))
      if (out[0] !== 1 || out[1] !== 2) throw new Error('wrong transform')
      return [...out]
    }`,

    voronoi: `async () => {
      const diagram = new Voronoi().compute([{ x: 1, y: 1 }, { x: 3, y: 2 }, { x: 2, y: 3 }], { xl: 0, xr: 4, yt: 0, yb: 4 })
      if (diagram.cells.length !== 3) throw new Error('expected 3 cells')
      return { cells: diagram.cells.length, edges: diagram.edges.length }
    }`,

    seedrandom: `async () => {
      const a = new Math.seedrandom('nexus'), b = new Math.seedrandom('nexus'), c = new Math.seedrandom('other')
      const x = a()
      if (x !== b() || x === c()) throw new Error('not deterministic')
      return +x.toFixed(6)
    }`,

    nipplejs: `async () => {
      const zone = document.getElementById('app')
      zone.style.cssText = 'position:fixed;inset:0'
      const stick = window.nipplejs.create({ zone, mode: 'static', position: { left: '50%', top: '50%' } })
      if (typeof stick.on !== 'function') throw new Error('no manager')
      stick.destroy()
      return 'created'
    }`,

    'lil-gui': `async () => {
      const gui = new window.lil.GUI()
      const settings = { speed: 1 }
      gui.add(settings, 'speed', 0, 5).setValue(3)
      if (settings.speed !== 3) throw new Error('controller did not write the value')
      gui.destroy()
      return 'controller works'
    }`,

    jszip: `async () => {
      const zip = new JSZip()
      zip.file('a.txt', 'nexus')
      const bytes = await zip.generateAsync({ type: 'uint8array' })
      const back = await (await JSZip.loadAsync(bytes)).file('a.txt').async('string')
      if (back !== 'nexus') throw new Error('round trip failed')
      return { version: JSZip.version, zipBytes: bytes.length }
    }`,

    tensorflow: `async () => {
      const tf = window.tf
      await tf.setBackend('cpu')
      const sum = tf.tensor1d([1, 2, 3]).square().sum().dataSync()[0]
      if (sum !== 14) throw new Error('1 + 4 + 9 = ' + sum)
      return { version: tf.version?.tfjs || tf.version_core, backend: tf.getBackend() }
    }`,

    'webaudio-tinysynth': `async () => {
      const synth = new WebAudioTinySynth()
      const name = synth.getTimbreName(0, 0)
      if (!/piano/i.test(name)) throw new Error('program 0 is ' + name)
      return { program0: name }
    }`,

    // the WebGPU build, TSL and their addons, on the same core as three
    'three/webgpu': `async () => {
      const THREE = await import('three')
      const G = await import('three/webgpu')
      if (G.Vector3 !== THREE.Vector3 || G.Mesh !== THREE.Mesh) throw new Error('three and three/webgpu do not share one core')
      const material = new G.MeshBasicNodeMaterial()
      ${oneFrame}
      return { revision: G.REVISION, backend }
    }`,

    'three/tsl': `async () => {
      const THREE = await import('three')
      const G = await import('three/webgpu')
      const { Fn, color, mix, uv } = await import('three/tsl')
      const material = new G.MeshBasicNodeMaterial()
      material.colorNode = Fn(() => mix(color(0xf7931a), color(0x05070d), uv().y))()
      if (!material.colorNode.isNode) throw new Error('TSL did not build a node')
      ${oneFrame}
      return { backend }
    }`,

    'tsl-textures': `async () => {
      const THREE = await import('three')
      const G = await import('three/webgpu')
      const { marble, planet } = await import('tsl-textures')
      const material = new G.MeshStandardNodeMaterial()
      material.colorNode = marble({ scale: 2 })
      if (!material.colorNode?.isNode || typeof planet !== 'function') throw new Error('marble() did not return a node')
      ${oneFrame}
      return { backend }
    }`,

    'three-addons-webgpu': `async () => {
      const THREE = await import('three')
      const A = await import('three-addons-webgpu')
      const gltf = await new A.GLTFLoader().parseAsync(${JSON.stringify(TRIANGLE_GLTF)}, '')
      let mesh
      gltf.scene.traverse((o) => { if (o.isMesh) mesh = o })
      if (!(mesh instanceof THREE.Mesh)) throw new Error('parsed mesh is not a Mesh of the page\\'s three.js')
      const camera = new THREE.PerspectiveCamera()
      camera.position.set(0, 2, 5)
      new A.OrbitControls(camera, document.createElement('div')).update()
      const merged = A.mergeGeometries([new THREE.BoxGeometry(), new THREE.BoxGeometry().translate(2, 0, 0)])
      const post = ['bloom', 'fxaa', 'film', 'gaussianBlur', 'rgbShift', 'sobel', 'dotScreen', 'anamorphic'].filter((k) => typeof A[k] === 'function')
      if (post.length !== 8) throw new Error('post-processing nodes missing, found: ' + post)
      return { vertices: mesh.geometry.attributes.position.count, merged: merged.attributes.position.count, post: post.length }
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

    'model-viewer': `async () => {
      await import('model-viewer')
      const Element = customElements.get('model-viewer')
      if (!Element) throw new Error('<model-viewer> was not defined')
      const el = document.body.appendChild(document.createElement('model-viewer'))
      return { element: el instanceof Element }
    }`,

    // three r163 only: on newer three.js `new Text()` throws (customDepthMaterial is a getter in this build)
    'troika-three-text': `async () => {
      const THREE = await import('three')
      const { Text } = await import('troika-three-text')
      const text = new Text()
      text.font = ${url('font-press-start-2p')}
      text.text = 'nexus'
      await new Promise((resolve, reject) => {
        text.sync(resolve)
        setTimeout(() => reject(new Error('text was never laid out')), 30000)
      })
      if (!(text instanceof THREE.Mesh)) throw new Error('Text is not a Mesh of the page\\'s three.js')
      const glyphs = (text.textRenderInfo?.glyphBounds?.length || 0) / 4
      if (glyphs !== 5) throw new Error('expected 5 glyphs, got ' + glyphs)
      return { glyphs, font: 'on-chain ttf' }
    }`,

    'world-tools-1': `async () => {
      const m = await import('world-tools-1')
      for (const name of ['World', 'WorldLoader', 'VRM', 'useBakedTexture'])
        if (!m[name]) throw new Error('no ' + name)
      const animations = { ...m.QUATERNIUS_ANIMATIONS_1, ...m.QUATERNIUS_ANIMATIONS_2, ...m.QUATERNIUS_ANIMATIONS_3 }
      return { animations: Object.keys(animations).length }
    }`,
  },
}
