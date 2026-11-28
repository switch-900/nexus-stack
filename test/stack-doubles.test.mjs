// The stack's wallet, names, market and Bitmap wrappers, run against the
// stand-in SDKs and made-up chain in test/doubles/. This tests src/stack/, with no
// chain, no wallet extension and no bitcoin. The real SDKs are exercised by
// `npm run test:e2e`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register('./doubles/node-hooks.mjs', import.meta.url)
const { world } = await import('./doubles/world.js')
const wallet = await import('../src/stack/wallet.js')
const names = await import('../src/stack/names.js')
const market = await import('../src/stack/market.js')
const bitmap = await import('../src/stack/bitmap.js')
const { ord } = await import('../src/stack/ord.js')
const { joinRoom } = await import('../src/stack/net.js')

const fresh = (t) => {
  world.reset()
  t.after(world.install())
}

test('wallet: none installed is a clear error, and a phone is sent to the wallet app', async (t) => {
  fresh(t)
  assert.deepEqual(await wallet.detectWallets(), [])
  await assert.rejects(wallet.connectWallet(), { code: 'NO_WALLET' })
  assert.equal(await wallet.currentAccount(), null)

  world.mobile = true
  const out = await wallet.connectWallet(undefined, { targetUrl: 'https://game.example/' })
  assert.equal(out.redirected, true)
  assert.match(out.deepLink, /^unisat:\/\//)
})

test('wallet: connect, the two addresses, switching account, disconnect', async (t) => {
  fresh(t)
  world.addWallet('UniSat', [world.account(1), world.account(2)])
  world.addWallet('Xverse')
  assert.deepEqual((await wallet.detectWallets()).map((w) => Object.keys(w)), [['name', 'features', 'downloadUrl'], ['name', 'features', 'downloadUrl']])

  const seen = []
  const stop = await wallet.onAccount((a) => seen.push(a ? a.wallet + ':' + a.address.slice(0, 12) : null))
  const account = await wallet.connectWallet() // the first one installed
  assert.equal(account.wallet, 'UniSat')
  assert.match(account.address, /^bc1p/, 'inscriptions live at the taproot address')
  assert.match(account.paymentAddress, /^bc1q/, 'sats live at the payment address')
  assert.deepEqual(await wallet.currentAccount(), account)

  world.switchAccount(1)
  assert.notEqual((await wallet.currentAccount()).address, account.address)
  await wallet.connectWallet('Xverse')
  await wallet.disconnectWallet()
  assert.deepEqual(seen, [null, 'UniSat:bc1p00000001', 'UniSat:bc1p00000002', 'Xverse:bc1p00000002', null], 'one call per change, none repeated')

  stop()
  await wallet.connectWallet('UniSat')
  assert.equal(seen.length, 5, 'nothing after stop()')
})

test('wallet: a closed approval window is an error, signing needs a connection, junk inscription ids are dropped', async (t) => {
  fresh(t)
  const me = world.addWallet('UniSat').accounts[0]
  await assert.rejects(wallet.signMessage('hi'), /No wallet connected/)

  world.rejectNext = true
  await assert.rejects(wallet.connectWallet(), /rejected/)
  assert.equal(await wallet.currentAccount(), null, 'still disconnected')

  await wallet.connectWallet()
  const signed = await wallet.signMessage('I am alice')
  assert.equal(signed.address, me.address)
  assert.equal(signed.message, 'I am alice')

  const mine = world.mint(me.address, { contentType: 'image/png' })
  world.mint(world.account(9).address)
  world.inscriptions.set('not-an-id', { address: me.address, number: 1, contentType: 'x' })
  assert.deepEqual(await wallet.walletInscriptions(), [{ id: mine, number: 70_000_001, contentType: 'image/png' }])
})

test('names: registered, not registered, and "the relay is down" are three different answers', async (t) => {
  fresh(t)
  const alice = world.account(1).address
  world.registerName('alice', alice)
  world.registerName('alicia', world.account(2).address)

  assert.equal((await names.resolveName('alice')).ownerAddress, alice)
  assert.equal(await names.resolveName('nobody'), null)
  assert.equal(await names.nameBelongsTo('alice', alice), true)
  assert.equal(await names.nameBelongsTo('alicia', alice), false)
  assert.equal(await names.nameBelongsTo('alice', ''), false)
  assert.deepEqual((await names.searchNames('ali')).map((r) => r.name), ['alice', 'alicia'])

  world.relayDown = true
  await assert.rejects(names.nameBelongsTo('alice', alice), /unreachable/, 'unknown must not read as "not the owner"')
})

test('market: an estimate changes nothing, a buy moves the inscription and the sats', async (t) => {
  fresh(t)
  const seller = world.account(7).address
  const item = world.mint(seller)
  world.list(item, 50_000)
  await assert.rejects(market.estimateBuy(item), /connectWallet/, 'no wallet, no quote')

  const me = world.addWallet('UniSat').accounts[0]
  await wallet.connectWallet()
  const cost = await market.estimateBuy(item)
  assert.equal(cost.totalSats, 50_000 + 6 * 300, 'price plus the fee at the medium rate')
  assert.equal(await ord.owns(seller, item), true)

  const built = await market.buy(item, { broadcast: false })
  assert.equal(built.txid, null)
  assert.equal(await ord.owns(seller, item), true, 'signed but not sent: still the seller')

  const steps = []
  const bought = await market.buy(item, { feeRate: 10, onProgress: (s) => steps.push(s) })
  assert.deepEqual(steps, ['estimate', 'sign', 'broadcast'])
  assert.equal(bought.totalSats, 53_000)
  assert.equal(await ord.owns(me.address, item), true)
  assert.equal((await wallet.currentAccount()).balance, 0.00947)
  await assert.rejects(market.buy(item), /No listing/, 'it cannot be bought twice')
})

test('market: not enough sats, or a closed approval window, leaves everything as it was', async (t) => {
  fresh(t)
  const seller = world.account(7).address
  const dear = world.mint(seller)
  world.list(dear, 5_000_000)
  world.addWallet('UniSat')
  await wallet.connectWallet()

  await assert.rejects(market.buy(dear), /Insufficient/)
  world.list(dear, 1_000)
  world.rejectNext = true
  await assert.rejects(market.buy(dear), /rejected/)
  assert.equal(await ord.owns(seller, dear), true)
  assert.equal((await wallet.currentAccount()).balance, 0.01)

  const made = await market.inscribe({ items: [{ content: 'score: 9000', contentType: 'text/plain' }], feeRate: 2 })
  assert.equal(await ord.owns((await wallet.currentAccount()).address, made.inscriptionIds[0]), true, 'a score inscribed from the game belongs to the player')
})

test('bitmap: claims in the layout, and owner checks that follow a sale', async (t) => {
  fresh(t)
  const alice = world.account(1).address
  const bob = world.account(2).address
  world.claimBitmap(840000, alice)
  const parcel = world.claimParcel(3, 840000, bob)

  const layout = await bitmap.loadDistrict(840000, { claims: true })
  assert.equal(layout.standIn, false)
  assert.deepEqual(layout.slots.filter((s) => s.claimed).map((s) => [s.parcelNumber, s.inscriptionId]), [[3, parcel]])

  assert.equal(await bitmap.ownsBitmap(alice, 840000), true)
  assert.equal(await bitmap.ownsBitmap(bob, 840000), false)
  assert.equal(await bitmap.ownsBitmap(alice, 840001), false, 'unclaimed')
  assert.equal(await bitmap.ownsParcel(bob, 3, 840000), true)
  assert.equal((await bitmap.parcelInfo(4, 840000)).claimed, false)
  assert.equal((await bitmap.parcelInfo(99_999, 840000)).exists, false)

  world.transfer(parcel, alice)
  assert.equal(await bitmap.ownsParcel(bob, 3, 840000), false, 'read fresh: the old owner is out at once')
  assert.equal(await bitmap.ownsParcel(alice, 3, 840000), true)
})

test('1,000 players each claim a parcel over the room: every claim checked, every liar caught', async (t) => {
  fresh(t)
  const { mesh } = await import('./doubles/lumamesh.js')
  const N = 1000
  const layout = await bitmap.loadDistrict(840000)
  const parcels = layout.slots.length

  const host = await joinRoom('claims', { nick: 'host', mesh })
  const claims = []
  host.on('claim', (data, from) => claims.push({ ...data, from }))
  const players = []
  for (let i = 0; i < N; i++) {
    const address = world.account(1000 + i).address
    const parcelNumber = i % parcels
    const lying = i % 20 === 0 // 50 players claim a parcel that someone else holds
    if (!lying) world.claimParcel(parcelNumber, 840000 + Math.floor(i / parcels), address)
    else world.claimParcel(parcelNumber, 840000 + Math.floor(i / parcels), world.account(5).address)
    const room = await joinRoom('claims', { nick: 'p' + i, mesh })
    players.push(room)
    await room.emit('claim', { address, parcelNumber, bitmap: 840000 + Math.floor(i / parcels), lying })
  }
  t.after(() => (host.leave(), players.forEach((p) => p.leave())))
  assert.equal(claims.length, N)

  const before = world.reads
  const checked = await Promise.all(claims.map((c) => bitmap.ownsParcel(c.address, c.parcelNumber, c.bitmap)))
  assert.equal(world.reads - before, N, 'one ord read for each claim')
  assert.equal(checked.filter(Boolean).length, 950)
  assert.ok(claims.every((c, i) => checked[i] === !c.lying), 'what a player says over the network decides nothing')
})

test('1,000 claims against a public ord server: most checks are refused, and a refusal is not a "no"', async (t) => {
  fresh(t)
  const N = 1000
  const claims = []
  for (let i = 0; i < N; i++) {
    const address = world.account(1000 + i).address
    world.claimParcel(i % 500, 840000 + Math.floor(i / 500), address)
    claims.push({ address, parcelNumber: i % 500, bitmap: 840000 + Math.floor(i / 500) })
  }
  world.limit = { perMinute: 100 } // about what public ord servers allow

  const results = await Promise.allSettled(claims.map((c) => bitmap.ownsParcel(c.address, c.parcelNumber, c.bitmap)))
  const ok = results.filter((r) => r.status === 'fulfilled')
  const refused = results.filter((r) => r.status === 'rejected')
  assert.equal(ok.length, 100)
  assert.ok(ok.every((r) => r.value === true))
  assert.equal(refused.length, 900)
  assert.ok(refused.every((r) => /429/.test(r.reason.message)), 'thrown, so a game cannot mistake it for "does not own"')
})
