# Nexus Stack

A starter for games and apps that live on Bitcoin as inscriptions, and in Bitmap.

three.js, React Three Fiber, Rapier, Phaser, wallets, a multiplayer mesh and the Bitmap SDK are already inscribed. Nexus Stack puts them behind one registry and gives you:

- a **dev server** that answers `/content` and `/r/*` as an ord server does, so what runs on your machine is what runs on chain;
- a **build** that produces one HTML file, importing its libraries from chain, with a size and fee report;
- a **runtime** for what every Bitmap game needs: districts and parcels, ownership, wallets, names, multiplayer, physics, input.

## Start your own game

1. Get your own copy. On GitHub use **Use this template** (a clean history) or **Fork** (to send changes back). Then clone your copy.
2. Install and run it:

   ```
   npm install
   npm run dev            # http://localhost:4000  (?bitmap=840000&nick=alice)
   ```

3. **Name your game in `src/config.js`.** The name is also the multiplayer room name: two games with the same name put their players in the same room. The build warns until you change it.
4. Write your game in `src/main.js`. The starter walks a Bitmap district with whoever else is in it (6 KB built). Set your page's title and layout in `index.html`.
5. `npm run preflight`, then follow [Inscribing](#inscribing).

Needs Node 22 or later. The only native dependency is esbuild.

### What is yours, and what is the stack

| Yours | The stack: leave as is to take updates easily |
|---|---|
| `src/config.js`, `src/main.js`, `index.html`, anything else you add under `src/` | `src/stack/`, `src/module.js`, `tools/`, `test/`, `docs/` |

`inscriptions.json`, `vite.config.js` and `package.json` are shared: you will edit them, and so does the stack.

To take stack updates, add this repository as a second remote and bring over the stack's own folders:

```
git remote add stack https://github.com/switch-900/nexus-stack
git fetch stack
git checkout stack/main -- src/stack src/module.js tools test docs
```

This replaces those folders with the stack's versions, so commit first and read the diff. The updated tools and tests may expect newer entries in `inscriptions.json`: compare it with `git diff stack/main -- inscriptions.json` and merge by hand if you added your own.

### React Three Fiber

In `vite.config.js` set `profile: 'r3f'`. Rename `src/main.js` to `src/main.jsx`, point the script tag in `index.html` at it, and write React:

```jsx
import { createRoot } from 'react-dom/client'
import { Canvas } from '@react-three/fiber'
import { useDistrict } from './stack/react.js'
import { GAME } from './config.js'

function District() {
  const district = useDistrict(GAME.bitmap)
  return district && <primitive object={district.mesh} />
}

createRoot(document.getElementById('app')).render(
  <Canvas camera={{ position: [0, 60, 90] }}>
    <hemisphereLight intensity={1.5} />
    <District />
  </Canvas>,
)
```

`src/stack/react.js` also has `useRoom`, `useWallet`, `useBitmapInfo`, `useInput` and `useBlockHeight`. In this profile `three` is r163, the version the inscribed R3F modules were built against, and drei, postprocessing, `rapier`, cannon, leva and the composer suite import by name. The WebGPU modules belong to r185 and must not be used here.

### 2D with Phaser

Use `await libs.phaser()`. Import what you need from the stack's own files (`./stack/bitmap.js`, `./stack/net.js`, `./stack/libs.js`) instead of `./stack/index.js`, so three.js stays out of the page.

## Commands

| | |
|---|---|
| `npm run dev` | Dev server for your game. |
| `npm run build` | `dist/index.html`, its `.br`, and a manifest. Prints size, fee and anything unsafe on chain. |
| `npm run build:module` | `dist/module.js`: the runtime as one importable inscription. |
| `npm run preview` | Serves the built files behind the same ord endpoints, under the security policy ord sends with every inscription. |
| `npm test` | Unit tests for the stack, and a check that everything `src/` imports is in the registry. No network. |
| `npm run test:e2e` | The stack against live chain data in headless Chrome, then your built game: it must load without errors. `-- --shots` saves a screenshot. |
| `npm run preflight` | `test`, `verify` and `test:e2e`: run it before you inscribe. |
| `npm run verify` | Resolves every module in `inscriptions.json` on your ord server. |
| `npm run pin` | Writes `inscriptions.lock.json`: the inscription each `sat:` module points at today. |
| `npm run probe` | Loads every module from chain in headless Chrome and records its exports. |
| `npm run docs` | Regenerates `docs/INSCRIPTIONS.md` and `docs/EXPORTS.md`. |

`ORD_HOST=https://my-node:8080` points every tool at your own ord server (it needs `--index-sats`). Without it they try api.0rdinals.com, then ordinals.com. Public servers limit request rates, so your own is faster and steadier. `probe` and `test:e2e` need Chrome, Edge or Chromium; `CHROME_PATH` names the binary if it is not found.

The CI workflow runs `npm test`, `verify`, `pin -- --check` and `test:e2e`. The pin check fails when a `sat:` module has been reinscribed since your lock file was written: look at the new inscription, then run `npm run pin`.

## Writing a game

```js
import * as THREE from 'three'
import { createEngine, createInput, ord, rng, loadDistrict, buildDistrict, joinRoom } from './stack/index.js'
import { GAME } from './config.js'

const game = createEngine({ parent: document.getElementById('app') })
const input = createInput(game.renderer.domElement)

const district = buildDistrict(await loadDistrict(GAME.bitmap))   // one instanced mesh, one draw call
game.scene.add(district.mesh)

const rand = rng(await ord.blockhash(GAME.bitmap))                // same world for every player
const room = await joinRoom(`${GAME.name}-${GAME.bitmap}`, { nick: 'alice' })

game.add({
  update(dt) { /* fixed 60 Hz: movement, rules */ room.setState({ x, y, z }) },
  frame(alpha) { for (const p of room.peers.values()) { const s = p.sample() /* draw */ } },
})
game.start()
```

Import what you use from `./stack/index.js`; the rest is left out of the build.

### Bitmap

```js
const layout = await loadDistrict(840000)            // { width, height, slots: [{ x, y, size, parcelNumber, name }] }
const withClaims = await loadDistrict(840000, { claims: true })   // slots also carry { claimed, inscriptionId }

await bitmapInfo(840000)        // { valid, inscriptionId, owner }: is it claimed, who holds it now
await parcelInfo(12, 840000)    // { name: '12.840000.bitmap', exists, claimed, inscriptionId, owner }
await ownsBitmap(address, 840000)
await ownsParcel(address, 12, 840000)

const d = buildDistrict(layout)
d.heightAt(x, z)   d.slotAt(x, z)   d.slotTop(i)   d.paint(i, 0xf7931a)
```

One slot per transaction in the block, laid out by the on-chain Mondrian module. Owners are read fresh from ord, so they are right after a sale. If the chain cannot be read, `loadDistrict` returns a made-up layout in development (`layout.standIn === true`, and the starter says so on screen) and **throws inside an inscription**: a game must never present an invented district as the real one.

### Wallets and ownership

```js
button.onclick = async () => {
  const account = await connectWallet()              // or connectWallet('Xverse')
  account.address          // where their inscriptions live
  account.paymentAddress   // where their sats live
  if (await ownsBitmap(account.address, 840000)) unlockTheOwnersRoom()
}
await detectWallets()   await onAccount(fn)   await signMessage(text)   await walletInscriptions()
```

UniSat, Xverse, OKX, Leather, Phantom, Wizz, Oyl and BitmapWallet, through Nexus OnchainWalletConnect. Call `connectWallet()` from a click. An address another player sends over the network is only a claim; `ord.owns(address, inscriptionId)` and the `owns*` helpers check a claim against the chain, and `signMessage` gives you a signature to verify where you trust the code.

### Names, buying, inscribing

```js
const record = await resolveName('alice')             // 0NS: { ownerAddress, targetId, contentUrl } or null
await nameBelongsTo('alice', account.address)

await market.feeRates()                               // { fast, medium, slow }
await market.estimateBuy(listingId)
await market.buy(listingId, { feeRate: 4 })           // an OODL listing; opens the wallet
await market.inscribe({ items: [{ content: 'gg', contentType: 'text/plain' }], feeRate: 4 })
```

These load the Oodinals Nexus Loader on first use (about 1.2 MB of script), so call them when the player opens a shop, not at startup.

### Multiplayer

```js
const room = await joinRoom('my-game-840000', { nick })
room.setState({ x, y, z })                // every tick; sent only when it changes, unreliable
room.emit('coin', { n: 3 })               // rare events; reliable
room.on('coin', (data, peerId) => {})     // also 'join', 'leave', 'track'
for (const p of room.peers.values()) p.sample()   // interpolated remote state
await room.voice.start()                  // microphone; playRemoteAudio(room) plays the others
```

Lumamesh over WebRTC, the only networking an inscription is allowed. `room.raw` is the Lumamesh room for anything not wrapped.

### Physics, models, everything else

```js
const RAPIER = await loadRapier()                    // Rapier 0.14 from chain, for plain three.js
const gltf = await loadGLTF('/content/<id>')         // Draco and Meshopt work

const { MeshBVH } = await libs.meshBvh()
const { OrbitControls } = await libs.orbitControls() // also transformControls, cameraControls
const CANNON = await libs.cannon()                   // 3D physics in plain JavaScript, no wasm
const Tone = await libs.tone()                       // also phaser, p5, matter, gsap, anime, btcSigner, tinySynth
const { GUI } = await libs.lilGui()                  // also nipple, voronoi, glMatrix, jszip, pako, htm, tf, gltfExporter
const { VRMLoaderPlugin } = await libs.vrm()

import fontUrl from 'ord-url:font-press-start-2p'    // any registry entry's chain URL as a string
```

[docs/EXPORTS.md](docs/EXPORTS.md) lists what every on-chain module exports, read from the live modules. [docs/INSCRIPTIONS.md](docs/INSCRIPTIONS.md) is the catalogue: which library for which job, every id, and what is still missing on chain.

## Libraries and three.js versions

[docs/INSCRIPTIONS.md](docs/INSCRIPTIONS.md) is the catalogue: which library for which job, every id, and what is still missing on chain. [docs/EXPORTS.md](docs/EXPORTS.md) lists what every on-chain module exports, read from the live modules.

A page can hold one three.js, so the profile decides what the name `three` means for your code and every module it loads. The default is r185: its WebGL build, its WebGPU build and TSL share one core, and the four inscriptions are byte for byte the files of `three@0.185.0` on npm.

```js
import { WebGPURenderer, MeshStandardNodeMaterial } from 'three/webgpu'
import { marble } from 'tsl-textures'

const game = createEngine({ parent, renderer: new WebGPURenderer({ antialias: true }) })
const material = new MeshStandardNodeMaterial()
material.colorNode = marble({ scale: 2 })
```

`WebGPURenderer` uses WebGL 2 where the browser has no WebGPU. r185 reaches its core through the import map the build writes, so a game needs a browser that has import maps: Chrome 89, Firefox 108, Safari 16.4, or later.

Two limits worth knowing:

- **Workers:** import maps do not apply inside them, so `three` does not resolve there. The core inscription (`/content/three.core.min.js` in the registry) imports nothing, so a worker can load it by its inscription URL and get the maths and geometry classes.
- **Physics:** a Rapier step costs time for every collider, even when nothing moves. Make a large static world one triangle-mesh collider, not one box per object.

## The registry

`inscriptions.json` is the single list of on-chain modules. The import map, the build's externals and dev routing are all generated from it.

```json
"lumamesh":   { "ref": "sat:25483050765715", "kind": "esm" },
"three":      { "ref": "cc63a11c...41i0", "version": "r185", "npm": "three", "requiresAlso": ["/content/three.core.min.js"] },
"gltf-draco": { "ref": "d3d33684...ffi0", "requires": ["three"] },
"tone":       { "ref": "04813d77...62i0", "kind": "script" }
```

- `ref`: an inscription id (fixed forever), `sat:<n>` (newest inscription on that sat) or `sat:<n>@<index>`.
- `kind`: `esm` is imported by name (`import 'three'`); `script` is a classic script, loaded with `libs.script(url, 'Global')`; `data` is used by URL; `part` is one piece of a multi-part inscription.
- `requires`: bare names the module imports. A build keeps exactly these in its import map. `npm run probe -- --write` reads them from the modules themselves, so they cannot drift; `requiresAlso` holds the few a scan cannot see.
- `npm`: a stand-in served only when no ord server can be reached, so you can work offline. The dev log says so every time.
- `local`: a file served instead of the chain copy in dev and preview, to try an SDK build before inscribing it.

Add a module: add its entry, then `npm run verify && npm run probe -- --write && npm run docs`.

## Inscribing

1. `npm run preflight`. Fix anything the build report flags with `!` (absolute URLs, WebSocket and localStorage do not work on chain).
2. `npm run preview` and play the built file.
3. Decide about `sat:` modules. They keep a game repairable, and they also mean a reinscription changes it. For a build that can never change: `npm run pin`, then `ORD_PIN=1 npm run build` builds against the ids in `inscriptions.lock.json`. (Modules an SDK loads by sat internally still float.) `npm run pin -- --check` tells you when a sat has moved.
4. Inscribe `dist/index.html` as `text/html;charset=utf-8`, or `dist/index.html.br` with content-encoding `br`. Do not compress twice.
5. For a module (`dist/module.js`): content type `text/javascript`, then add its id or sat to `inscriptions.json`. A page that imports it must map the names listed under `importMap` in `dist/module.manifest.json`; with three.js r185 that always includes `/content/three.core.min.js`.

`dist/<name>.manifest.json` records the sha256 of what you built and the inscription every dependency resolved to at that moment. Fee figures in the report are estimates (content bytes / 4 + 150 vB) and exclude the commit transaction and postage.

## What is tested, and what is not

Tested in headless Chrome against api.0rdinals.com:

- **Every registry module** (120 entries) resolves, and loads from chain in a browser; 36 of them also pass a functional check (`npm run probe`).
- **`npm test`** (44 tests, no network): the ord client and CBOR decoder, chain-seeded random numbers, envelope parsing and part joining, district layout and mesh, the multiplayer wrapper against an in-memory mesh, registry, profile and lock handling.
- **`npm run test:e2e`** (20 checks): chain reads, Bitmap data and ownership, Rapier and the on-chain brotli decoder, glTF, the library loaders, the WebGPU renderer, a wallet test double, two players meeting through the real Lumamesh relay, a React Three Fiber district, your built game under ord's security policy, and the runtime module.

Not tested. Check these yourself before relying on them:

- **An actual inscription.** Built files were only served by `vite preview` behind the dev server's ord endpoints.
- **Real GPUs in the test suite.** It uses software WebGL, where `WebGPURenderer` runs on its WebGL 2 fallback.
- **Real wallet extensions.** The wallet path runs against a test double that injects what UniSat injects. No other wallet brand, no phone deep link.
- **Spending.** `market.buy`, `market.estimateBuy`, `market.inscribe` and 0NS registration need a funded wallet and were not run.
- **0NS lookups.** The relay the 0NS SDK reads through answered "rate limit exceeded" on every attempt, so no name was ever resolved.
- **Voice**, touch input on a real phone, large rooms, and any browser that is not Chromium.
- **The security policy on a live explorer.** Preview sends the policy as ord's source has it (`src/subcommand/server/r.rs`); explorers can send their own.
- **A pinned build running**: `ORD_PIN=1` builds, but the end-to-end test plays the unpinned build.

## Layout

| Path | What it is |
|---|---|
| `src/config.js`, `src/main.js`, `index.html` | Your game. |
| `src/stack/` | The runtime: `ord`, `bitmap`, `district`, `wallet`, `names`, `market`, `net`, `physics`, `engine`, `input`, `assets`, `sdk`, `libs`, and `react` hooks. |
| `src/module.js` | Entry for `build:module`. |
| `inscriptions.json`, `inscriptions.lock.json` | The registry, and the last pin. |
| `vite.config.js` | Ports, ord host, and the profile. |
| `tools/` | The build plugin and ord client, and the registry check, browser probe, doc generator and end-to-end test. |
| `test/` | Unit tests. |
| `docs/` | Generated catalogue and export lists. |

## Licence

MIT. The on-chain modules the registry points at belong to their authors and carry their own licences.
