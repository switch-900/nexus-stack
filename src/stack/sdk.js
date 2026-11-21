// Lazy loaders for the on-chain SDKs. Each is fetched from chain the first time
// it is asked for, and loaders you never call are dropped from the build.
// Names resolve through inscriptions.json; docs/EXPORTS.md lists what each exports.
//
//   import { sdk } from './stack/index.js'
//   const { connect } = await sdk.lumamesh()
//
// For wallets, names, buying and Bitmap data use the wrappers (wallet.js,
// names.js, market.js, bitmap.js); these loaders are the escape hatch.

export const once = (load) => {
  let p
  return () => (p ??= load().catch((err) => ((p = undefined), Promise.reject(err))))
}

/**
 * Nexus Core builds absolute https://ordinals.com URLs unless the page is on
 * ordinals.com or this global names the origin to use. Inscriptions are served
 * from many hosts (other explorers, marketplaces, your own ord, the dev server),
 * and content is always same-origin, so point it at the page.
 */
function nexusOrigin() {
  if (typeof window !== 'undefined' && typeof window.__NEXUS_ORDINALS_ORIGIN__ !== 'string')
    window.__NEXUS_ORDINALS_ORIGIN__ = location.origin
}

/** WebRTC mesh: { connect, deriveRoomKey, pickRelay, defaults, VERSION } */
export const lumamesh = /* @__PURE__ */ once(() => import('lumamesh'))

/** Bitmap SDK: { validateBitmap, getBitmapMondrian, getBitmapParcels, getParcelData, watchBlocks, ... } */
export const bitmap = /* @__PURE__ */ once(() => import('bitmap-sdk'))

/**
 * Oodinals Nexus Loader: { Nexus, NexusWalletConnect, NexusInscriber }.
 * Loads Nexus Core and the Nexus SDK (about 1.2 MB of script) and connects to
 * the Nexus relay, so call it when the player opens a shop, not at startup.
 */
export const oodinals = /* @__PURE__ */ once(() => (nexusOrigin(), import('oodinals-nexus-loader')))

/** Nexus OnchainWalletConnect: { detectWallets, connect, connectSmart, getState, subscribe, signMessage, ... } */
export const wallet = /* @__PURE__ */ once(() => (nexusOrigin(), import('nexus-wallet')))

/**
 * 0NS SDK: { create0NSClient, ZeroNSSDK, canonicalizeName, defineZeroNSSearch, ... }.
 * Its registry reads go through Nexus Core, which expects the globals the Nexus
 * Loader installs, so the loader is loaded first.
 */
export const zeroNS = /* @__PURE__ */ once(async () => (await oodinals(), import('0ns')))
