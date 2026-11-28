// Stand-in for the Oodinals Nexus Loader: the calls src/stack/market.js makes.
// Buying and inscribing change who holds what in the test world. No bitcoin moves.
import { world } from './world.js'
import * as NexusWalletConnect from './nexus-wallet.js'

const TX_VBYTES = 300
const networkFee = (rate, items = 1) => Math.round(rate * TX_VBYTES * items)

function quote({ inscriptionId, feeRateSatPerVb }) {
  const listing = world.listings.get(inscriptionId)
  if (!listing) throw new Error('No listing for ' + inscriptionId)
  const networkFeeSats = networkFee(feeRateSatPerVb)
  return { inscriptionId, priceSats: listing.priceSats, networkFeeSats, totalSats: listing.priceSats + networkFeeSats, feeRateSatPerVb }
}

export const Nexus = {
  wallet: null,
  async connectWallet(type) {
    Nexus.wallet = type
  },
  getFeeRates: async () => ({ ...world.feeRates }),
  getFeeRate: async (speed) => world.feeRates[speed],
  sdk: { estimateBuyFromInscriptionId: async (options) => quote(options) },
  async buyFromInscriptionId({ onProgress, broadcast = true, ...options }) {
    const cost = quote(options)
    onProgress?.('estimate')
    world.approval()
    onProgress?.('sign')
    if (!broadcast) return { ...cost, broadcast: false, txid: null }
    world.spend(cost.totalSats)
    world.transfer(options.inscriptionId, world.state.ordinalsAddress)
    world.listings.delete(options.inscriptionId)
    onProgress?.('broadcast')
    return { ...cost, broadcast: true, txid: 'f'.repeat(56) + String(world.minted).padStart(8, '0') }
  },
  async estimateFees(config) {
    const rate = config.feeRate ?? world.feeRates.medium
    return { networkFeeSats: networkFee(rate, config.items.length), feeRate: rate, items: config.items.length }
  },
  async createInscription(config) {
    const fees = await Nexus.estimateFees(config)
    world.approval()
    world.spend(fees.networkFeeSats)
    return { ...fees, inscriptionIds: config.items.map((item) => world.mint(world.state.ordinalsAddress, { contentType: item.contentType })) }
  },
}
export const NexusInscriber = {}
export { NexusWalletConnect }
