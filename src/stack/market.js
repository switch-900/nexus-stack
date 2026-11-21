import * as sdk from './sdk.js'

/**
 * Buying and inscribing from inside a game, through the Oodinals Nexus Loader.
 * These spend the player's bitcoin: every call opens their wallet for approval.
 *
 *   await connectWallet()
 *   const cost = await estimateBuy('<listing inscription id>')
 *   const result = await buy('<listing inscription id>', { feeRate: 4 })
 *
 * The first call loads Nexus Core and the Nexus SDK (about 1.2 MB of script).
 */

/** The loader's Nexus object, with the wallet from wallet.js carried over. */
export async function nexus() {
  const { Nexus, NexusWalletConnect } = await sdk.oodinals()
  const state = NexusWalletConnect.getState()
  if (!state.isConnected) throw new Error('No wallet connected: call connectWallet() first')
  // the loader keeps its own handle on the wallet; it is the same connection
  if (!Nexus.wallet) await Nexus.connectWallet(String(state.walletType).toLowerCase())
  return Nexus
}

/** sat/vB right now: { fast, medium, slow, minimum }. */
export async function feeRates() {
  const { Nexus } = await sdk.oodinals()
  return Nexus.getFeeRates()
}

const buyOptions = async (Nexus, inscriptionId, { feeRate, ...rest }) => ({
  inscriptionId,
  feeRateSatPerVb: feeRate ?? (await Nexus.getFeeRate('medium')),
  ...rest,
})

/** What buying an OODL listing would cost the connected wallet, without signing anything. */
export async function estimateBuy(inscriptionId, options = {}) {
  const Nexus = await nexus()
  return Nexus.sdk.estimateBuyFromInscriptionId(await buyOptions(Nexus, inscriptionId, options))
}

/**
 * Buy an OODL listing. `feeRate` is sat/vB (default: the current medium rate),
 * `onProgress(step)` reports each stage, `broadcast: false` builds and signs
 * without sending.
 */
export async function buy(inscriptionId, options = {}) {
  const Nexus = await nexus()
  return Nexus.buyFromInscriptionId(await buyOptions(Nexus, inscriptionId, options))
}

/**
 * Inscribe from the game: a score, a save, a new item. `config` is the Nexus
 * inscription JSON ({ items: [{ content, contentType, parentIds, ... }], feeRate }).
 * estimateInscription(config) returns the fees for the same config without signing.
 */
export async function inscribe(config) {
  return (await nexus()).createInscription(config)
}

export async function estimateInscription(config) {
  const { Nexus } = await sdk.oodinals()
  return Nexus.estimateFees(config)
}
