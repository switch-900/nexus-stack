import * as sdk from './sdk.js'

/**
 * 0NS names (alice.0ns) for players.
 *
 *   const record = await resolveName('alice')     // null when not registered
 *   record.ownerAddress, record.targetId, record.contentUrl
 *   await nameBelongsTo('alice', address)         // is that address the owner right now?
 *
 * The registry is read from Bitcoin history through the Nexus relay, so the
 * first call takes a few seconds and can fail when the relay is busy or
 * unreachable. Treat a thrown error as "unknown", never as "not registered".
 */

const client = sdk.once(async () => (await sdk.zeroNS()).create0NSClient())

/** The 0NS client itself: search, check, register, update, marketplace, myNames. */
export const zeroNSClient = client

/** { name, sat, ownerAddress, targetId, contentUrl, ... } or null when the name is not registered. */
export async function resolveName(name, options) {
  return (await client()).resolve(name, options)
}

/** True when `name` is registered and its sat is held by `address` now. */
export async function nameBelongsTo(name, address) {
  if (!address) return false
  const record = await resolveName(name)
  return !!record?.ownerAddress && record.ownerAddress === address
}

/** Names the connected wallet owns. Needs connectWallet() first. */
export async function myNames() {
  return (await client()).myNames()
}

/** Registered names containing `query`, best matches first. */
export async function searchNames(query, limit = 8) {
  return (await client()).search(query, { limit })
}
