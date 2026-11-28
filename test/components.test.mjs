// The parts of the search boxes that need no browser. `npm run test:e2e` drives the
// elements themselves against live chain data.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBitmapQuery } from '../src/stack/components.js'

test('parseBitmapQuery: districts and parcels, with or without .bitmap', () => {
  const district = { bitmapNumber: 840000, parcelNumber: null, name: '840000.bitmap' }
  for (const text of ['840000', ' 840000.bitmap ', '840000.BITMAP']) assert.deepEqual(parseBitmapQuery(text), district, text)
  const parcel = { bitmapNumber: 840000, parcelNumber: 12, name: '12.840000.bitmap' }
  for (const text of ['12.840000', '12.840000.bitmap']) assert.deepEqual(parseBitmapQuery(text), parcel, text)
  assert.deepEqual(parseBitmapQuery('0'), { bitmapNumber: 0, parcelNumber: null, name: '0.bitmap' })
  assert.equal(parseBitmapQuery('0.5.bitmap').parcelNumber, 0)
})

test('parseBitmapQuery: anything else is not a Bitmap name', () => {
  for (const text of ['', null, 'abc', '840000.btc', '-1', '1.2.3', '012', '12.', '<img src=x>', '1234567890', '8 40000'])
    assert.equal(parseBitmapQuery(text), null, String(text))
})
