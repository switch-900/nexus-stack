// Check every module in inscriptions.json against an ord server.
//
//   npm run verify                 resolve every module, check its content type
//   npm run verify -- --write      also record status: "verified" in inscriptions.json
//   npm run pin                    write inscriptions.lock.json: the inscription id and
//                                  sha256 every sat: ref points at right now
//   npm run pin -- --check         fail if a sat has moved since the lock was written
//
// ORD_HOST picks the server (see tools/ord-client.js for the defaults).

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { loadRegistry } from './vite-plugin-ordinals.js'
import { ordGet, ordJson, ordHosts } from './ord-client.js'

const args = new Set(process.argv.slice(2))
const registryFile = path.resolve(process.env.ORD_REGISTRY || 'inscriptions.json')
const lockFile = path.resolve('inscriptions.lock.json')
const { byName } = loadRegistry(registryFile)

/** Does this content type suit the way the registry says the module is loaded? */
function typeFits(kind, type) {
  if (kind === 'data' || kind === 'part') return true
  return /javascript|ecmascript/.test(type) || (kind === 'esm' && /text\/plain|octet-stream/.test(type))
}

/** sat:<n>[@<i>] -> the inscription id it points at now; an id -> itself. */
async function resolveRef(ref) {
  if (!ref.startsWith('sat:')) return ref
  const [sat, index = '-1'] = ref.slice(4).split('@')
  const { id } = await ordJson(`/r/sat/${sat}/at/${index}`)
  if (!id) throw new Error('no inscription on sat')
  return id
}

async function each(mods, limit, fn) {
  const out = new Array(mods.length)
  let next = 0
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < mods.length) {
        const i = next++
        out[i] = await fn(mods[i])
      }
    }),
  )
  return out
}

const mods = Object.values(byName)
console.log(`ord servers: ${ordHosts().join(', ')}\n`)

if (args.has('--pin') || args.has('--check')) {
  const sats = mods.filter((m) => m.ref.startsWith('sat:'))
  const old = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, 'utf8')).modules || {} : {}
  const modules = {}
  let moved = 0
  let failed = 0
  const rows = await each(sats, 6, async (mod) => {
    try {
      const id = await resolveRef(mod.ref)
      const content = await ordGet(`/content/${id}`)
      if (content.status !== 200) throw new Error(`content ${content.status || content.error}`)
      return { mod, id, sha256: crypto.createHash('sha256').update(content.body).digest('hex'), bytes: content.body.length }
    } catch (err) {
      return { mod, error: err.message }
    }
  })
  for (const { mod, id, sha256, bytes, error } of rows) {
    if (error) {
      failed++
      console.log(`FAIL  ${mod.name.padEnd(24)} ${mod.ref}  (${error})`)
      if (old[mod.name]) modules[mod.name] = old[mod.name]
      continue
    }
    const was = old[mod.name]
    const changed = was && was.ref === mod.ref && was.id !== id
    if (changed) moved++
    console.log(`${changed ? 'MOVED' : was?.id === id ? 'same ' : 'new  '} ${mod.name.padEnd(24)} ${mod.ref} -> ${id}${changed ? `   (was ${was.id})` : ''}`)
    modules[mod.name] = { ref: mod.ref, id, sha256, bytes }
  }
  if (args.has('--check')) {
    console.log(moved || failed ? `\n${moved} sat(s) moved, ${failed} failed. Review the new inscriptions, then \`npm run pin\`.` : '\nLock is current.')
    process.exit(moved || failed ? 1 : 0)
  }
  fs.writeFileSync(
    lockFile,
    JSON.stringify(
      {
        $comment:
          'Written by `npm run pin`. The inscription each sat: ref pointed at when it ran. `ORD_PIN=1 npm run build` builds against these ids instead of the sat, so the build can never change. Modules an SDK imports internally by sat are not covered.',
        pinnedAt: new Date().toISOString(),
        modules,
      },
      null,
      2,
    ) + '\n',
  )
  console.log(`\nWrote ${path.basename(lockFile)}: ${Object.keys(modules).length} sat module(s)${moved ? `, ${moved} moved since the last pin` : ''}.`)
  process.exit(failed ? 1 : 0)
}

const rows = await each(mods, 8, async (mod) => {
  try {
    const id = await resolveRef(mod.ref)
    const info = await ordJson(`/r/inscription/${id}`)
    return { mod, id, type: info.content_type || '?', length: info.content_length }
  } catch (err) {
    return { mod, error: err.message }
  }
})

let bad = 0
const verified = new Set()
for (const { mod, id, type, length, error } of rows) {
  if (error) {
    bad++
    console.log(`FAIL ${mod.name.padEnd(24)} ${mod.path}  (${error})`)
    continue
  }
  const ok = typeFits(mod.kind, type)
  if (ok) verified.add(mod.name)
  else bad++
  console.log(
    `${ok ? 'ok  ' : 'TYPE'} ${mod.name.padEnd(24)} ${String(Math.round(length / 1024) + ' KB').padStart(8)}  ${type}${mod.ref.startsWith('sat:') ? `  -> ${id}` : ''}${ok ? '' : `   (kind "${mod.kind}" expects JavaScript)`}`,
  )
}

if (args.has('--write')) {
  const json = JSON.parse(fs.readFileSync(registryFile, 'utf8'))
  let changed = 0
  for (const [name, entry] of Object.entries(json.modules))
    if (verified.has(name) && entry.status !== 'verified') {
      entry.status = 'verified'
      changed++
    }
  if (changed) fs.writeFileSync(registryFile, JSON.stringify(json, null, 2) + '\n')
  console.log(`\n${changed} status(es) set to "verified" in ${path.basename(registryFile)}.`)
}

console.log(bad ? `\n${bad} module(s) need a look.` : '\nAll modules resolve.')
process.exit(bad ? 1 : 0)
