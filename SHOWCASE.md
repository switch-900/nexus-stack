# Nexus Stack Showcase

A copy of the Nexus Stack whose game is an example of what the stack can do. Nothing about the stack is changed: `src/stack/`, `tools/`, the build, the test page and the inscribe page are the stack's own. The game is three files, as in any stack project: `src/config.js`, `src/main.js` and `index.html`, plus `src/sim/` for the simulated crowd.

`npm run build` gives one page, `dist/index.html`, about 11 KB after brotli. Everything else loads from chain through the stack's loaders.

## What the page shows

| Part of the stack | In the showcase | Loaded from chain |
|---|---|---|
| three.js, the engine, input | A Bitmap district you walk around | `three` |
| Bitmap SDK | The district's layout; whether your wallet owns it | `bitmap-sdk` |
| Lumamesh | A real room: anyone else with the page open walks beside you, in orange | `lumamesh` |
| Wallet, 0NS | **Connect wallet**, then your address, your `.0ns` names, and gold if you own the district | `nexus-wallet`, `0ns` |
| Rapier | **Physics**: balls dropped on the district | Rapier, through `loadRapier()` |
| WebGPU renderer | **Renderer** | `three/webgpu` |
| Multiplayer at size | **Crowd**: simulated players, in white | nothing: see below |

The buttons reload the page with a setting changed, so any state can be shared as a link:

`?bitmap=840000` `?nick=alice` `?crowd=1000` `?balls=500` `?boxes=20000` `?gpu=webgpu`

## What is simulated

Only the crowd. A thousand people cannot be asked to open a page, so `src/sim/mesh.js` stands in for Lumamesh in a second room: every bot holds about six links and messages are passed on, as in a large real room. It goes through the same `joinRoom()` a game uses, so it loads the stack's multiplayer and drawing code for real. Nothing is sent over a network, and it says nothing about Lumamesh's own overlay, the relay or WebRTC.

The wallet, names, ownership, physics and the real room are not simulated: they use the inscribed SDKs.

## Tests and numbers

| Command | What it does |
|---|---|
| `npm test` | The stack's tests, plus `test/sim-room.test.mjs` (1,000 `joinRoom()` players on the simulated mesh) and `test/stack-doubles.test.mjs` (the wallet, names, market and Bitmap wrappers against stand-in SDKs in `test/doubles/`, including 1,000 parcel claims checked at once). |
| `npm run bench` | What a room of 50 to 2,000 costs one player: links, hops, packets, bandwidth, CPU. |

Two findings from them:

- At 1,000 players all moving, each player takes in about 12,000 packets a second and passes on about 3 MB a second. The mesh shape copes; the bandwidth does not. A room that size needs players to hear only those near them.
- Checking 1,000 ownership claims at once is 1,000 ord reads. A public ord server allows about 100 a minute and refuses the rest. The stack throws on a refusal, so it is never read as "does not own".
