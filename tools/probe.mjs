// Load every module in inscriptions.json from chain, in a real browser, and
// record what it exports. Writes docs/exports.json, which tools/catalogue.mjs
// turns into docs/EXPORTS.md and docs/INSCRIPTIONS.md.
//
//   npm run probe                    everything, both profiles
//   npm run probe -- rapier tone     only these names
//   npm run probe -- --write         also correct each module's "requires" in inscriptions.json
//
// Each module gets a fresh page, so one module's globals or failure cannot
// colour the next. ES modules are imported through the page's import map,
// classic scripts are added with a <script> tag and the new window globals
// are listed, data inscriptions are fetched and their type recorded.

import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import * as esbuild from 'esbuild'
import { launch, freePort } from './browser.mjs'
import { loadRegistry } from './vite-plugin-ordinals.js'
import { ordGet } from './ord-client.js'
import { checks, before } from './probe-checks.mjs'

const only = process.argv.slice(2).filter((a) => !a.startsWith('-'))
const write = process.argv.includes('--write')
const outFile = path.resolve('docs/exports.json')
const registryFile = path.resolve('inscriptions.json')
const R3F_GROUPS = new Set(['r3f', 'r3f-extra'])
const MAX_KEYS = 400

const esmProbe = (name) => `
  (window.__NEXUS_ORDINALS_ORIGIN__ = location.origin, import(${JSON.stringify(name)})).then((m) => {
    const d = m.default
    const kind = (v) => (typeof v === 'function' ? (/^class\\s/.test(Function.prototype.toString.call(v)) ? 'class' : 'function') : v === null ? 'null' : typeof v)
    const names = Object.keys(m).filter((k) => k !== 'default').sort()
    return {
      exports: names.slice(0, ${MAX_KEYS}),
      total: names.length,
      default: !('default' in m) ? null : d && (typeof d === 'object' || typeof d === 'function')
        ? { type: kind(d), keys: Object.keys(d).sort().slice(0, 120) }
        : { type: kind(d), keys: [] },
    }
  })`

const scriptProbe = (url) => `
  new Promise((resolve, reject) => {
    const before = new Set(Object.getOwnPropertyNames(window))
    const el = document.createElement('script')
    el.src = ${JSON.stringify(url)}
    el.onload = () => resolve({
      globals: Object.getOwnPropertyNames(window).filter((k) => !before.has(k)).sort().slice(0, 60),
    })
    el.onerror = () => reject(new Error('script failed to load'))
    document.head.appendChild(el)
  })`

const headProbe = (url) => `
  fetch(${JSON.stringify(url)}).then(async (r) => ({
    status: r.status,
    type: r.headers.get('content-type'),
    source: r.headers.get('x-ord-source'),
    bytes: (await r.arrayBuffer()).byteLength,
  }))`

/**
 * Bare names a module needs an import map for, read from its source and from
 * every /content or /r module it imports by URL. This is what "requires" must list.
 */
async function scanImports(mod) {
  const bare = new Set()
  const urls = new Set()
  const seen = new Set()
  const walk = async (urlPath) => {
    if (seen.has(urlPath)) return
    seen.add(urlPath)
    const res = await ordGet(urlPath)
    if (res.status !== 200) return
    let paths
    try {
      const out = await esbuild.build({
        stdin: { contents: res.body.toString('utf8'), loader: 'js' },
        bundle: false,
        format: 'esm',
        metafile: true,
        write: false,
        outfile: 'out.js',
        logLevel: 'silent',
      })
      paths = Object.values(out.metafile.outputs)[0].imports.map((i) => i.path)
    } catch {
      return
    }
    for (const p of paths) {
      if (/^\/(content|r)\//.test(p)) (urls.add(p), await walk(p))
      else if (!/^(\/|\.|https?:|blob:|data:)/.test(p)) bare.add(p)
    }
  }
  await walk(mod.path)
  return { imports: [...bare].sort(), urlImports: [...urls].sort() }
}

async function probeProfile(browser, mode, label) {
  const server = await createServer({ mode, logLevel: 'error', server: { port: await freePort(), host: '127.0.0.1', strictPort: true } })
  await server.listen()
  const base = server.resolvedUrls.local[0].replace(/\/$/, '')
  const { byName } = loadRegistry(registryFile, mode === 'r3f' ? 'r3f' : undefined)
  const inProfile = (m) => (label === 'r3f' ? R3F_GROUPS.has(m.group) || m.aliasOf : !R3F_GROUPS.has(m.group))
  const mods = Object.values(byName).filter((m) => inProfile(m) && (!only.length || only.includes(m.name)))
  const results = {}
  const page = await browser.page()

  for (const mod of mods) {
    const row = { path: mod.path, kind: mod.kind }
    const started = Date.now()
    try {
      await page.goto(`${base}/tools/probe.html`)
      // a part is one slice of a compressed stream: only its existence can be checked
      const target = mod.kind === 'part' ? `/r/inscription/${mod.ref}` : mod.path
      Object.assign(row, await page.eval(headProbe(target)))
      if (row.status !== 200) throw new Error(`HTTP ${row.status}`)
      if (before[mod.name]) await page.eval(before[mod.name], { timeoutMs: 120_000 })
      if (mod.kind === 'esm') {
        Object.assign(row, await scanImports(mod))
        Object.assign(row, await page.eval(esmProbe(mod.name), { timeoutMs: 120_000 }))
      } else if (mod.kind === 'script') Object.assign(row, await page.eval(scriptProbe(mod.path), { timeoutMs: 120_000 }))
      const check = checks[label]?.[mod.name]
      if (check) {
        try {
          row.check = { ok: true, result: await page.eval(`(${check})()`, { timeoutMs: 120_000 }) }
        } catch (err) {
          row.check = { ok: false, error: err.message }
        }
      }
      row.ok = true
    } catch (err) {
      row.ok = false
      row.error = err.message
    }
    row.ms = Date.now() - started
    results[mod.name] = row
    const what =
      mod.kind === 'esm'
        ? `${row.total} export(s)${row.default ? ' + default' : ''}`
        : mod.kind === 'script'
          ? `globals: ${row.globals?.join(', ') || 'none'}`
          : mod.kind === 'part'
            ? 'part exists'
            : row.type
    const checked = row.check ? (row.check.ok ? `   check ok: ${JSON.stringify(row.check.result)}` : `   CHECK FAILED: ${row.check.error}`) : ''
    console.log(`  ${row.ok ? 'ok  ' : 'FAIL'} ${mod.name.padEnd(30)} ${row.source ? `[${row.source}] ` : ''}${row.ok ? what : row.error}${checked}`)
  }

  await page.close()
  await server.close()
  return results
}

const browser = await launch()
const previous = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { profiles: {} }
const out = { probedAt: new Date().toISOString(), profiles: { ...previous.profiles } }
let failed = 0
try {
  for (const [mode, label] of [
    ['stack', 'default'],
    ['r3f', 'r3f'],
  ]) {
    console.log(`\n${label} profile`)
    const results = await probeProfile(browser, mode, label)
    // a partial run (names on the command line) updates only what it probed
    out.profiles[label] = { ...(only.length ? previous.profiles?.[label] : {}), ...results }
    failed += Object.values(results).filter((r) => !r.ok || r.check?.ok === false).length
  }
} finally {
  await browser.close()
}

// "requires" drives the import map a build keeps. Dev maps every name, so a wrong
// list only breaks after inscribing: compare it with what each module really imports.
const registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'))
let drift = 0
console.log('')
for (const [name, entry] of Object.entries(registry.modules)) {
  const row = out.profiles.default?.[name] || out.profiles.r3f?.[name]
  if (!row?.imports) continue
  const have = [...(entry.requires || [])].sort()
  // requiresAlso: names a module loads in ways a scan cannot see (code fetched and imported at run time)
  if (have.join() === row.imports.join()) continue
  drift++
  const unknown = row.imports.filter((n) => !registry.modules[n])
  console.log(
    `  requires  ${name}: registry [${have.join(', ')}], module imports [${row.imports.join(', ')}]${unknown.length ? `   NOT IN REGISTRY: ${unknown.join(', ')}` : ''}`,
  )
  if (write && !unknown.length) {
    if (row.imports.length) entry.requires = row.imports
    else delete entry.requires
  }
}
if (drift && write) fs.writeFileSync(registryFile, JSON.stringify(registry, null, 2) + '\n')
if (drift) console.log(write ? `  ${drift} requires list(s) corrected in inscriptions.json.` : `  ${drift} requires list(s) differ: run "npm run probe -- --write".`)

fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, JSON.stringify(out, null, 2) + '\n')
console.log(`\nWrote ${path.relative(process.cwd(), outFile)}. ${failed ? failed + ' module(s) failed to load or failed their check.' : 'Everything loaded.'}`)
process.exit(failed || (drift && !write) ? 1 : 0)
