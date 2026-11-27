import { defineConfig } from 'vite'
import ordinals from './tools/vite-plugin-ordinals.js'

export default defineConfig({
  plugins: [
    ordinals({
      // profile: 'r3f',                     // React Three Fiber instead of plain three.js (see README.md)
      // host: 'https://my-node:8080',       // default: ORD_HOST, then api.0rdinals.com, then ordinals.com
      //                                     // (tools/ord-client.js). Needs --index-sats for sat: refs.
      // budget: 390_000,                    // max bytes after brotli
      // feeRates: [1, 5, 20],               // sat/vB shown in the build report
    }),
  ],
  server: { port: 4000, host: true },
  preview: { port: 4001, host: true },
})
