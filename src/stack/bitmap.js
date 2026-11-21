// Bitmap data: district layouts, claims and ownership. No three.js here, so 2D games can use it too.
// buildDistrict() in district.js turns a layout into a mesh.

import * as sdk from './sdk.js'
import { ord, rng } from './ord.js'

/**
 * Layout of one Bitmap district:
 *   { bitmapNumber, width, height, slots: [{ x, y, size, parcelNumber, name }], source, standIn }
 * One slot per transaction in the block, read from chain through the Bitmap SDK.
 *
 *   claims: true   also marks each slot { claimed, inscriptionId } and sets
 *                  layout.bitmapInscriptionId (slower: it validates every parcel claim)
 *   fallback       what to do when the chain cannot be read. In development a
 *                  made-up layout is returned (layout.standIn === true) so you can
 *                  work offline. Inside an inscription the error is thrown: a game
 *                  must never show an invented district as the real one.
 */
export async function loadDistrict(bitmapNumber, { claims = false, fallback = ord.selfId() === null, ...sdkOptions } = {}) {
  try {
    const { getBitmapMondrian } = await sdk.bitmap()
    const m = await getBitmapMondrian(bitmapNumber, { includeClaims: claims, ...sdkOptions })
    if (!m?.slots?.length) throw new Error('empty layout')
    return {
      bitmapNumber,
      width: m.width,
      height: m.height,
      slots: m.slots,
      source: m.source || 'chain',
      standIn: false,
      ...(claims ? { bitmapClaimed: m.bitmapClaimed, bitmapInscriptionId: m.bitmapInscriptionId } : {}),
    }
  } catch (err) {
    if (!fallback) throw err
    console.warn(`[bitmap] ${bitmapNumber}: using stand-in layout (${err.message})`)
    return standInDistrict(bitmapNumber)
  }
}

/**
 * Is N.bitmap claimed, and who holds it now?
 *   { bitmapNumber, valid, inscriptionId, owner, reason }
 * `owner` is read fresh from ord, not from the SDK's cache, so it is right after a sale.
 */
export async function bitmapInfo(bitmapNumber) {
  const { validateBitmap } = await sdk.bitmap()
  const v = await validateBitmap(bitmapNumber)
  if (!v.valid) return { bitmapNumber, valid: false, inscriptionId: v.inscriptionId ?? null, owner: null, reason: v.reason }
  return { bitmapNumber, valid: true, inscriptionId: v.inscriptionId, owner: await ord.ownerOf(v.inscriptionId), reason: null }
}

/**
 * One parcel (transaction `parcelNumber` of block `bitmapNumber`):
 *   { name, exists, claimed, inscriptionId, owner, reason }
 * `exists` is false when the block has no such transaction.
 */
export async function parcelInfo(parcelNumber, bitmapNumber) {
  const { getParcelData } = await sdk.bitmap()
  const p = await getParcelData(parcelNumber, bitmapNumber)
  const inscriptionId = p.claimed ? (p.id ?? p.inscriptionId ?? null) : null
  return {
    name: `${parcelNumber}.${bitmapNumber}.bitmap`,
    exists: !!p.exists,
    claimed: !!p.claimed,
    inscriptionId,
    owner: inscriptionId ? await ord.ownerOf(inscriptionId) : null,
    reason: p.reason ?? null,
  }
}

/** Does `address` hold N.bitmap right now? Use it to gate a district to its owner. */
export async function ownsBitmap(address, bitmapNumber) {
  if (!address) return false
  const info = await bitmapInfo(bitmapNumber)
  return info.valid && info.owner === address
}

/** Does `address` hold parcel P of N.bitmap right now? */
export async function ownsParcel(address, parcelNumber, bitmapNumber) {
  if (!address) return false
  const info = await parcelInfo(parcelNumber, bitmapNumber)
  return info.claimed && info.owner === address
}

/** Deterministic made-up layout. Not chain data: for offline development only. */
export function standInDistrict(bitmapNumber, side = 28) {
  const rand = rng('district:' + bitmapNumber)
  const taken = new Uint8Array(side * side)
  const slots = []
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      if (taken[y * side + x]) continue
      let size = rand() < 0.06 ? rand.int(4, 7) : rand() < 0.3 ? rand.int(2, 3) : 1
      const fits = (s) => {
        if (x + s > side || y + s > side) return false
        for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) if (taken[(y + j) * side + x + i]) return false
        return true
      }
      while (!fits(size)) size--
      for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) taken[(y + j) * side + x + i] = 1
      slots.push({ x, y, size, parcelNumber: slots.length, name: `${slots.length}.${bitmapNumber}.bitmap` })
    }
  return { bitmapNumber, width: side, height: side, slots, source: 'stand-in', standIn: true }
}
