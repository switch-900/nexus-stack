// Bitmap layout logic that needs no chain. In Node the on-chain SDK cannot be
// imported, which is exactly the "ord server unreachable" case.

import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { loadDistrict, standInDistrict } from '../src/stack/bitmap.js'
import { buildDistrict } from '../src/stack/district.js'

test('standInDistrict: deterministic, and its parcels tile the square exactly', () => {
  const a = standInDistrict(840000)
  assert.deepEqual(a, standInDistrict(840000))
  assert.notDeepEqual(a.slots, standInDistrict(840001).slots)
  assert.equal(a.standIn, true)

  const taken = new Uint8Array(a.width * a.height)
  for (const s of a.slots)
    for (let y = s.y; y < s.y + s.size; y++)
      for (let x = s.x; x < s.x + s.size; x++) {
        assert.ok(x < a.width && y < a.height, 'parcel inside the district')
        assert.equal(taken[y * a.width + x]++, 0, 'no two parcels overlap')
      }
  assert.ok(taken.every((n) => n === 1), 'no gaps')
  assert.deepEqual(a.slots.map((s) => s.parcelNumber), a.slots.map((_, i) => i))
  assert.equal(a.slots[3].name, '3.840000.bitmap')
})

test('loadDistrict: with no chain it falls back only when allowed, and says so', async (t) => {
  const warn = mock.method(console, 'warn', () => {})
  t.after(() => warn.mock.restore())

  const layout = await loadDistrict(5, { fallback: true })
  assert.equal(layout.standIn, true)
  assert.equal(layout.source, 'stand-in')
  assert.equal(warn.mock.callCount(), 1)

  await assert.rejects(loadDistrict(5, { fallback: false }))
})

test('buildDistrict: one instance per parcel, and the walking helpers agree with the mesh', () => {
  const layout = standInDistrict(7)
  const d = buildDistrict(layout, { cell: 2 })
  assert.ok(d.mesh instanceof THREE.InstancedMesh)
  assert.equal(d.mesh.count, layout.slots.length)
  assert.deepEqual(d.size, { x: layout.width * 2, z: layout.height * 2 })

  const m = new THREE.Matrix4()
  const pos = new THREE.Vector3()
  const scale = new THREE.Vector3()
  for (const i of [0, 5, layout.slots.length - 1]) {
    const top = d.slotTop(i)
    assert.equal(d.slotAt(top.x, top.z), i, 'the centre of a roof is on that parcel')
    assert.equal(d.heightAt(top.x, top.z), top.y)
    d.mesh.getMatrixAt(i, m)
    m.decompose(pos, new THREE.Quaternion(), scale)
    assert.ok(Math.abs(pos.x - top.x) < 1e-6 && Math.abs(pos.z - top.z) < 1e-6, 'the box sits where slotTop says')
    assert.ok(Math.abs(scale.y - top.y) < 1e-6, 'the box is as tall as heightAt says')
  }

  assert.equal(d.slotAt(1e6, 0), -1)
  assert.equal(d.heightAt(-1e6, -1e6), 0, 'ground level off the district')
})

test('buildDistrict: same seed gives the same heights, and paint recolours one parcel', () => {
  const layout = standInDistrict(7)
  const a = buildDistrict(layout)
  const b = buildDistrict(layout)
  assert.deepEqual([...a.mesh.instanceMatrix.array], [...b.mesh.instanceMatrix.array])

  const c = new THREE.Color()
  a.paint(2, 0xff0000)
  a.mesh.getColorAt(2, c)
  assert.equal(c.getHex(), 0xff0000)
  a.mesh.getColorAt(3, c)
  assert.notEqual(c.getHex(), 0xff0000)
})
