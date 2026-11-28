// Node resolve hook: the on-chain SDK names the stack imports become the lab's
// stand-ins, so the stack's wrappers run in `npm test` with no chain.
//   import { register } from 'node:module'
//   register('../lab/node-hooks.mjs', import.meta.url)
const SIM = { 'nexus-wallet': 'nexus-wallet.js', 'oodinals-nexus-loader': 'oodinals-nexus-loader.js', '0ns': '0ns.js', 'bitmap-sdk': 'bitmap-sdk.js', lumamesh: 'lumamesh.js' }

export function resolve(specifier, context, next) {
  if (SIM[specifier]) return { url: new URL('./sim/' + SIM[specifier], import.meta.url).href, shortCircuit: true }
  return next(specifier, context)
}
