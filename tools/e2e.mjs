// End-to-end test, in a real browser against live chain data from your ord server.
//
//   npm run test:e2e              everything
//   npm run test:e2e -- --shots   also save a screenshot of your game to dist/e2e/
//
// Part 1 serves the source through the dev server and calls the stack directly
// (chain reads, Bitmap data, Rapier, glTF, wallet, multiplayer, React). It does
// not depend on your game. Part 2 builds your game and the runtime module and
// serves the exact files you would inscribe, under ord's security policy: your
// game must load without errors. It checks nothing about what the game shows;
// add your own checks there.
//
// Checks marked (net) need services outside ord: the Lumamesh relay and
// WebRTC. They are reported but do not fail the run unless --strict is given,
// because a sandboxed CI runner often has no UDP.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { build, createServer, preview } from 'vite'
import { launch, freePort } from './browser.mjs'
import { ordJson } from './ord-client.js'
import { refToPath } from './vite-plugin-ordinals.js'

// the six parts of Rapier's JavaScript: a real multi-part brotli stream to decode
const COMPAT_JS_PARTS = [
  '0dbc9ea9f87f52fe9077c900439784f7b44362d3a63d338a97c4195d689a6fc5i0',
  '0dbc9ea9f87f52fe9077c900439784f7b44362d3a63d338a97c4195d689a6fc5i1',
  '0dbc9ea9f87f52fe9077c900439784f7b44362d3a63d338a97c4195d689a6fc5i2',
  'e04e76526e6ac338d3be7ce371c1492ff12192960a53cb8f4fec3b4abe941f42i0',
  'e04e76526e6ac338d3be7ce371c1492ff12192960a53cb8f4fec3b4abe941f42i1',
  'e04e76526e6ac338d3be7ce371c1492ff12192960a53cb8f4fec3b4abe941f42i2',
]

const strict = process.argv.includes('--strict')
const shots = process.argv.includes('--shots')
const BITMAP = 840000
const results = []
const skipped = []
// on GitHub a failure is also an annotation, so it can be read without opening the log
const annotate = (text) => process.env.GITHUB_ACTIONS && console.log(`::error title=e2e::${String(text).replace(/\s+/g, ' ').slice(0, 400)}`)
let doing = 'starting the browser'
const check = (name, ok, detail = '', { net = false } = {}) => {
  const soft = net && !strict
  results.push({ ok: ok || soft })
  if (!ok && soft) skipped.push(`${name} (${String(detail).slice(0, 120).split('\n')[0]})`)
  if (!ok && !soft) annotate(`${name}: ${detail}`)
  console.log(`${ok ? 'PASS' : soft ? 'SKIP' : 'FAIL'}  ${name}${net ? ' (net)' : ''}${detail ? `  (${detail})` : ''}`)
  return ok
}
const attempt = async (name, fn, opts) => {
  doing = name
  try {
    const detail = await fn()
    return check(name, true, detail === undefined ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail), opts)
  } catch (err) {
    return check(name, false, err.message, opts)
  }
}

// a wallet test double: what the UniSat extension injects, holding whatever address it is given
const fakeWallet = (address) => `
  window.unisat = {
    requestAccounts: async () => [${JSON.stringify(address)}],
    getAccounts: async () => [${JSON.stringify(address)}],
    getPublicKey: async () => '02' + '11'.repeat(32),
    getBalance: async () => ({ confirmed: 123456, unconfirmed: 0, total: 123456 }),
    getNetwork: async () => 'livenet',
    getInscriptions: async () => ({ total: 0, list: [] }),
    signMessage: async (text) => 'signed:' + text,
    on() {}, removeListener() {},
  }`

// the whole run takes two or three minutes: one that is still going after fifteen is stuck
setTimeout(() => {
  annotate(`stuck in: ${doing}`)
  console.error(`
Stopped after 15 minutes, stuck in: ${doing}`)
  process.exit(1)
}, 15 * 60_000).unref()

// a page with no icon asks for /favicon.ico and logs the 404: not an error of ours
const realErrors = (p) => p.errors.filter((e) => !/favicon/.test(e))

const browser = await launch()
let failed = false
try {
  // ------------------------------------------------------------------ part 1
  console.log('\nRuntime, from source (dev server)\n')
  doing = 'starting the dev server'
  const dev = await createServer({ mode: 'stack', logLevel: 'error', server: { port: await freePort(), host: '127.0.0.1', strictPort: true } })
  await dev.listen()
  const devUrl = dev.resolvedUrls.local[0].replace(/\/$/, '')
  const page = await browser.page()
  const run = async (body, timeoutMs = 120_000) => {
    await page.goto(`${devUrl}/tools/probe.html`)
    return page.eval(`(async () => { const stack = await import('/src/stack/index.js'); ${body} })()`, { timeoutMs })
  }

  await attempt('ord: block height, hash, time, inscription, children', () =>
    run(`
      const { ord } = stack
      const height = await ord.blockheight()
      const hash = await ord.blockhash(${BITMAP})
      const time = await ord.blocktime()
      if (!(height > ${BITMAP}) || !/^[0-9a-f]{64}$/.test(hash) || !(time > 1.7e9)) throw new Error('bad chain data')
      return { height, hash: hash.slice(0, 12) + '…' }`),
  )

  await attempt('rng: the same seed gives the same world', () =>
    run(`
      const a = stack.rng('seed'), b = stack.rng('seed'), c = stack.rng('other')
      const xs = [a(), a(), a()], ys = [b(), b(), b()], zs = [c(), c(), c()]
      if (xs.join() !== ys.join() || xs.join() === zs.join()) throw new Error('not deterministic')
      return 'deterministic'`),
  )

  let owner = null
  await attempt(`bitmap: ${BITMAP}.bitmap is claimed, with an owner`, async () => {
    const info = await run(`return stack.bitmapInfo(${BITMAP})`)
    if (!info.valid || !info.owner || !/^[0-9a-f]{64}i\d+$/.test(info.inscriptionId)) throw new Error(JSON.stringify(info))
    owner = info.owner
    // the SDK's answer must match ord's own record of who holds that inscription
    const direct = await ordJson(`/r/inscription/${info.inscriptionId}`)
    if (direct.address !== info.owner) throw new Error(`owner ${info.owner} but ord says ${direct.address}`)
    return { inscription: info.inscriptionId.slice(0, 12) + '…', owner: owner.slice(0, 10) + '…' }
  })

  await attempt(`bitmap: district layout of ${BITMAP} comes from chain`, async () => {
    const d = await run(`
      const layout = await stack.loadDistrict(${BITMAP}, { fallback: false })
      const tiles = layout.slots.reduce((n, s) => n + s.size * s.size, 0)
      return { parcels: layout.slots.length, width: layout.width, height: layout.height, standIn: layout.standIn, tiles, first: layout.slots[0] }`)
    const txs = (await ordJson(`/r/blockinfo/${BITMAP}`)).transaction_count
    if (d.standIn) throw new Error('stand-in layout')
    if (d.parcels !== txs) throw new Error(`${d.parcels} parcels but block ${BITMAP} has ${txs} transactions`)
    return { parcels: d.parcels, size: `${d.width}x${d.height}` }
  })

  await attempt('bitmap: an unreadable district throws instead of inventing one', () =>
    run(`
      try { await stack.loadDistrict(999999999, { fallback: false }) } catch (err) { return 'threw: ' + err.message.slice(0, 60) }
      throw new Error('returned a layout for a block that does not exist')`),
  )

  await attempt('bitmap: parcel 0 and ownership checks', () =>
    run(`
      const p = await stack.parcelInfo(0, ${BITMAP})
      if (!p.exists || p.name !== '0.${BITMAP}.bitmap') throw new Error(JSON.stringify(p))
      const mine = await stack.ownsBitmap(${JSON.stringify('x')}, ${BITMAP})
      if (mine) throw new Error('a made-up address owns the bitmap')
      return { parcel0: p.claimed ? 'claimed' : 'unclaimed' }`),
  )

  await attempt('district: mesh, heightAt, slotAt on the plain three.js', () =>
    run(`
      const THREE = await import('three')
      const d = stack.buildDistrict(stack.standInDistrict(1))
      if (!(d.mesh instanceof THREE.InstancedMesh)) throw new Error('not an InstancedMesh')
      const i = d.slotAt(0.5, 0.5)
      const top = d.slotTop(i)
      if (i < 0 || Math.abs(d.heightAt(top.x, top.z) - top.y) > 1e-6) throw new Error('heightAt disagrees with slotTop')
      d.paint(i, 0xff0000)
      return { instances: d.mesh.count, three: THREE.REVISION }`),
  )

  await attempt('physics: Rapier loads from its ten on-chain parts and simulates', () =>
    run(`
      const t = performance.now()
      const RAPIER = await stack.loadRapier()
      const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
      world.createCollider(RAPIER.ColliderDesc.cuboid(10, 0.1, 10))
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 3, 0))
      world.createCollider(RAPIER.ColliderDesc.ball(0.5), body)
      for (let i = 0; i < 240; i++) world.step()
      const y = body.translation().y
      if (!(y > 0.5 && y < 0.7)) throw new Error('ball rests at y=' + y + ', expected about 0.6')
      return { version: RAPIER.version(), restsAt: +y.toFixed(3), loadMs: Math.round(performance.now() - t) }`, 180_000),
  )

  // Few browsers can unpack brotli themselves, so comparing the on-chain decoder with
  // "the browser's" often compares it with itself. Node's brotli is the reference instead.
  await attempt('physics: the on-chain brotli decoder unpacks Rapier to the same bytes as Node does', async () => {
    const out = await run(
      `
      const { joinParts, brotliDecode } = await import('/src/stack/physics.js')
      const packed = await joinParts(${JSON.stringify(COMPAT_JS_PARTS)})
      let browserCan = true
      try { new DecompressionStream('br') } catch { browserCan = false }
      const Native = globalThis.DecompressionStream
      globalThis.DecompressionStream = undefined // a browser without brotli streams
      let unpacked
      try {
        unpacked = await brotliDecode(packed)
      } finally {
        globalThis.DecompressionStream = Native
      }
      if (typeof globalThis.BrotliDecode !== 'function') throw new Error('the on-chain decoder was not used')
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', unpacked))
      let binary = ''
      for (let i = 0; i < packed.length; i += 0x8000) binary += String.fromCharCode(...packed.subarray(i, i + 0x8000))
      return { browserCan, packed: btoa(binary), unpacked: unpacked.length, sha256: [...digest].map((b) => b.toString(16).padStart(2, '0')).join('') }`,
      180_000,
    )
    const packed = Buffer.from(out.packed, 'base64')
    const reference = zlib.brotliDecompressSync(packed)
    if (crypto.createHash('sha256').update(reference).digest('hex') !== out.sha256) throw new Error(`the on-chain decoder gave ${out.unpacked} bytes that differ from Node's ${reference.length}`)
    return { packed: packed.length, unpacked: out.unpacked, browserHasItsOwnDecoder: out.browserCan }
  })

  await attempt('assets: glTF loader from chain parses a model', () =>
    run(`
      const gltf = ${JSON.stringify(triangleGltf())}
      const url = URL.createObjectURL(new Blob([gltf], { type: 'model/gltf+json' }))
      const model = await stack.loadGLTF(url)
      let count = 0
      model.scene.traverse((o) => { if (o.isMesh) count += o.geometry.attributes.position.count })
      if (count !== 3) throw new Error('expected a 3-vertex mesh, got ' + count)
      return 'triangle parsed'`),
  )

  await attempt('libs: classic scripts resolve by registry name', () =>
    run(`
      const Matter = await stack.libs.matter()
      const signer = await stack.libs.btcSigner()
      const engine = Matter.Engine.create()
      Matter.Engine.update(engine, 16)
      if (typeof signer.Transaction !== 'function') throw new Error('no Transaction in scure-btc-signer')
      return { matter: Matter.version, signer: Object.keys(signer).length + ' exports' }`),
  )

  await attempt('wallet: none installed is a clear error', () =>
    run(`
      const list = await stack.detectWallets()
      try { await stack.connectWallet() } catch (err) { if (err.code === 'NO_WALLET') return { detected: list.length }; throw err }
      throw new Error('connected without a wallet')`),
  )

  if (owner) {
    const walletPage = await browser.page()
    await walletPage.init(fakeWallet(owner))
    await attempt('wallet: connect, account, ownership of the Bitmap, sign', async () => {
      await walletPage.goto(`${devUrl}/tools/probe.html`)
      const out = await walletPage.eval(
        `(async () => {
          const stack = await import('/src/stack/index.js')
          const seen = []
          const stop = await stack.onAccount((a) => seen.push(a ? a.address : null))
          const found = await stack.detectWallets()
          const account = await stack.connectWallet()
          const owns = await stack.ownsBitmap(account.address, ${BITMAP})
          const signed = await stack.signMessage('hello')
          await stack.disconnectWallet()
          stop()
          return { found: found.map((w) => w.name), account, owns, signed, seen, after: await stack.currentAccount() }
        })()`,
        { timeoutMs: 120_000 },
      )
      if (!out.found.includes('UniSat')) throw new Error('UniSat not detected: ' + out.found)
      if (out.account.address !== owner || out.account.wallet !== 'UniSat') throw new Error(JSON.stringify(out.account))
      if (!out.owns) throw new Error('owner address not recognised as the owner')
      if (out.signed.signature !== 'signed:hello' || out.signed.address !== owner) throw new Error(JSON.stringify(out.signed))
      if (out.after !== null || out.seen[0] !== null || !out.seen.includes(owner) || out.seen.at(-1) !== null)
        throw new Error('onAccount sequence wrong: ' + JSON.stringify(out.seen))
      return { wallet: out.account.wallet, balance: out.account.balance, owns: out.owns }
    })
    await walletPage.close()
  }

  await attempt(
    'market: Nexus loader starts and reports fee rates',
    async () => {
      const rates = await run(`return stack.market.feeRates()`, 120_000)
      if (!(rates.medium > 0)) throw new Error(JSON.stringify(rates))
      return rates
    },
    { net: true },
  )

  await attempt('libs: the newer on-chain libraries load by registry name', () =>
    run(`
      const THREE = await import('three')
      const { OrbitControls } = await stack.libs.orbitControls()
      const camera = new THREE.PerspectiveCamera()
      camera.position.set(0, 2, 5)
      new OrbitControls(camera, document.createElement('div')).update()
      const CANNON = await stack.libs.cannon()
      const world = new CANNON.World()
      world.gravity.set(0, -9.82, 0)
      const body = new CANNON.Body({ mass: 1, shape: new CANNON.Sphere(0.5) })
      body.position.set(0, 5, 0)
      world.addBody(body)
      for (let i = 0; i < 60; i++) world.step(1 / 60)
      if (!(body.position.y < 5)) throw new Error('cannon body did not fall')
      const { GUI } = await stack.libs.lilGui()
      const Exporter = await stack.libs.gltfExporter()
      const gltf = await new Promise((resolve) => new Exporter().parse(new THREE.Mesh(new THREE.BoxGeometry()), resolve, {}))
      if (gltf.meshes?.length !== 1) throw new Error('GLTFExporter did not export the mesh')
      const seedrandom = await stack.libs.seedrandom()
      if (new seedrandom('a')() !== new seedrandom('a')()) throw new Error('seedrandom is not deterministic')
      return { orbit: 'ok', cannon: CANNON.version, gui: typeof GUI, exported: gltf.meshes.length + ' mesh' }`),
  )

  await attempt('engine: createEngine drives the WebGPU renderer, on the same three.js as the district', async () => {
    const out = await run(`
      const THREE = await import('three')
      const { WebGPURenderer } = await import('three/webgpu')
      const host = document.getElementById('app')
      host.style.cssText = 'width:320px;height:240px'
      const renderer = new WebGPURenderer({ antialias: false })
      const game = stack.createEngine({ parent: host, renderer })
      if (game.renderer !== renderer) throw new Error('the engine made its own renderer')
      const d = stack.buildDistrict(stack.standInDistrict(1))
      if (!(d.mesh instanceof THREE.InstancedMesh)) throw new Error('the district is on another three.js')
      game.scene.add(d.mesh, new THREE.AmbientLight(0xffffff, 2))
      game.camera.position.set(0, 30, 30)
      game.camera.lookAt(0, 0, 0)
      let frames = 0
      game.add({ frame() { frames++ } })
      game.start()
      const t0 = performance.now()
      while (frames < 5) {
        if (performance.now() - t0 > 30000) throw new Error('no frames in 30 s')
        await new Promise((r) => setTimeout(r, 50))
      }
      game.stop()
      return { three: 'r' + THREE.REVISION, backend: renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2', frames }`)
    if (realErrors(page).length) throw new Error(realErrors(page)[0].slice(0, 200))
    return out
  })

  await attempt('components: <bitmap-search> looks names up on chain and hands over the pick', () =>
    run(
      `
      const { bitmapSearch } = await import('/src/stack/components.js')
      let picked = null
      const el = bitmapSearch({ onSelect: (r) => (picked = r) })
      const found = await el.search('840000')
      if (!found?.claimed || !/^bc1/.test(found.owner)) throw new Error('840000: ' + JSON.stringify(found))
      el.shadowRoot.querySelector('.result').click()
      if (picked?.name !== '840000.bitmap') throw new Error('onSelect did not get the pick')
      const parcel = await el.search('0.840000.bitmap')
      if (parcel?.parcelNumber !== 0) throw new Error('parcel: ' + JSON.stringify(parcel))
      let error = null
      el.addEventListener('bitmap-error', (e) => (error = e.detail.error.message))
      if ((await el.search('999999999')) !== null || !/does not exist yet/.test(error)) throw new Error('future block: ' + error)
      await el.search('<img src=x>')
      if (el.shadowRoot.querySelector('img')) throw new Error('typed text was parsed as HTML')
      return { district: found.name, parcel: parcel.name }`,
      150_000,
    ),
  )

  await attempt('components: keys typed in a search box do not move the player', () =>
    run(`
      const { bitmapSearch } = await import('/src/stack/components.js')
      const input = stack.createInput(document.getElementById('app'))
      const el = bitmapSearch()
      const field = el.shadowRoot.querySelector('input')
      const press = (target, type, code) => target.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, composed: true }))
      press(field, 'keydown', 'KeyW')
      press(field, 'keydown', 'Space')
      if (input.move.y !== 0 || input.action()) throw new Error('typing moved the player')
      press(document.body, 'keydown', 'KeyW')
      if (input.move.y !== 1) throw new Error('the game stopped hearing keys')
      press(field, 'keyup', 'KeyW')
      if (input.move.y !== 0) throw new Error('a key released in the box stayed down')
      return 'typing stays in the box'`),
  )

  await attempt(
    'components: the 0NS search box finds registered names',
    () =>
      run(
        `
        const { nameSearch } = await import('/src/stack/components.js')
        const el = await nameSearch({ limit: 5 })
        const matches = await el.search('a')
        if (!el.shadowRoot || !matches?.length) throw new Error('no names found')
        return { matches: matches.length, first: matches[0].name }`,
        150_000,
      ),
    { net: true },
  )

  // two players find each other through the real Lumamesh relay
  const other = await browser.page()
  await attempt(
    'multiplayer: two browsers find each other through Lumamesh',
    async () => {
      const room = 'nexus-stack-e2e-' + crypto.randomBytes(6).toString('hex') // nobody else is in it
      const join = async (p, nick) => {
        await p.goto(`${devUrl}/tools/probe.html`)
        await p.eval(
          `import('/src/stack/index.js').then(async (s) => { window.__room = await s.joinRoom('${room}', { nick: '${nick}' }) })`,
          { timeoutMs: 90_000 },
        )
      }
      await join(page, 'alice')
      await join(other, 'bob')
      for (const p of [page, other]) await p.waitFor('window.__room.peers.size === 1', { timeoutMs: 90_000 })
      await page.eval('window.__room.leave()')
      await other.eval('window.__room.leave()')
      return 'two players met'
    },
    { net: true },
  )
  await other.close()

  doing = 'closing the dev server'
  await page.close()
  await dev.close()

  // React Three Fiber from chain, with the stack's hooks
  doing = 'starting the r3f dev server'
  const react = await createServer({ mode: 'r3f', logLevel: 'error', server: { port: await freePort(), host: '127.0.0.1', strictPort: true } })
  await react.listen()
  const reactPage = await browser.page()
  await attempt('react: the r3f profile renders a district with the stack\'s hooks', async () => {
    await reactPage.goto(`${react.resolvedUrls.local[0].replace(/\/$/, '')}/tools/probe.html`)
    const out = await reactPage.eval(
      `(async () => {
        const THREE = await import('three')
        const { createElement: h, useEffect } = await import('react')
        const { createRoot } = await import('react-dom/client')
        const { Canvas } = await import('@react-three/fiber')
        const { useDistrict } = await import('/src/stack/react.js')
        const host = document.getElementById('app')
        host.style.cssText = 'width:320px;height:240px'
        const parcels = await new Promise((resolve, reject) => {
          const District = () => {
            const district = useDistrict(${BITMAP}, { fallback: false })
            useEffect(() => { if (district) resolve(district.layout.slots.length) }, [district])
            return district ? h('primitive', { object: district.mesh }) : null
          }
          createRoot(host).render(h(Canvas, { onError: reject }, h(District)))
          setTimeout(() => reject(new Error('the district never arrived')), 90000)
        })
        return { three: 'r' + THREE.REVISION, parcels }
      })()`,
      { timeoutMs: 150_000 },
    )
    if (out.three !== 'r163') throw new Error(`three is ${out.three}`)
    if (realErrors(reactPage).length) throw new Error(realErrors(reactPage)[0].slice(0, 200))
    return out
  })
  doing = 'closing the r3f dev server'
  await reactPage.close()
  await react.close()

  // ------------------------------------------------------------------ part 2
  console.log('\nBuilt files (vite preview)\n')
  doing = 'building your game and the runtime module'
  for (const mode of ['production', 'module']) await build({ mode, logLevel: 'error' })
  const served = await preview({ logLevel: 'error', preview: { port: await freePort(), host: '127.0.0.1', strictPort: true } })
  const base = served.resolvedUrls.local[0].replace(/\/$/, '')

  await attempt("your game: the built page loads under ord's security policy without errors", async () => {
    const p = await browser.page()
    await p.goto(`${base}/index.html`)
    await new Promise((r) => setTimeout(r, 20_000)) // long enough to read a district from chain and draw it
    if (shots) {
      fs.mkdirSync('dist/e2e', { recursive: true })
      await p.screenshot(path.resolve('dist/e2e/game.png'))
    }
    if (realErrors(p).length) throw new Error(realErrors(p)[0].slice(0, 200))
    await p.close()
    return 'no errors'
  })

  await attempt('module build: imports as one module with the whole runtime', async () => {
    const p = await browser.page()
    await p.goto(`${base}/module.manifest.json`) // any page on this origin that is not the game
    const keys = await p.eval(
      `(async () => {
        const map = document.createElement('script'); map.type = 'importmap'
        map.textContent = ${JSON.stringify(JSON.stringify({ imports: moduleImportMap() }))}
        document.head.appendChild(map)
        return Object.keys(await import('/module.js')).sort()
      })()`,
    )
    await p.close()
    for (const name of ['ord', 'joinRoom', 'loadDistrict', 'buildDistrict', 'connectWallet', 'loadRapier', 'libs', 'sdk', 'market'])
      if (!keys.includes(name)) throw new Error(`module.js does not export ${name}`)
    return `${keys.length} exports`
  })

  // Not awaited: close() waits for every open connection to finish. A finished CI run hung
  // here until the watchdog failed it. The process exits below.
  doing = 'closing the preview server'
  served.httpServer.closeAllConnections?.()
  served.httpServer.close()
} catch (err) {
  failed = true
  annotate(`${doing}: ${err.message}`)
  console.error(err)
} finally {
  await browser.close()
}

const bad = results.filter((r) => !r.ok).length
const summary = `${bad || failed ? `${bad} check(s) failed` : 'all passed'} (${results.length} checks)`
console.log(`\n${summary}`)
// on GitHub, readable without opening the log: the result, and what was skipped
if (process.env.GITHUB_ACTIONS) console.log(`::notice title=e2e::${summary}${skipped.length ? `; skipped: ${skipped.join(' | ')}` : ''}`)
process.exit(bad || failed ? 1 : 0)

// what the module build's manifest says its page must map: registry name -> chain path
function moduleImportMap() {
  const reg = JSON.parse(fs.readFileSync('inscriptions.json', 'utf8')).modules
  const names = JSON.parse(fs.readFileSync('dist/module.manifest.json', 'utf8')).importMap
  return Object.fromEntries(names.map((name) => [name, refToPath(reg[name].ref)]))
}

function triangleGltf() {
  return JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ uri: 'data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAA', byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', max: [1, 1, 0], min: [0, 0, 0] }],
  })
}
