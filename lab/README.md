# Stress lab

A test fork of the stack that runs every part of `src/stack/` at a size you choose.

The stress page is built the way a game is: **one HTML file** (`dist-lab/lab.html`, about 12 KB after brotli) holding only its own code, with three.js, the WebGPU renderer and Rapier loaded from chain by the stack's own loaders. What is simulated is the people and the money: the players, the wallet, names, market and Bitmap claims are stand-ins inside the file, so there is no relay, no WebRTC, no wallet extension and no bitcoin.

| Command | What it does |
|---|---|
| `npm test` | Now also runs `test/lab-room.test.mjs` (1,000 `joinRoom()` players on a simulated partial mesh) and `test/lab-chain.test.mjs` (wallet, names, market and Bitmap wrappers against stand-in SDKs). |
| `npm run lab:bench` | Prints what a room of 50 to 2,000 costs one player: links, hops, packets, bandwidth, CPU. |
| `npm run lab` | Opens the stress page. Add `?players=1000&boxes=100000&physics=2000&gpu=webgpu&degree=6&hz=12&moving=1`. |
| `npm run lab:build` | Builds the stress page as one file, `dist-lab/lab.html`, with the usual size and fee report. `npx vite preview --config vite.lab.config.js` then serves it at `/lab.html`. |
| `npm run lab:check` | Opens the stress page in headless Chrome, on the dev server at four settings and then as the built file, and fails if one errors or does not draw. |

The lab is kept apart from the game: it lives on its own branch and is not part of the game's test page. To run the built lab on ordinals.com, host two files anywhere static: `tools/launcher.html` as `index.html`, and `dist-lab/lab.html` as `build/index.html`. Opening the first hands the second to ordinals.com, as the game's test page does.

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

`?gpu=webgpu` uses three's WebGPU renderer, which draws with WebGL 2 in a browser that has no WebGPU; the page says which one it got. `?physics=` loads Rapier with the stack's `loadRapier()`. Frame rates only mean something on a real device.

With no chain to read, add `ORD_OFFLINE=1` to `npm run lab` or `npm run lab:check`: the dev server then takes three.js and Rapier from npm. That never reaches a build. The built file has been run with its plain WebGL setting; its WebGPU and physics settings load from chain and have not been run yet (`npm run lab:check` with a chain connection runs them).
