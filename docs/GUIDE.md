# Guide

New here? Start with the [quick start](../README.md).

- [Writing a game](#writing-a-game)
- [Search boxes](#search-boxes)
- [React Three Fiber](#react-three-fiber)
- [2D with Phaser](#2d-with-phaser)
- [Libraries and three.js versions](#libraries-and-threejs-versions)
- [Commands](#commands)
- [Using your own ord server](#using-your-own-ord-server)
- [The test page](#the-test-page)
- [The inscribe button](#the-inscribe-button)
- [Inscribing in detail](#inscribing-in-detail)
- [Taking stack updates](#taking-stack-updates)
- [The registry](#the-registry)
- [What is tested, and what is not](#what-is-tested-and-what-is-not)
- [Layout](#layout)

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

[EXPORTS.md](EXPORTS.md) lists what every on-chain module exports, read from the live modules. [INSCRIPTIONS.md](INSCRIPTIONS.md) is the catalogue: which library for which job, every id, and what is still missing on chain.

## Search boxes

Two ready-made components, imported from their own file so a game that does not use them carries none of their code.

```js
import { bitmapSearch, nameSearch } from './stack/components.js'

bitmapSearch({
  parent: document.getElementById('search'),
  onSelect: ({ name, bitmapNumber, parcelNumber, claimed, owner, inscriptionId }) => { /* travel there */ },
})

button.onclick = () =>
  nameSearch({
    parent: document.getElementById('search'),
    limit: 6,
    onSelect: ({ name, url, record }) => { /* record.ownerAddress */ },
  })
```

| | `<bitmap-search>` | `<zero-ns-search>` (0NS names) |
|---|---|---|
| Finds | exactly what is typed: `840000` or `12.840000.bitmap`. There is no index to suggest names from. | registered names, suggested as you type |
| Comes from | this stack | the widget inscribed on sat 1198483337746674 |
| Events | `bitmap-results`, `bitmap-select` (cancelable), `bitmap-error` | `zero-ns-results`, `zero-ns-select` (cancelable), `zero-ns-error` |
| Methods | `search`, `resolve`, `focus` | `search`, `resolve`, `refresh`, `focus` |
| Style | `--bitmap-accent`, `-bg`, `-panel`, `-text`, `-muted`, `-line`; `theme: 'light'` | `--zero-ns-accent`, `-bg`, `-panel`, `-text`, `-muted`, `-line`; `theme: 'light'` |

`open` is `'none'` unless you set `'same'` or `'new'`; passing `onSelect` replaces the box's own action. Typing in either box does not move the player: `createInput` ignores keys typed into text fields.

**0NS notes.** `nameSearch` loads the Nexus loader first (about 1.2 MB of script) because the widget could not search without it when tested, although it loads on its own. The first search connects to the 0NS relay: it took 17 seconds in one test, and the relay can refuse when busy. Call it when the player opens the search, not at startup.

## React Three Fiber

1. In `vite.config.js`, change the line `// profile: 'r3f',` to `profile: 'r3f',`.
2. Rename `src/main.js` to `src/main.jsx`.
3. In `index.html`, change `/src/main.js` to `/src/main.jsx`. This example has no controls, so also delete the line that starts `<div id="hint">`.
4. Replace the contents of `src/main.jsx` with:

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

5. Restart `npm run dev`.

`src/stack/react.js` also has `useRoom`, `useWallet`, `useBitmapInfo`, `useInput` and `useBlockHeight`. In this profile `three` is r163, the version the inscribed R3F modules were built against, and drei, postprocessing, `rapier`, cannon, leva and the composer suite import by name. The WebGPU modules belong to r185 and must not be used here.

## 2D with Phaser

No settings to change. In `index.html`, delete the line that starts `<div id="hint">`, then replace the contents of `src/main.js` with this, which draws the district from above:

```js
// phaser
import * as libs from './stack/libs.js'
import { loadDistrict } from './stack/bitmap.js'
import { GAME } from './config.js'

document.title = GAME.title
const Phaser = await libs.phaser()
const layout = await loadDistrict(GAME.bitmap)
const CELL = 8

new Phaser.Game({
  parent: 'app',
  width: layout.width * CELL,
  height: layout.height * CELL,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: {
    create() {
      for (const s of layout.slots) this.add.rectangle(s.x * CELL, s.y * CELL, s.size * CELL - 1, s.size * CELL - 1, 0xf7931a).setOrigin(0)
      document.getElementById('hud').textContent = `${GAME.title} · ${layout.slots.length} parcels`
    },
  },
})
```

Import from the stack's own files, as above, instead of `./stack/index.js`, so three.js stays out of the page. Multiplayer is `joinRoom` from `./stack/net.js`.

## Libraries and three.js versions

[INSCRIPTIONS.md](INSCRIPTIONS.md) is the catalogue: which library for which job, every id, and what is still missing on chain. [EXPORTS.md](EXPORTS.md) lists what every on-chain module exports, read from the live modules.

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

## Commands

| | |
|---|---|
| `npm run dev` | Dev server for your game. |
| `npm run build` | `dist/index.html`, its `.br`, and a manifest. Prints size, fee and anything unsafe on chain. |
| `npm run build:inscribe` | Builds, writes the inscriber JSON and opens the page with the button. |
| `npm run build:module` | `dist/module.js`: the runtime as one importable inscription. |
| `npm run preview` | Serves the built files behind the same ord endpoints, under the security policy ord sends with every inscription. |
| `npm test` | Unit tests for the stack, and a check that everything `src/` imports is in the registry. No network. |
| `npm run test:e2e` | The stack against live chain data in headless Chrome, then your built game: it must load without errors. `-- --shots` saves a screenshot. |
| `npm run preflight` | `test`, `verify` and `test:e2e`: run it before you inscribe. |
| `npm run verify` | Resolves every module in `inscriptions.json` on your ord server. |
| `npm run pin` | Writes `inscriptions.lock.json`: the inscription each `sat:` module points at today. |
| `npm run probe` | Loads every module from chain in headless Chrome and records its exports. |
| `npm run docs` | Regenerates `docs/INSCRIPTIONS.md` and `docs/EXPORTS.md`. |

The CI workflow runs `npm test`, `verify`, `pin -- --check` and `test:e2e`. The pin check fails when a `sat:` module has been reinscribed since your lock file was written: look at the new inscription, then run `npm run pin`.

## Using your own ord server

By default the tools try api.0rdinals.com, then ordinals.com. To use your own (it needs `--index-sats`), set `ORD_HOST` before running a command.

Windows PowerShell:

```
$env:ORD_HOST = "https://my-node:8080"
npm run dev
```

macOS, Linux and Git Bash:

```
ORD_HOST=https://my-node:8080 npm run dev
```

The checks need Chrome, Edge or Chromium. If it is not found, set `CHROME_PATH` to the browser's location in the same way.

## The test page

`.github/workflows/pages.yml` publishes to GitHub Pages on every push to `main`: `tools/launcher.html` as the page, your build with a button as `build/index.html`, and the inscribe page as `inscribe.html`. The launcher hands the build to a receiver inscription on ordinals.com through `window.name`, and the receiver writes it into its own page. Your game then runs with ordinals.com's address, `/content`, `/r` and security policy.

The receiver is the latest inscription on sat 25483050759410 (set at the top of `tools/launcher.html`). Whoever holds that sat decides what it runs, so point the launcher at your own receiver if you do not want to rely on it.

How it differs from your inscription:

- The address is the receiver's, so `ord.selfId()` is `null`, and a district that cannot be read shows a stand-in layout instead of an error.
- The receiver rebuilds the page after it has loaded, which can cut off wallet extensions.
- With `?frame` the game runs inside a frame, where wallet extensions may not appear at all.
- It shows the latest push, not your uncommitted work.
- It has a **Ready to inscribe** button over the game. The workflow publishes `dist/test.html`, a copy of your build with the button added, while the button's link carries the build without it. If the button covers part of your game, it is made by `testCopy` in `tools/inscribe.mjs`.

## The inscribe button

`npm run build:inscribe` builds the game, checks that the compressed file unpacks to the same bytes, and writes:

- `dist/inscribe.json`: the inscriber's JSON. One item, holding the brotli file as `contentBase64`, with `contentEncoding: "br"` and `compressBeforeInscribe: false` so it is not compressed twice.
- `dist/test.html`: your game with the button over it, for the test page. Do not inscribe this one.
- `dist/inscribe.html`: the page with the button. The link carries the whole JSON after `#oodl_json=`. That part of an address is not sent to the web server, but it does stay in your browser history.

It opens the page unless you pass `-- --no-open`. The field names and the link format were read from the inscriber's own code, and a generated link was opened on the live page without a wallet: it showed the file with encoding `br` and set the configured fee. No wallet was connected and nothing was signed, so check what you see before you inscribe. The inscriber is a separate service that can change.

**Developer fee.** `inscribe.config.json` sets `developerFee`: an address, an amount in sats and a description. It is charged once per transaction. With an empty address no fee is added. A `bc1` address must pass its checksum, or the build stops. The file ships with the project, so whoever builds can see and change it.

## Inscribing in detail

1. `npm run preflight`. Fix anything the build report flags with `!` (absolute URLs, WebSocket and localStorage do not work on chain).
2. `npm run preview` and play the built file.
3. Decide about `sat:` modules. They keep a game repairable, and they also mean a reinscription changes it. For a build that can never change: `npm run pin`, then `ORD_PIN=1 npm run build` builds against the ids in `inscriptions.lock.json`. (Modules an SDK loads by sat internally still float.) `npm run pin -- --check` tells you when a sat has moved.
4. Inscribe `dist/index.html` as `text/html;charset=utf-8`, or `dist/index.html.br` with content-encoding `br`. Do not compress twice.
5. For a module (`dist/module.js`): content type `text/javascript`, then add its id or sat to `inscriptions.json`. A page that imports it must map the names listed under `importMap` in `dist/module.manifest.json`; with three.js r185 that always includes `/content/three.core.min.js`.

`dist/<name>.manifest.json` records the sha256 of what you built and the inscription every dependency resolved to at that moment. Fee figures in the report are estimates (content bytes / 4 + 150 vB) and exclude the commit transaction and postage.

## Taking stack updates

Commit your work first, because these commands overwrite files. Run the first line once:

```
git remote add stack https://github.com/switch-900/nexus-stack
```

Then, each time you want the latest stack:

```
git fetch stack
git restore --source=stack/main --staged --worktree src/stack src/module.js tools test docs
npm install
npm run preflight
```

This makes `src/stack/`, `src/module.js`, `tools/`, `test/` and `docs/` match the stack: changed files are replaced, and **any file the stack does not have in those places is removed, including ones you added there**. Your game in the rest of `src/` and `index.html` is not touched. Look at `git diff --staged` before you commit.

`inscriptions.json`, `vite.config.js` and `package.json` are left alone, because you may have edited them. The updated stack may need newer entries or settings: compare them with `git diff stack/main -- inscriptions.json vite.config.js package.json` and copy over what you need.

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

## What is tested, and what is not

Tested in headless Chrome against api.0rdinals.com:

- **Every registry module** (120 entries) resolves, and loads from chain in a browser; 36 of them also pass a functional check (`npm run probe`).
- **`npm test`** (51 tests, no network): the ord client and CBOR decoder, chain-seeded random numbers, envelope parsing and part joining, district layout and mesh, the multiplayer wrapper against an in-memory mesh, registry, profile and lock handling, the inscriber JSON and link, and Bitmap name parsing.
- **`npm run test:e2e`** (23 checks): chain reads, Bitmap data and ownership, Rapier and the on-chain brotli decoder, glTF, the library loaders, the WebGPU renderer, a wallet test double, both search boxes, two players meeting through the real Lumamesh relay, a React Three Fiber district, your built game under ord's security policy, and the runtime module.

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
| `src/stack/` | The runtime: `ord`, `bitmap`, `district`, `wallet`, `names`, `market`, `net`, `physics`, `engine`, `input`, `assets`, `sdk`, `libs`, `components` (search boxes) and `react` hooks. |
| `src/module.js` | Entry for `build:module`. |
| `inscriptions.json`, `inscriptions.lock.json` | The registry, and the last pin. |
| `vite.config.js` | Ports, ord host, and the profile. |
| `inscribe.config.json` | The developer fee and inscriber address for `build:inscribe`. |
| `.github/workflows/` | `ci.yml` runs the checks; `pages.yml` publishes the test page. |
| `tools/` | The build plugin, the ord client, the test launcher, and the registry check, browser probe, doc generator and end-to-end test. |
| `test/` | Unit tests. |
| `docs/` | This guide, and the generated catalogue and export lists. |
