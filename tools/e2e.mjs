// End-to-end test: the stack and the built examples, in a real browser,
// against live chain data from your ord server.
//
//   npm run test:e2e              everything
//   npm run test:e2e -- --shots   also save screenshots to dist/e2e/
//
// Part 1 serves the source through the dev server and calls the runtime
// directly (chain reads, Bitmap data, Rapier, glTF, the wallet layer).
// Part 2 builds every profile, serves the exact files you would inscribe
// with `vite preview`, and plays them: the district must come from chain,
// two browsers must see each other, a wallet must connect.
//
// Checks marked (net) need services outside ord: the Lumamesh relay and
// WebRTC. They are reported but do not fail the run unless --strict is given,
// because a sandboxed CI runner often has no UDP.

import fs from 'node:fs'
import path from 'node:path'
import { build, createServer, preview } from 'vite'
import { launch, freePort } from './browser.mjs'
import { ordJson } from './ord-client.js'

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
// on GitHub a failure is also an annotation, so it can be read without opening the log
const annotate = (text) => process.env.GITHUB_ACTIONS && console.log(`::error title=e2e::${String(text).replace(/s+/g, ' ').slice(0, 400)}`)
let doing = 'starting the browser'
const check = (name, ok, detail = '', { net = false } = {}) => {
  const soft = net && !strict
  results.push({ ok: ok || soft })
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

const browser = await launch()
let failed = false
try {
  // ------------------------------------------------------------------ part 1
  console.log('\nRuntime, from source (dev server)\n')
  doing = 'starting the dev server'
  const dev = await createServer({ logLevel: 'error', server: { port: await freePort(), host: '127.0.0.1', strictPort: true } })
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

  await attempt('district: mesh, heightAt, slotAt on three r178', () =>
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

  await attempt('physics: the on-chain brotli decoder gives the same bytes as the browser', () =>
    run(
      `
      const { joinParts, brotliDecode } = await import('/src/stack/physics.js')
      const packed = await joinParts(${JSON.stringify(COMPAT_JS_PARTS)})
      const native = await brotliDecode(packed)
      const Native = globalThis.DecompressionStream
      globalThis.DecompressionStream = undefined // a browser without brotli streams
      let fallback
      try {
        fallback = await brotliDecode(packed)
      } finally {
        globalThis.DecompressionStream = Native
      }
      if (typeof globalThis.BrotliDecode !== 'function') throw new Error('the on-chain decoder was not used')
      if (native.length !== fallback.length || native.some((b, i) => b !== fallback[i])) throw new Error('the decoders disagree')
      return { packed: packed.length, unpacked: native.length }`,
      180_000,
    ),
  )

  await attempt('assets: glTF loader from chain parses a model on r178', () =>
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

  doing = 'closing the dev server'
  await page.close()
  await dev.close()

  // ------------------------------------------------------------------ part 2
  console.log('\nBuilt files (vite preview)\n')
  doing = 'building the examples'
  for (const mode of ['production', 'r3f', '2d', 'module']) await build({ mode, logLevel: 'error' })
  const served = await preview({ logLevel: 'error', preview: { port: await freePort(), host: '127.0.0.1', strictPort: true } })
  const base = served.resolvedUrls.local[0].replace(/\/$/, '')
  if (shots) fs.mkdirSync('dist/e2e', { recursive: true })
  const realErrors = (p) => p.errors.filter((e) => !/favicon/.test(e))

  for (const [file, label, wants] of [
    ['index.html', 'three.js build', /parcels on chain/],
    ['r3f.html', 'R3F build', /bitmap/],
    ['2d.html', '2D (Phaser) build', /parcels on chain/],
  ]) {
    const p = await browser.page()
    if (owner) await p.init(fakeWallet(owner))
    await attempt(`${label}: loads from chain and renders`, async () => {
      await p.goto(`${base}/${file}?bitmap=${BITMAP}&nick=e2e`)
      await p.waitFor(`${wants}.test(document.getElementById('hud')?.textContent || '') && !!document.querySelector('canvas')`, { timeoutMs: 90_000 })
      await new Promise((r) => setTimeout(r, 2500)) // a few frames, and time for late errors
      const hud = await p.eval(`document.getElementById('hud').textContent`)
      if (/STAND-IN/.test(hud)) throw new Error('rendered a stand-in district')
      if (realErrors(p).length) throw new Error(realErrors(p)[0].slice(0, 200))
      const shot = path.resolve('dist', shots ? 'e2e' : '.', `${file.replace('.html', '')}.e2e.png`)
      await p.screenshot(shot)
      const bytes = fs.statSync(shot).size
      if (!shots) fs.rmSync(shot)
      // a blank or single-colour canvas compresses to a few KB
      if (bytes < 12_000) throw new Error(`screenshot is only ${bytes} bytes: nothing drawn?`)
      return hud.replace(/\s+/g, ' ').slice(0, 90)
    })
    if (owner && file !== '2d.html')
      await attempt(`${label}: wallet button connects and the district shows as yours`, async () => {
        await p.eval(`document.getElementById('wallet').click()`)
        await p.waitFor(`/yours/.test(document.getElementById('hud').textContent)`, { timeoutMs: 60_000 })
        return p.eval(`document.getElementById('wallet').textContent`)
      })
    await p.close()
  }

  // two players in the same district see each other through the real Lumamesh relay
  const a = await browser.page()
  const b = await browser.page()
  await attempt(
    'multiplayer: two browsers in one district find each other through Lumamesh',
    async () => {
      const room = Math.floor(Math.random() * 800000) // a quiet district, so the only peer is ours
      await a.goto(`${base}/index.html?bitmap=${room}&nick=alice`)
      await b.goto(`${base}/2d.html?bitmap=${room}&nick=bob`)
      const peers = (p) => p.waitFor(`/peers 1/.test(document.getElementById('hud').textContent)`, { timeoutMs: 90_000 })
      await Promise.all([peers(a), peers(b)])
      return `3D and 2D builds joined district ${room}`
    },
    { net: true },
  )
  await a.close()
  await b.close()

  await attempt('module build: imports as one module with the whole runtime', async () => {
    const p = await browser.page()
    await p.goto(`${devUrlFor(base)}`)
    const keys = await p.eval(
      `(async () => {
        const map = document.createElement('script'); map.type = 'importmap'
        map.textContent = JSON.stringify({ imports: { three: ${JSON.stringify(threePath())} } })
        document.head.appendChild(map)
        return Object.keys(await import('/module.js')).sort()
      })()`,
    )
    await p.close()
    for (const name of ['ord', 'joinRoom', 'loadDistrict', 'buildDistrict', 'connectWallet', 'loadRapier', 'libs', 'sdk', 'market'])
      if (!keys.includes(name)) throw new Error(`module.js does not export ${name}`)
    return `${keys.length} exports`
  })

  doing = 'closing the preview server'
  await new Promise((resolve) => served.httpServer.close(resolve))
} catch (err) {
  failed = true
  annotate(`${doing}: ${err.message}`)
  console.error(err)
} finally {
  await browser.close()
}

const bad = results.filter((r) => !r.ok).length
console.log(`\n${bad || failed ? `${bad} check(s) failed` : 'all passed'} (${results.length} checks)`)
process.exit(bad || failed ? 1 : 0)

// a page on the preview origin that is not one of the games: the 404 page still has the origin
function devUrlFor(base) {
  return `${base}/index.manifest.json`
}

function threePath() {
  const reg = JSON.parse(fs.readFileSync('inscriptions.json', 'utf8'))
  return `/content/${reg.modules.three.ref}`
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
