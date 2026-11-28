# Stress lab

A test fork of the stack that runs every part of `src/stack/` at a size you choose, with nothing real behind it: no chain, no relay, no WebRTC, no wallet extension, no bitcoin.

| Command | What it does |
|---|---|
| `npm test` | Now also runs `test/lab-room.test.mjs` (1,000 `joinRoom()` players on a simulated partial mesh) and `test/lab-chain.test.mjs` (wallet, names, market and Bitmap wrappers against stand-in SDKs). |
| `npm run lab:bench` | Prints what a room of 50 to 2,000 costs one player: links, hops, packets, bandwidth, CPU. |
| `npm run lab` | Opens the stress page. Add `?players=1000&boxes=100000&physics=2000&gpu=webgpu&degree=6&hz=12&moving=1`. |
| `npm run lab:check` | Opens the stress page in headless Chrome at four settings and fails if one errors or does not draw. |

## What stands in for what

| Real thing | Stand-in | File |
|---|---|---|
| Lumamesh | A partial mesh: each member holds about `degree` links, a broadcast floods across them | `lab/sim-mesh.js` |
| The ord server | An in-memory world answering `/r/inscription/<id>`, with an optional rate limit | `lab/sim/world.js` |
| Nexus OnchainWalletConnect | Installed wallets, accounts, approval windows, a phone redirect | `lab/sim/nexus-wallet.js` |
| Oodinals Nexus Loader | Fee rates, quotes, buying, inscribing | `lab/sim/oodinals-nexus-loader.js` |
| 0NS SDK | Resolve, search, my names, a relay that can be down | `lab/sim/0ns.js` |
| Bitmap SDK | The stack's stand-in district, with claims | `lab/sim/bitmap-sdk.js` |

In Node the names are swapped by `lab/node-hooks.mjs`; on the stress page by `vite.lab.config.js`. Nothing in `src/` was changed, and the game's own build does not include any of this.

## What this does and does not show

The stand-ins were written from how `src/stack/` calls the real SDKs, not from the SDKs' source. So a pass here means the stack's own code is right at that size. It says nothing about Lumamesh's overlay, the relay, WebRTC, a real wallet or a live ord server: `npm run test:e2e` covers those, at small sizes.

On the stress page, three.js and Rapier come from npm, not from chain. `?gpu=webgpu` uses three's WebGPU renderer, which draws with WebGL 2 in a browser that has no WebGPU; the page says which one it got. Frame rates only mean something on a real device.
