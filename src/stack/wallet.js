import * as sdk from './sdk.js'

/**
 * Bitcoin wallets, through Nexus OnchainWalletConnect (UniSat, Xverse, OKX,
 * Leather, Phantom, Wizz, Oyl, BitmapWallet).
 *
 *   const account = await connectWallet()          // first installed wallet
 *   const account = await connectWallet('Xverse')
 *   account.address          // where the player's inscriptions live (taproot)
 *   account.paymentAddress   // where their sats live
 *
 * Call it from a click: wallets only open their approval window on a user gesture.
 *
 * An address a wallet reports is as trustworthy as the wallet. An address another
 * player sends you over the network is only a claim: check what it owns on chain
 * (owns() in bitmap.js) before you give anything for it.
 */

/** Wallets installed in this browser: [{ name, features, downloadUrl }]. */
export async function detectWallets() {
  const nwc = await sdk.wallet()
  return nwc.detectWallets().map(({ name, features, downloadUrl }) => ({ name, features, downloadUrl }))
}

const toAccount = (s) =>
  s?.isConnected
    ? {
        wallet: s.walletType,
        address: s.ordinalsAddress || s.address,
        paymentAddress: s.paymentAddress || s.address,
        publicKey: s.ordinalsPublicKey || s.publicKey,
        paymentPublicKey: s.paymentPublicKey || s.publicKey,
        /** BTC, or null when the wallet would not say. */
        balance: s.balance ?? null,
      }
    : null

/**
 * Connect a wallet and return the account, or `{ redirected: true, deepLink }` on a
 * phone where the wallet app had to be opened instead (the page reloads inside it).
 * Throws an Error with `code: 'NO_WALLET'` when none is installed.
 */
export async function connectWallet(name, { targetUrl } = {}) {
  const nwc = await sdk.wallet()
  if (!name) {
    const found = nwc.detectWallets()
    if (found.length) name = found[0].name
    else if (nwc.isMobileDevice()) name = nwc.DEFAULT_MOBILE_WALLET_NAMES[0]
    else throw Object.assign(new Error('No Bitcoin wallet found in this browser'), { code: 'NO_WALLET' })
  }
  const result = await nwc.connectSmart(name, { targetUrl })
  if (result?.redirected) return { redirected: true, deepLink: result.deepLink }
  return toAccount(nwc.getState())
}

/** The connected account, or null. */
export async function currentAccount() {
  return toAccount((await sdk.wallet()).getState())
}

/** Call `fn(account | null)` now and on every connect, account switch and disconnect. Returns a stop function. */
export async function onAccount(fn) {
  const nwc = await sdk.wallet()
  let last
  const emit = (state) => {
    const account = toAccount(state)
    const key = account ? account.wallet + account.address + account.balance : ''
    if (key !== last) fn(account), (last = key)
  }
  emit(nwc.getState())
  return nwc.subscribe(emit)
}

export async function disconnectWallet() {
  await (await sdk.wallet()).disconnect()
}

/**
 * Ask the wallet to sign text with the player's key. Resolves to
 * { address, message, signature }. Nothing on chain can check a wallet
 * signature for you; verify it where you trust the code (a server, or a
 * signature library you inscribe).
 */
export async function signMessage(message) {
  const nwc = await sdk.wallet()
  const account = toAccount(nwc.getState())
  if (!account) throw new Error('No wallet connected')
  return { address: account.address, message, signature: await nwc.signMessage(message) }
}

/** Inscriptions the connected wallet holds, as the wallet reports them: [{ id, number, contentType }]. */
export async function walletInscriptions(cursor = 0, size = 100) {
  const nwc = await sdk.wallet()
  const list = await nwc.getInscriptions(cursor, size)
  return list
    .map((item) => ({
      id: String((typeof item === 'string' ? item : (item?.inscriptionId ?? item?.id)) || '').toLowerCase(),
      number: item?.inscriptionNumber ?? item?.number ?? null,
      contentType: item?.contentType ?? item?.content_type ?? null,
    }))
    .filter((item) => /^[0-9a-f]{64}i\d+$/.test(item.id))
}
