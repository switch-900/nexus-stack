// The best third-party libraries already on chain, one lazy loader each.
// Nothing here is fetched or bundled unless you call it.
//
//   import { libs } from './stack/index.js'
//   const { MeshBVH } = await libs.meshBvh()
//   const Tone = await libs.tone()
//
// Each returns the module exactly as inscribed. docs/EXPORTS.md lists what
// every one exports, recorded by loading it from chain (`npm run probe`).
// Everything here works with the plain profile's three.js (r185). The WebGPU
// set (three/webgpu, three/tsl, three-addons-webgpu, tsl-textures) is imported
// by name, like three itself. Libraries that need React (drei, postprocessing,
// zustand, the composer suite, @react-three/rapier) are imported by name in the
// R3F profile instead.

import { once } from './sdk.js'
import toneUrl from 'ord-url:tone'
import phaserUrl from 'ord-url:phaser'
import p5Url from 'ord-url:p5'
import matterUrl from 'ord-url:matter'
import gsapUrl from 'ord-url:gsap'
import animeUrl from 'ord-url:anime'
import signerUrl from 'ord-url:scure-btc-signer'
import cannonUrl from 'ord-url:cannon'
import glMatrixUrl from 'ord-url:gl-matrix'
import voronoiUrl from 'ord-url:voronoi'
import seedrandomUrl from 'ord-url:seedrandom'
import nippleUrl from 'ord-url:nipplejs'
import lilGuiUrl from 'ord-url:lil-gui'
import jszipUrl from 'ord-url:jszip'
import tfUrl from 'ord-url:tensorflow'
import tinySynthUrl from 'ord-url:webaudio-tinysynth'
import gltfExporterUrl from 'ord-url:gltf-exporter'

// models and avatars
/** { GLTFLoader, DRACOLoader, MeshoptDecoder }. loadGLTF() in assets.js wires them together. */
export const gltf = /* @__PURE__ */ once(() => import('gltf-draco'))
/** { FBXLoader } */
export const fbx = /* @__PURE__ */ once(() => import('fbx-loader'))
/** @pixiv/three-vrm: { VRMLoaderPlugin, VRMUtils, VRM, ... } */
export const vrm = /* @__PURE__ */ once(() => import('three-vrm'))
/** @pixiv/three-vrm-animation: { VRMAnimationLoaderPlugin, createVRMAnimationClip, ... } */
export const vrmAnimation = /* @__PURE__ */ once(() => import('three-vrm-animation'))

// geometry, collision, camera
/** three-mesh-bvh: { MeshBVH, acceleratedRaycast, computeBoundsTree, ... } */
export const meshBvh = /* @__PURE__ */ once(() => import('three-mesh-bvh'))
/** { mergeGeometries, mergeVertices, toCreasedNormals, ... } */
export const bufferGeometryUtils = /* @__PURE__ */ once(() => import('buffer-geometry-utils'))
/** camera-controls 2.7: the class. Call CameraControls.install({ THREE }) once before `new`. */
export const cameraControls = /* @__PURE__ */ once(() => import('camera-controls').then((m) => m.default))
/** { OrbitControls }: new OrbitControls(camera, renderer.domElement), then controls.update() each frame */
export const orbitControls = /* @__PURE__ */ once(() => import('orbit-controls'))
/** { TransformControls }: the move / rotate / scale gizmo. Add it to the scene, then controls.attach(object). */
export const transformControls = /* @__PURE__ */ once(() => import('transform-controls'))

// game architecture
/** miniplex ECS: { World, Query, Bucket, queue } */
export const miniplex = /* @__PURE__ */ once(() => import('miniplex'))

// procedural
/** tooloud: { Perlin, Simplex, Worley, Fractal } */
export const tooloud = /* @__PURE__ */ once(() => import('tooloud').then((m) => m.default))
/** GLSL source strings: { snoise, iqnoise, ... } */
export const shaderNoise = /* @__PURE__ */ once(() => import('shader-noise'))

// data
/** fflate: { gzipSync, gunzipSync, zipSync, unzipSync, strToU8, strFromU8, ... } */
export const fflate = /* @__PURE__ */ once(() => import('fflate'))
/** cbor-x: { encode, decode, Encoder, Decoder, ... } */
export const cbor = /* @__PURE__ */ once(() => import('cbor-x'))
/** pako 2.1: { gzip, ungzip, deflate, inflate, ... } */
export const pako = /* @__PURE__ */ once(() => import('pako'))

// ui without a compile step
/** htm 3.1: const html = htm.bind(React.createElement), then html`<div>...</div>` */
export const htm = /* @__PURE__ */ once(() => import('htm').then((m) => m.default))

// bitcoin
/** bitmon: { MondrianLayout, getPatternArray, getMondrian, ... } */
export const mondrian = /* @__PURE__ */ once(() => import('bitmap-mondrian'))
/** { fetchBlock, listInscriptions, toHex, ... } over /r/block */
export const blockParser = /* @__PURE__ */ once(() => import('block-parser'))

const scripts = new Map()
/**
 * Load a classic-script inscription once and resolve with the window global it sets.
 *   import url from 'ord-url:tone'                     // registry name -> chain path
 *   const Tone = await libs.script(url, 'Tone')
 */
export function script(url, globalName) {
  if (!scripts.has(url))
    scripts.set(
      url,
      new Promise((resolve, reject) => {
        const el = document.createElement('script')
        el.src = url
        el.onload = () => resolve()
        el.onerror = () => (scripts.delete(url), reject(new Error('script failed: ' + url)))
        document.head.appendChild(el)
      }),
    )
  return scripts.get(url).then(() => (globalName ? window[globalName] : undefined))
}

// classic scripts: each sets one window global, returned here
/** Tone.js 15: synths and sequencing with no audio files. Start it from a click. */
export const tone = () => script(toneUrl, 'Tone')
/** Phaser 3.80 */
export const phaser = () => script(phaserUrl, 'Phaser')
/** p5.js 2.0 (the constructor; use instance mode: new p5((sketch) => {...})) */
export const p5 = () => script(p5Url, 'p5')
/** matter.js 0.19: 2D rigid bodies */
export const matter = () => script(matterUrl, 'Matter')
/** GSAP 3.6 */
export const gsap = () => script(gsapUrl, 'gsap')
/** anime.js 3.2 */
export const anime = () => script(animeUrl, 'anime')
/** @scure/btc-signer 1.6: build, sign and decode transactions and PSBTs */
export const btcSigner = () => script(signerUrl, 'scureBtcSigner')

// physics, maths, procedural
/** cannon.js 0.6: 3D rigid bodies in plain JavaScript. Lighter than Rapier, no wasm. */
export const cannon = () => script(cannonUrl, 'CANNON')
/** gl-matrix 3.4: { vec2, vec3, vec4, mat3, mat4, quat, ... } on typed arrays */
export const glMatrix = () => script(glMatrixUrl, 'glMatrix')
/** Voronoi (the constructor): new Voronoi().compute(sites, { xl, xr, yt, yb }) -> { cells, edges, vertices } */
export const voronoi = () => script(voronoiUrl, 'Voronoi')
/** seedrandom: new seedrandom('seed') -> () => number. For ported code; rng() is the chain-seeded one. */
export const seedrandom = () => script(seedrandomUrl).then(() => Math.seedrandom)
/** TensorFlow.js 4.22. 1.4 MB of script: call it when it is needed, not at startup. */
export const tf = () => script(tfUrl, 'tf')

// input and tools
/** nipplejs 0.9: on-screen joystick, nipplejs.create({ zone, mode: 'static', position }) */
export const nipple = () => script(nippleUrl, 'nipplejs')
/** lil-gui 0.20: const { GUI } = await libs.lilGui(); new GUI().add(object, 'key', min, max) */
export const lilGui = () => script(lilGuiUrl, 'lil')
/** JSZip 3.10 (the constructor) */
export const jszip = () => script(jszipUrl, 'JSZip')
/** WebAudioTinySynth (the constructor): a General MIDI synth, synth.send([0x90, 60, 100]). Create it from a click. */
export const tinySynth = () => script(tinySynthUrl, 'WebAudioTinySynth')

/**
 * GLTFExporter (the class): new Exporter().parse(object, (gltf) => {}, { binary: true }).
 * It is a script from the old examples/js that assigns THREE.GLTFExporter, so
 * window.THREE is given a writable copy of three.js first.
 */
export const gltfExporter = /* @__PURE__ */ once(async () => {
  window.THREE = { ...(window.THREE || (await import('three'))) }
  await script(gltfExporterUrl)
  return window.THREE.GLTFExporter
})
