# Nexus Stack

Build games and apps that live on Bitcoin as inscriptions, and in Bitmap.

Everything a game needs is already inscribed: three.js, React Three Fiber, Rapier, Phaser, wallets, a multiplayer mesh, the Bitmap SDK. Nexus Stack puts all of it behind one registry and gives you:

- a **dev server** that answers `/content` and `/r/*` exactly as an ord server does, so what runs on your machine is what runs on chain;
- a **build** that produces one HTML file, importing its libraries from chain, with a size and fee report;
- a **runtime** for the parts every Bitmap game writes anyway: districts and parcels, ownership, wallets, names, multiplayer, physics, input.

```
git clone https://github.com/switch-900/nexus-stack my-game && cd my-game
npm install
npm run dev            # http://localhost:4000  (?bitmap=840000&nick=switch)
```

Edit `src/main.js`. The example it replaces is a multiplayer walk around a Bitmap district that builds to 7.4 KB.

Needs Node 22 or later. No other tools: the only native dependency is esbuild, which also runs on Android (Termux).

## Commands

| | |
|---|---|
| `npm run dev` · `dev:r3f` · `dev:2d` | Dev server for the three.js, React Three Fiber or Phaser example. |
| `npm run build` · `build:r3f` · `build:2d` | `dist/<name>.html`, its `.br`, and a manifest. Prints size, fee and anything unsafe on chain. |
| `npm run build:module` | `dist/module.js`: the runtime as one importable inscription. |
| `npm run preview` | Serves the built files behind the same ord endpoints. |
| `npm run verify` | Resolves every module in `inscriptions.json` on your ord server. |
| `npm run pin` | Writes `inscriptions.lock.json`: the inscription each `sat:` module points at today. |
| `npm run probe` | Loads every module from chain in headless Chrome and records its exports. |
| `npm run docs` | Regenerates `docs/INSCRIPTIONS.md` and `docs/EXPORTS.md`. |
| `npm test` | Unit tests. No network. |
| `npm run test:e2e` | Builds every profile and plays it in headless Chrome against live chain data. |
| `npm run preflight` | `test`, `verify` and `test:e2e`: run it before you inscribe. |

`ORD_HOST=https://my-node:8080` points every tool at your own ord server (it needs `--index-sats`). Without it they try api.0rdinals.com, then ordinals.com. `probe` and `test:e2e` need Chrome, Edge or Chromium; `CHROME_PATH` names the binary if it is not found.

## Writing a game

```js
import * as THREE from 'three'
import { createEngine, createInput, ord, rng, loadDistrict, buildDistrict, joinRoom } from './stack/index.js'

const game = createEngine({ parent: document.getElementById('app') })
const input = createInput(game.renderer.domElement)

const district = buildDistrict(await loadDistrict(840000))    // one instanced mesh, one draw call
game.scene.add(district.mesh)

const rand = rng(await ord.blockhash(840000))                 // same world for every player
const room = await joinRoom('my-game-840000', { nick: 'switch' })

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

One slot per transaction in the block, laid out by the on-chain Mondrian module. Owners are read fresh from ord, so they are right after a sale. If the chain cannot be read, `loadDistrict` returns a made-up layout in development (`layout.standIn === true`, and the examples say so on screen) and **throws inside an inscription**: a game must never present an invented district as the real one.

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
const Tone = await libs.tone()                       // also phaser, p5, matter, gsap, anime, btcSigner
const { VRMLoaderPlugin } = await libs.vrm()

import fontUrl from 'ord-url:font-press-start-2p'    // any registry entry's chain URL as a string
```

[docs/EXPORTS.md](docs/EXPORTS.md) lists what every on-chain module exports, read from the live modules. [docs/INSCRIPTIONS.md](docs/INSCRIPTIONS.md) is the catalogue: which library for which job, every id, and what is still missing on chain.

## Three profiles, one codebase

| | `dev` / `build` | `dev:r3f` / `build:r3f` | `dev:2d` / `build:2d` |
|---|---|---|---|
| Renderer | three.js r178 | three.js r163 + React 18 + R3F | Phaser 3.80, no three.js |
| Entry | `index.html`, `src/main.js` | `r3f.html`, `src/r3f/main.jsx` | `2d.html`, `src/2d/main.js` |
| Example build | 7.4 KB | 7.0 KB | 4.9 KB |
| Extras | `loadRapier()`, all of `libs` | drei, postprocessing, `rapier`, cannon, leva, the composer suite; hooks `useRoom`, `useDistrict`, `useWallet`, `useBitmapInfo`, `useInput`, `useBlockHeight` | matter.js |

The R3F modules on chain were built against r163, so in that profile the name `three` means r163 for your code and every module, and there is one copy of three.js on the page. Profiles are defined at the bottom of `inscriptions.json`; a `--mode` maps to one in `tools/vite-plugin-ordinals.js` (`modes`).

## The registry

`inscriptions.json` is the single list of on-chain modules. The import map, the build's externals and dev routing are all generated from it.

```json
"lumamesh":   { "ref": "sat:25483050765715", "kind": "esm" },
"three":      { "ref": "a4a6f992...83i0", "version": "r178", "npm": "three" },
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
5. For a module (`dist/module.js`): content type `text/javascript`, then add its id or sat to `inscriptions.json`.

`dist/<name>.manifest.json` records the sha256 of what you built and the inscription every dependency resolved to at that moment. Fee figures in the report are estimates (content bytes / 4 + 150 vB) and exclude the commit transaction and postage.

## What is tested, and what is not

Run on 2026-11-21 against api.0rdinals.com, in headless Chrome:

- **Every registry module** (95 entries) resolves, and loads from chain in a browser. The r163-era loaders pass functional checks on three.js r178; the inscribed React, R3F and Rapier pass them on r163.
- **`npm test`** (43 tests, no network): the ord client and CBOR decoder, chain-seeded random numbers, envelope parsing and part joining, district layout and mesh, the multiplayer wrapper against an in-memory mesh, registry and lock handling.
- **`npm run test:e2e`** (21 checks): chain reads; 840000.bitmap's claim and owner agree with ord; its 3,050 parcels match the block's transaction count; Rapier loads from its ten parts and simulates; the on-chain brotli decoder matches the browser's; a glTF parses; the three built examples load their district from chain and render; a wallet connects and the district shows as owned; two browsers find each other through the real Lumamesh relay; `module.js` imports as one module.

Not tested. Check these yourself before relying on them:

- **Real wallet extensions.** The wallet path runs against a test double that injects what UniSat injects. No real extension, no other wallet brand, no phone deep link.
- **Spending.** `market.buy`, `market.estimateBuy`, `market.inscribe` and 0NS registration were not run: they need a funded wallet. Their arguments were read from the Nexus SDK source.
- **0NS lookups.** `resolveName` reaches the 0NS SDK, but the Nexus relay it reads through answered "rate limit exceeded" on every attempt, so no name was ever resolved here.
- **Voice**, touch input on a real phone, and any browser that is not Chromium (Rapier needs `DecompressionStream('br')` or falls back to the on-chain decoder; the fallback was checked in Chrome only).
- **`npm run test:net`**, the 150-player test on the real Lumamesh client. It needs a Lumamesh checkout (`LUMAMESH=<path>`), which was not present.
- **ordinals.com as the ord host**: it refused scripted requests from the test machine (403).
- **A pinned build running**: `ORD_PIN=1` builds and its manifest is right, but the end-to-end test plays the unpinned build.
- **An actual inscription.** Nothing here has been inscribed; the built files were only served by `vite preview` behind the dev server's ord endpoints.

## Layout

| Path | What it is |
|---|---|
| `inscriptions.json`, `inscriptions.lock.json` | The registry, and the last pin. |
| `src/stack/` | The runtime: `ord`, `bitmap`, `district`, `wallet`, `names`, `market`, `net`, `physics`, `engine`, `input`, `assets`, `sdk`, `libs`. |
| `src/main.js`, `src/r3f/`, `src/2d/` | The three examples. Replace one with your game. |
| `src/module.js` | Entry for `build:module`. |
| `tools/vite-plugin-ordinals.js` | Dev server, build, report. |
| `tools/ord-client.js` | Which ord servers to ask; shared by every tool. |
| `tools/verify.js`, `probe.mjs`, `catalogue.mjs`, `e2e.mjs`, `browser.mjs` | Registry checks, the browser probe, doc generation, the end-to-end test, the headless-browser driver. |
| `test/` | Unit tests. |
| `docs/` | Generated catalogue and export lists. |

## Licence

MIT. The on-chain modules the registry points at belong to their authors and carry their own licences.
