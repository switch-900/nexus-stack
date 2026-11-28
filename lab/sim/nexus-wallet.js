// Stand-in for Nexus OnchainWalletConnect: the calls src/stack/wallet.js makes,
// answered from the lab world.
import { world } from './world.js'

export const DEFAULT_MOBILE_WALLET_NAMES = ['UniSat', 'Xverse']
export const isMobileDevice = () => world.mobile
export const detectWallets = () => world.wallets.map((w) => ({ name: w.name, features: ['connect', 'signMessage'], downloadUrl: `https://example.invalid/${w.name}`, provider: {} }))
export const getState = () => world.state
export function subscribe(fn) {
  world.listeners.add(fn)
  return () => world.listeners.delete(fn)
}
export async function connectSmart(name, { targetUrl } = {}) {
  const wallet = world.wallets.find((w) => w.name === name)
  // on a phone the wallet app is opened and the page reloads inside it
  if (!wallet && world.mobile) return { redirected: true, deepLink: `${String(name).toLowerCase()}://dapp?url=${encodeURIComponent(targetUrl || 'https://lab.invalid/')}` }
  if (!wallet) throw new Error(`${name} is not installed`)
  world.approval()
  world.setState(world.connected(wallet))
  return { connected: true }
}
export async function disconnect() {
  world.setState({ isConnected: false })
}
export async function signMessage(message) {
  if (!world.state.isConnected) throw new Error('Not connected')
  world.approval()
  // not a real signature: enough to see who signed what
  return `simsig:${world.state.address}:${btoa(unescape(encodeURIComponent(message)))}`
}
export async function getInscriptions(cursor = 0, size = 100) {
  const mine = [...world.inscriptions].filter(([, item]) => item.address === world.state.address)
  return mine.slice(cursor, cursor + size).map(([inscriptionId, item]) => ({ inscriptionId, inscriptionNumber: item.number, contentType: item.contentType }))
}
