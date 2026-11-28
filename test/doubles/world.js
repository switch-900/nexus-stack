// A made-up Bitcoin for the tests: wallets, inscriptions and who holds them,
// Bitmap claims, 0NS names and OODL listings, all in memory. The stand-in SDKs
// beside this file read and change it, and install() answers the ord reads the
// stack makes (/r/inscription/<id>) from it.
//
// Nothing here is chain data and no bitcoin moves. The stand-ins were written
// from how src/stack/ calls the real SDKs, not from the SDKs' own source, so
// they test the stack's code, not the SDKs.

const hex = (n, len) => n.toString(16).padStart(len, '0')

function createWorld() {
  const w = {
    reset({ bitmap = 840000 } = {}) {
      w.minted = 0
      w.inscriptions = new Map() // id -> { address, number, contentType }
      w.bitmaps = new Map() // number -> { inscriptionId, parcels: Map(parcelNumber -> inscriptionId) }
      w.names = new Map() // name -> { name, sat, ownerAddress, targetId, contentUrl }
      w.listings = new Map() // inscription id -> { priceSats, seller }
      w.wallets = [] // what this browser has installed: [{ name, accounts: [account], current }]
      w.state = { isConnected: false }
      w.listeners = new Set()
      w.mobile = false
      w.rejectNext = false // the player closes the next approval window
      w.relayDown = false // the Nexus relay cannot be reached
      w.feeRates = { fast: 12, medium: 6, slow: 3, minimum: 1 }
      w.reads = 0 // ord reads answered
      w.refused = 0 // ord reads refused by the rate limit
      w.limit = null // { perMinute }: what a public ord server allows
      w.window = []
      w.defaultBitmap = bitmap
      return w
    },

    account(n) {
      const tag = hex(n, 8)
      return { address: 'bc1p' + tag.repeat(7), paymentAddress: 'bc1q' + tag.repeat(4), publicKey: '02' + tag.repeat(8), balance: 0.01 }
    },
    /** Install a wallet extension with one or more accounts. */
    addWallet(name, accounts = [w.account(w.wallets.length + 1)]) {
      const wallet = { name, accounts, current: 0 }
      w.wallets.push(wallet)
      return wallet
    },
    mint(address, { contentType = 'text/plain;charset=utf-8' } = {}) {
      const id = hex(0xab0000 + ++w.minted, 64) + 'i0'
      w.inscriptions.set(id, { address, number: 70_000_000 + w.minted, contentType })
      return id
    },
    transfer(id, address) {
      w.inscriptions.get(id).address = address
    },
    claimBitmap(number, address) {
      const entry = w.bitmaps.get(number) || { inscriptionId: null, parcels: new Map() }
      entry.inscriptionId = w.mint(address)
      w.bitmaps.set(number, entry)
      return entry.inscriptionId
    },
    claimParcel(parcelNumber, number, address) {
      const entry = w.bitmaps.get(number) || { inscriptionId: null, parcels: new Map() }
      const id = w.mint(address)
      entry.parcels.set(parcelNumber, id)
      w.bitmaps.set(number, entry)
      return id
    },
    registerName(name, ownerAddress, targetId = null) {
      const sat = 1_000_000_000 + w.names.size
      w.names.set(name, { name, sat, ownerAddress, targetId, contentUrl: `/r/sat/${sat}/at/-1/content` })
    },
    list(id, priceSats) {
      w.listings.set(id, { priceSats, seller: w.inscriptions.get(id).address })
    },

    // ---- wallet state, as the wallet SDK reports it ---------------------------
    setState(next) {
      w.state = next
      for (const fn of [...w.listeners]) fn(next)
    },
    connected(wallet) {
      const a = wallet.accounts[wallet.current]
      return { isConnected: true, walletType: wallet.name, address: a.address, ordinalsAddress: a.address, paymentAddress: a.paymentAddress, publicKey: a.publicKey, balance: a.balance }
    },
    /** The player picks another account inside their wallet. */
    switchAccount(index) {
      const wallet = w.wallets.find((x) => x.name === w.state.walletType)
      wallet.current = index
      w.setState(w.connected(wallet))
    },
    approval() {
      if (!w.rejectNext) return
      w.rejectNext = false
      throw Object.assign(new Error('User rejected the request'), { code: 4001 })
    },
    spend(sats) {
      const wallet = w.wallets.find((x) => x.name === w.state.walletType)
      const a = wallet.accounts[wallet.current]
      if (a.balance * 1e8 < sats) throw new Error('Insufficient funds')
      a.balance = Math.round(a.balance * 1e8 - sats) / 1e8
      w.setState(w.connected(wallet))
    },

    // ---- the ord server -------------------------------------------------------
    /** Answer one ord path, or null when it is not one this world knows. */
    answer(path) {
      const m = /^\/r\/inscription\/([0-9a-f]{64}i\d+)$/.exec(path)
      if (!m) return null
      if (w.limit) {
        const now = Date.now()
        w.window = w.window.filter((t) => now - t < 60_000)
        if (w.window.length >= w.limit.perMinute) return (w.refused++, { status: 429, body: { error: 'rate limited' } })
        w.window.push(now)
      }
      w.reads++
      const item = w.inscriptions.get(m[1])
      if (!item) return { status: 404, body: { error: 'not found' } }
      return { status: 200, body: { id: m[1], address: item.address, number: item.number, content_type: item.contentType } }
    },
    /** Route the stack's ord reads to this world. Returns a function that puts fetch back. */
    install() {
      const real = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.url
        const out = w.answer(url.replace(/^https?:\/\/[^/]+/, '').split('?')[0])
        if (!out) return real(input, init)
        return new Response(JSON.stringify(out.body), { status: out.status, headers: { 'content-type': 'application/json' } })
      }
      return () => (globalThis.fetch = real)
    },
  }
  return w.reset()
}

export const world = createWorld()
