import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadRegistry, refToPath } from '../tools/vite-plugin-ordinals.js'
import { ordHosts, DEFAULT_ORD_HOSTS } from '../tools/ord-client.js'

const REGISTRY = path.resolve('inscriptions.json')
const ID = 'a'.repeat(64) + 'i0'

function tempRegistry(t, json) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-reg-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'inscriptions.json')
  fs.writeFileSync(file, JSON.stringify(json))
  return file
}

test('refToPath: ids, sats, sat indexes, paths, and rejects anything else', () => {
  assert.equal(refToPath(ID), `/content/${ID}`)
  assert.equal(refToPath('sat:123'), '/r/sat/123/at/-1/content')
  assert.equal(refToPath('sat:123@0'), '/r/sat/123/at/0/content')
  assert.equal(refToPath('/content/x'), '/content/x')
  assert.throws(() => refToPath('three'), /bad ref/)
  assert.throws(() => refToPath(ID.toUpperCase()), /bad ref/)
})

test('the shipped registry is consistent', () => {
  const { byName } = loadRegistry(REGISTRY) // throws on a bad ref or an unknown name in requires
  const names = Object.keys(byName)
  assert.ok(names.length >= 90)
  for (const mod of Object.values(byName)) {
    assert.ok(['esm', 'script', 'data', 'part'].includes(mod.kind), `${mod.name}: kind ${mod.kind}`)
    assert.ok(['verified', 'listed', 'unverified'].includes(mod.status), `${mod.name}: status ${mod.status}`)
    assert.ok(mod.source, `${mod.name}: no source`)
    for (const dep of mod.requires) assert.equal(byName[dep].kind, 'esm', `${mod.name} requires ${dep}, which cannot be imported`)
  }
  // what the runtime imports by name must be importable
  for (const name of ['three', 'lumamesh', 'bitmap-sdk', 'oodinals-nexus-loader', 'nexus-wallet', '0ns', 'gltf-draco', 'three-mesh-bvh'])
    assert.equal(byName[name]?.kind, 'esm', name)
  for (const name of ['tone', 'phaser', 'p5', 'matter', 'gsap', 'anime', 'scure-btc-signer']) assert.equal(byName[name]?.kind, 'script', name)
})

test('every name the runtime imports is in the registry', () => {
  const { byName } = loadRegistry(REGISTRY, 'r3f')
  const files = ['src/stack', 'src/r3f', 'src/2d', 'src'].flatMap((dir) =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((f) => f.isFile() && /\.jsx?$/.test(f.name))
      .map((f) => path.join(dir, f.name)),
  )
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8')
    for (const [, spec] of source.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"./][^'"]*)['"]/g)) {
      const name = spec.startsWith('ord-url:') ? spec.slice(8) : spec
      assert.ok(byName[name], `${file} imports "${spec}", which is not in inscriptions.json`)
    }
  }
})

test('profile r3f: three means r163 everywhere', () => {
  const plain = loadRegistry(REGISTRY)
  const r3f = loadRegistry(REGISTRY, 'r3f')
  assert.equal(plain.byName.three.version, 'r178')
  assert.equal(r3f.byName.three.version, 'r163')
  assert.equal(r3f.byName.three.path, r3f.byName['three-r163'].path)
  assert.equal(r3f.byPath[r3f.byName.three.path].name, 'three')
  assert.throws(() => loadRegistry(REGISTRY, 'nope'), /no profile/)
})

test('requires and requiresAlso are merged, and unknown names are rejected', (t) => {
  const ok = tempRegistry(t, {
    modules: { a: { ref: ID }, b: { ref: 'sat:5', requires: ['a'], requiresAlso: ['a', 'c'] }, c: { ref: 'sat:6' } },
  })
  assert.deepEqual(loadRegistry(ok).byName.b.requires, ['a', 'c'])
  const bad = tempRegistry(t, { modules: { a: { ref: ID, requires: ['ghost'] } } })
  assert.throws(() => loadRegistry(bad), /requires unknown module "ghost"/)
})

test('a lock pins sat refs to inscription ids and refuses to guess', (t) => {
  const file = tempRegistry(t, { modules: { fixed: { ref: ID }, sdk: { ref: 'sat:5' } } })
  const pinId = 'b'.repeat(64) + 'i0'

  const pinned = loadRegistry(file, undefined, { lock: { sdk: { ref: 'sat:5', id: pinId } } })
  assert.equal(pinned.byName.sdk.path, `/content/${pinId}`)
  assert.equal(pinned.byName.sdk.pinned, pinId)
  assert.equal(pinned.byName.fixed.path, `/content/${ID}`, 'ids are already fixed')

  assert.throws(() => loadRegistry(file, undefined, { lock: {} }), /no pin for "sdk"/)
  // the registry moved to another sat since the lock was written
  assert.throws(() => loadRegistry(file, undefined, { lock: { sdk: { ref: 'sat:9', id: pinId } } }), /no pin for "sdk"/)
  assert.throws(() => loadRegistry(file, undefined, { lock: { sdk: { ref: 'sat:5', id: 'junk' } } }), /no pin for "sdk"/)
})

test('ordHosts: one host, a list, trailing slashes, and the defaults', () => {
  assert.deepEqual(ordHosts('https://a.example/'), ['https://a.example'])
  assert.deepEqual(ordHosts(' https://a.example , https://b.example// '), ['https://a.example', 'https://b.example'])
  assert.deepEqual(ordHosts(['https://c.example']), ['https://c.example'])
  assert.deepEqual(ordHosts(''), DEFAULT_ORD_HOSTS)
  assert.deepEqual(ordHosts(undefined), ordHosts(process.env.ORD_HOST))
})
