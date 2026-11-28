// Stand-in for the Bitmap SDK: the calls src/stack/bitmap.js makes. The layout
// is the stack's own made-up district, with claims taken from the lab world.
import { world } from './world.js'
import { standInDistrict } from '../../src/stack/bitmap.js'

export const VERSION = 'sim'
export async function getBitmapMondrian(number, { includeClaims = false } = {}) {
  const layout = standInDistrict(number)
  const entry = world.bitmaps.get(number)
  const slots = includeClaims
    ? layout.slots.map((s) => ({ ...s, claimed: !!entry?.parcels.has(s.parcelNumber), inscriptionId: entry?.parcels.get(s.parcelNumber) ?? null }))
    : layout.slots
  return { width: layout.width, height: layout.height, slots, source: 'lab world', bitmapClaimed: !!entry?.inscriptionId, bitmapInscriptionId: entry?.inscriptionId ?? null }
}
export async function validateBitmap(number) {
  const id = world.bitmaps.get(number)?.inscriptionId
  return id ? { valid: true, inscriptionId: id } : { valid: false, inscriptionId: null, reason: 'unclaimed' }
}
export async function getParcelData(parcelNumber, number) {
  const exists = parcelNumber >= 0 && parcelNumber < standInDistrict(number).slots.length
  const id = world.bitmaps.get(number)?.parcels.get(parcelNumber)
  return { exists, claimed: !!id, id: id ?? null, reason: !exists ? 'no such transaction' : id ? null : 'unclaimed' }
}
