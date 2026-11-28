// Config for the stress lab (npm run lab, npm run lab:check). It is the game's
// config with the on-chain SDKs swapped for the stand-ins in lab/sim/, so the
// lab runs with no chain, no relay and no wallet extension. three.js comes from
// npm here (the same release the registry points at) so that three and
// three/webgpu share one core offline. The game's own build never uses this file.

import { fileURLToPath } from 'node:url'
import { mergeConfig } from 'vite'
import base from './vite.config.js'

const at = (p) => fileURLToPath(new URL(p, import.meta.url))
const swap = { 'nexus-wallet': 'nexus-wallet.js', 'oodinals-nexus-loader': 'oodinals-nexus-loader.js', '0ns': '0ns.js', 'bitmap-sdk': 'bitmap-sdk.js', lumamesh: 'lumamesh.js' }

export default mergeConfig(base, {
  resolve: {
    alias: [
      ...Object.entries(swap).map(([name, file]) => ({ find: new RegExp(`^${name}$`), replacement: at('./lab/sim/' + file) })),
      { find: /^three$/, replacement: at('./node_modules/three/build/three.module.js') },
      { find: /^three\/webgpu$/, replacement: at('./node_modules/three/build/three.webgpu.js') },
    ],
  },
})
