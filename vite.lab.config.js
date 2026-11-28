// Config for the stress lab (npm run lab, lab:build, lab:check).
//
// The lab is built the way a game is: one HTML file holding only its own code,
// with three.js, the WebGPU renderer and Rapier loaded from chain. The one
// difference from the game's config is that the on-chain SDKs (wallet, market,
// names, Bitmap, Lumamesh) are swapped for the stand-ins in lab/sim/, which are
// part of the file. That is what makes it a simulation.
//
// ORD_OFFLINE=1 (dev server only) also takes three.js from npm, so the lab can
// be worked on with no chain. It never changes the build.

import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import ordinals from './tools/vite-plugin-ordinals.js'

const at = (p) => fileURLToPath(new URL(p, import.meta.url))
const swap = { 'nexus-wallet': 'nexus-wallet.js', 'oodinals-nexus-loader': 'oodinals-nexus-loader.js', '0ns': '0ns.js', 'bitmap-sdk': 'bitmap-sdk.js', lumamesh: 'lumamesh.js' }

export default defineConfig(({ command, isPreview }) => {
  const devServer = command === 'serve' && !isPreview
  const npmThree = devServer && process.env.ORD_OFFLINE === '1'
  return {
    // true only on the dev server: lets lab/main.js fall back to npm's Rapier when the
    // chain cannot be read. In a build it is false and that code is dropped.
    define: { __LAB_DEV_SERVER__: JSON.stringify(devServer) },
    plugins: [ordinals()],
    server: { port: 4000, host: true },
    preview: { port: 4001, host: true },
    build: { outDir: 'dist-lab', rollupOptions: { input: at('./lab.html') } },
    resolve: {
      alias: [
        ...Object.entries(swap).map(([name, file]) => ({ find: new RegExp(`^${name}$`), replacement: at('./lab/sim/' + file) })),
        // three and three/webgpu must share one core, so offline both come from the same npm folder
        ...(npmThree
          ? [
              { find: /^three$/, replacement: at('./node_modules/three/build/three.module.js') },
              { find: /^three\/webgpu$/, replacement: at('./node_modules/three/build/three.webgpu.js') },
            ]
          : []),
      ],
    },
  }
})
