// vite-plugin-ordinals
//
// One plugin, driven by inscriptions.json:
//   dev      bare imports resolve to the same /content and /r/sat URLs the
//            inscription will use; a middleware answers them from a disk cache,
//            your ord server, a local file override, or an npm fallback.
//   build    registry modules stay external, the app is inlined into one HTML
//            file, the import map is pruned to what inscribed modules need,
//            and a size / fee / safety report is printed.
//   preview  serves the built file behind the same ord middleware, so the
//            exact bytes you will inscribe run against live chain data.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { ordGet, ordHosts } from './ord-client.js'

const ID_RE = /^[0-9a-f]{64}i\d+$/
const URL_PREFIX = 'ord-url:'

/** inscription id | sat:<n> | sat:<n>@<i> | /absolute/path  ->  URL path */
export function refToPath(ref) {
  if (ref.startsWith('/')) return ref
  if (ref.startsWith('sat:')) {
    const [sat, index = '-1'] = ref.slice(4).split('@')
    return `/r/sat/${sat}/at/${index}/content`
  }
  if (!ID_RE.test(ref)) throw new Error(`inscriptions.json: bad ref "${ref}"`)
  return `/content/${ref}`
}

export function readLock(file) {
  if (!fs.existsSync(file)) throw new Error(`${path.basename(file)} not found: run "npm run pin" first`)
  return JSON.parse(fs.readFileSync(file, 'utf8')).modules || {}
}

export function loadRegistry(file, profileName, { lock = null } = {}) {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'))
  const raw = json.modules
  const byName = {}
  const byPath = {}
  for (const [name, entry] of Object.entries(raw)) {
    const mod = { name, requires: [], kind: 'esm', ...entry, path: refToPath(entry.ref) }
    mod.requires = [...new Set([...mod.requires, ...(entry.requiresAlso || [])])]
    if (lock && entry.ref.startsWith('sat:')) {
      const pin = lock[name]
      if (pin?.ref !== entry.ref || !ID_RE.test(pin.id || ''))
        throw new Error(`inscriptions.lock.json has no pin for "${name}" (${entry.ref}): run "npm run pin"`)
      mod.pinned = pin.id
      mod.path = `/content/${pin.id}`
    }
    byName[name] = mod
    byPath[mod.path] ??= mod // first name wins when two names share an inscription
  }
  // a profile swaps which inscription a name means (r3f: three -> r163) and
  // names the groups whose members import each other by bare name
  let profile = null
  if (profileName) {
    profile = json.profiles?.[profileName]
    if (!profile) throw new Error(`inscriptions.json: no profile "${profileName}"`)
    for (const [name, target] of Object.entries(profile.alias || {})) {
      if (!byName[target]) throw new Error(`inscriptions.json: profile alias ${name} -> unknown "${target}"`)
      byName[name] = { ...byName[target], name, aliasOf: target }
      byPath[byName[name].path] = byName[name]
    }
  }
  for (const mod of Object.values(byName))
    for (const dep of mod.requires)
      if (!byName[dep]) throw new Error(`inscriptions.json: "${mod.name}" requires unknown module "${dep}"`)
  return { byName, byPath, profile }
}

const isOrdPath = (p) => p.startsWith('/content/') || p.startsWith('/r/')
const kb = (n) => (n / 1024).toFixed(1) + ' KB'

export default function ordinals(options = {}) {
  const opt = {
    registry: process.env.ORD_REGISTRY || 'inscriptions.json',
    host: undefined, // one URL or a list; unset = ORD_HOST, then the defaults in ord-client.js
    cacheDir: '.ord-cache',
    lockFile: 'inscriptions.lock.json',
    // true: sat: refs are built as the fixed inscription ids recorded by `npm run pin`
    pin: process.env.ORD_PIN === '1',
    offline: process.env.ORD_OFFLINE === '1',
    budget: 390_000, // bytes after brotli; above ~390 KB a reveal tx is non-standard
    feeRates: [1, 5, 20], // sat/vB shown in the report
    timeoutMs: 15_000,
    shareMs: 4000, // how long one chain answer is reused; a new block shows at most this late in dev
    module: { entry: 'src/module.js', fileName: 'module.js' },
    // the profile from inscriptions.json your game uses: undefined (plain three.js) or 'r3f'
    profile: undefined,
    // modes the tools use to ask for a profile, whatever the game uses
    modes: { stack: {}, r3f: { profile: 'r3f' }, module: {} },
    // src/config.js ships with this name; the build says so until it is changed
    starterName: 'my-nexus-game',
    // What ord sends with every inscription (ord's src/subcommand/server/r.rs). Preview
    // sends it with every built page, so whatever the policy would refuse on chain is
    // refused here first. ORD_CSP=0 turns it off.
    csp:
      process.env.ORD_CSP === '0'
        ? []
        : [
            "default-src 'self' 'unsafe-eval' 'unsafe-inline' data: blob:",
            "default-src *:*/content/ *:*/blockheight *:*/blockhash *:*/blockhash/ *:*/blocktime *:*/r/ 'unsafe-eval' 'unsafe-inline' data: blob:",
          ],
    ...options,
  }

  let root = process.cwd()
  let reg
  let isBuild = false
  let isModuleBuild = false
  let outDir = 'dist'
  let htmlName = 'index.html'
  let profile
  let logger = console
  const npmCache = new Map()

  const importMap = (names) => {
    const imports = {}
    for (const n of names) imports[n] = reg.byName[n].path
    return JSON.stringify({ imports })
  }

  // ------------------------------------------------------------- ord server

  // ORD_HOST wins over the config so one shell variable redirects every tool
  const hosts = ordHosts(process.env.ORD_HOST || opt.host)
  const fromUpstream = (urlPath) => ordGet(urlPath, { hosts, timeoutMs: opt.timeoutMs })

  async function fromNpm(mod) {
    if (npmCache.has(mod.name)) return npmCache.get(mod.name)
    let resolved
    try {
      resolved = createRequire(path.join(root, 'package.json')).resolve(mod.npm)
    } catch {
      return null
    }
    const esbuild = await import('esbuild')
    const spec = JSON.stringify(mod.npm)
    // CommonJS packages (react) have no static exports for `export *` to see,
    // so list them by loading the package once in Node.
    let names = []
    try {
      const ns = await import(pathToFileURL(resolved).href)
      const d = ns.default && typeof ns.default === 'object' ? ns.default : {}
      names = [...new Set([...Object.keys(ns), ...Object.keys(d)])].filter((k) => /^[A-Za-z_$][\w$]*$/.test(k) && k !== 'default')
    } catch {}
    const contents = names.length
      ? `import * as ns from ${spec}; const d = ns.default ?? ns; export default d;\n` +
        names.map((k) => `export const ${k} = ns[${JSON.stringify(k)}] ?? d[${JSON.stringify(k)}];`).join('\n')
      : `export * from ${spec}; import * as ns from ${spec}; export default ns.default ?? ns`
    const out = await esbuild.build({
      stdin: { contents, resolveDir: root },
      define: { 'process.env.NODE_ENV': '"development"' },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      write: false,
      logLevel: 'silent',
      // keep other registry modules bare so the import map shares one instance
      plugins: [
        {
          name: 'registry-externals',
          setup(build) {
            // stand-ins only run when ord is unreachable, so only names that have their own
            // stand-in can stay external; everything else is bundled from node_modules
            build.onResolve({ filter: /.*/ }, (args) => {
              if (args.path.startsWith('ord-esm:')) return { path: args.path.slice(8), namespace: 'ord-esm' }
              if (args.path === mod.npm || !reg.byName[args.path]?.npm) return null
              // CommonJS code calling require("react") cannot reach an external ES module directly
              if (args.kind === 'require-call') return { path: args.path, namespace: 'ord-cjs' }
              return { path: args.path, external: true }
            })
            build.onLoad({ filter: /.*/, namespace: 'ord-cjs' }, (args) => ({
              contents: `module.exports = require(${JSON.stringify('ord-esm:' + args.path)}).default`,
            }))
            build.onLoad({ filter: /.*/, namespace: 'ord-esm' }, (args) => ({
              contents: `import * as m from ${JSON.stringify(args.path)}; export default m.default ?? m`,
            }))
          },
        },
      ],
    })
    const body = Buffer.from(out.outputFiles[0].contents)
    npmCache.set(mod.name, body)
    return body
  }

  // /r/block/<height> is the whole raw block, megabytes of it, and a district asks for it on
  // every load. Six blocks down it will not change, so it can be cached like content.
  // The tip only grows: it is asked for once, and again only for a height near it.
  let tip = 0
  let tipAt = 0
  async function settledBlock(urlPath) {
    const m = /^\/r\/(?:block|blockhash)\/(\d{1,9}|[0-9a-f]{64})$/.exec(urlPath)
    if (!m) return false
    if (m[1].length === 64) return true // asked for by hash
    const height = Number(m[1])
    if (height > tip - 6 && !opt.offline && Date.now() - tipAt > 60_000) {
      tipAt = Date.now()
      const out = await fromUpstream('/r/blockheight')
      if (out.status === 200) tip = Number(out.body.toString()) || tip
    }
    return height <= tip - 6
  }

  /** Answer one /content or /r request. Returns {status, type, body, from}. */
  async function answer(urlPath) {
    const mod = reg.byPath[urlPath]

    // 1. local override: test an SDK build before it is inscribed
    if (mod?.local) {
      const file = path.resolve(root, mod.local)
      if (fs.existsSync(file)) return { status: 200, type: 'text/javascript', body: fs.readFileSync(file), from: 'local' }
      logger.warn(`[ord] ${mod.name}: local override ${mod.local} not found, falling through`)
    }

    // 2. disk cache. Inscription content is immutable, and so is a buried block: cache both forever.
    const immutable = /^\/content\/[0-9a-f]{64}i\d+$/.test(urlPath) || (await settledBlock(urlPath))
    const cacheFile = path.resolve(root, opt.cacheDir, crypto.createHash('sha1').update(urlPath).digest('hex'))
    if (immutable && fs.existsSync(cacheFile)) {
      const meta = JSON.parse(fs.readFileSync(cacheFile + '.json', 'utf8'))
      return { status: 200, type: meta.type, body: fs.readFileSync(cacheFile), from: 'cache' }
    }

    // 3. the ord server
    let upstream = { status: 0, error: 'offline mode' }
    if (!opt.offline) {
      upstream = await fromUpstream(urlPath)
      if (upstream.status === 200) {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
        fs.writeFileSync(cacheFile, upstream.body)
        fs.writeFileSync(cacheFile + '.json', JSON.stringify({ path: urlPath, type: upstream.type }))
        return { ...upstream, from: 'ord' }
      }
    }

    // 4. sat pointers change, so they are only served from cache when ord is unreachable
    //    or still refusing after the retries (429, or the 403 a spent rate limit gets)
    const refused = upstream.status === 429 || upstream.status === 403
    if (!immutable && (upstream.status === 0 || refused) && fs.existsSync(cacheFile)) {
      const meta = JSON.parse(fs.readFileSync(cacheFile + '.json', 'utf8'))
      return { status: 200, type: meta.type, body: fs.readFileSync(cacheFile), from: refused ? 'stale cache (ord is rate limiting)' : 'stale cache' }
    }

    // 5. npm stand-in, only when ord could not be reached at all
    if (mod?.npm && upstream.status === 0) {
      const body = await fromNpm(mod)
      if (body) return { status: 200, type: 'text/javascript', body, from: 'npm stand-in' }
    }

    return {
      status: upstream.status || 502,
      type: 'application/json',
      body: Buffer.from(JSON.stringify({ error: upstream.error || `ord answered ${upstream.status}`, path: urlPath })),
      from: 'error',
    }
  }

  // Answers are shared for a few seconds and between requests in flight. An SDK asks for
  // the same path many times over, and public ord servers allow about 100 requests a minute.
  const recent = new Map()
  function answerOnce(urlPath) {
    const hit = recent.get(urlPath)
    if (hit && Date.now() - hit.at < opt.shareMs) return hit.out
    if (recent.size > 500) recent.clear()
    const out = answer(urlPath)
    recent.set(urlPath, { at: Date.now(), out })
    const forget = () => recent.get(urlPath)?.out === out && recent.delete(urlPath)
    out.then((o) => o.status !== 200 && forget(), forget)
    return out
  }

  function middleware() {
    const seen = new Set()
    return async (req, res, next) => {
      const urlPath = (req.url || '').split('?')[0]
      if (!isOrdPath(urlPath)) return next()
      try {
        const out = await answerOnce(urlPath)
        if (out.from !== 'ord' && out.from !== 'cache' && !seen.has(urlPath + out.from)) {
          seen.add(urlPath + out.from)
          const name = reg.byPath[urlPath]?.name
          const text = `[ord] ${name ? name + ' ' : ''}${urlPath} <- ${out.from}`
          if (out.from === 'error') logger.error(`${text} (${out.status})`)
          else logger.warn(text)
        }
        res.statusCode = out.status
        res.setHeader('content-type', out.type)
        res.setHeader('x-ord-source', out.from)
        res.setHeader('cache-control', 'no-store')
        res.end(out.body)
      } catch (err) {
        next(err)
      }
    }
  }

  // ---------------------------------------------------------------- report

  function lint(code) {
    const issues = []
    const urls = new Set()
    for (const m of code.matchAll(/https?:\/\/[^\s"'`<>)\\]+/g)) {
      if (/^https?:\/\/(www\.)?w3\.org\//.test(m[0])) continue // xmlns constants
      urls.add(m[0])
    }
    if (urls.size)
      issues.push(`absolute URLs in the bundle (inscription CSP blocks outside requests): ${[...urls].slice(0, 6).join(', ')}`)
    if (/new\s+WebSocket\s*\(/.test(code)) issues.push('WebSocket is used: blocked inside inscriptions, use Lumamesh (WebRTC)')
    if (/\b(localStorage|sessionStorage)\b/.test(code))
      issues.push('localStorage/sessionStorage is used: throws inside sandboxed marketplace previews, wrap in try/catch')
    return issues
  }

  async function report(html, deps, importMapNames) {
    // what every sat: dependency pointed at when this build ran, for the manifest
    const resolved = {}
    await Promise.all(
      deps
        .filter((d) => d.ref.startsWith('sat:') && !d.pinned)
        .map(async (d) => {
          const out = await ordGet(d.path.replace(/\/content$/, ''), { hosts, timeoutMs: opt.timeoutMs })
          try {
            if (out.status === 200) resolved[d.name] = JSON.parse(out.body.toString('utf8')).id
          } catch {}
        }),
    )

    const raw = Buffer.byteLength(html)
    const br = zlib.brotliCompressSync(html, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw },
    })
    const gz = zlib.gzipSync(html, { level: 9 })
    const out = path.resolve(root, outDir)
    const name = isModuleBuild ? opt.module.fileName : htmlName
    fs.writeFileSync(path.join(out, name + '.br'), br)
    fs.writeFileSync(
      path.join(out, name.replace(/\.\w+$/, '') + '.manifest.json'),
      JSON.stringify(
        {
          file: name,
          sha256: crypto.createHash('sha256').update(html).digest('hex'),
          bytes: { raw, gzip: gz.length, brotli: br.length },
          contentType: isModuleBuild ? 'text/javascript' : 'text/html;charset=utf-8',
          dependencies: deps.map((d) => ({
            name: d.name,
            ref: d.ref,
            path: d.path,
            version: d.version,
            status: d.status,
            ...(d.pinned ? { pinned: d.pinned } : resolved[d.name] ? { resolvedAtBuild: resolved[d.name] } : {}),
          })),
          importMap: importMapNames,
          builtAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    )

    // reveal tx: content sits in the witness, so 4 bytes of content = 1 vB.
    // +0.6% for 520-byte push opcodes, +~150 vB for the rest of the tx.
    const vb = (bytes) => Math.ceil((bytes * 1.006) / 4) + 150
    const lines = ['', `  ${name}`]
    lines.push(`    raw     ${kb(raw).padStart(10)}   ~${vb(raw)} vB`)
    lines.push(`    gzip    ${kb(gz.length).padStart(10)}`)
    lines.push(`    brotli  ${kb(br.length).padStart(10)}   ~${vb(br.length)} vB   <- inscribe ${name}.br with content-encoding: br`)
    lines.push(`    fee     ${opt.feeRates.map((r) => `${(vb(br.length) * r).toLocaleString('en-GB')} sats @ ${r} sat/vB`).join('   ')}`)
    lines.push(`    recursive modules (${deps.length}):`)
    for (const d of deps) lines.push(`      ${d.name.padEnd(24)} ${d.path}${d.pinned ? '   [pinned]' : ''}${d.status !== 'verified' ? `   [${d.status || 'unverified'}]` : ''}`)
    if (importMapNames.length) lines.push(`    import map kept for: ${importMapNames.join(', ')}`)
    const issues = lint(html)
    if (!isModuleBuild && html.includes(opt.starterName))
      issues.push(`the game is still called "${opt.starterName}": change it in src/config.js, or its players share rooms with every other unrenamed game`)
    for (const i of issues) lines.push(`    ! ${i}`)
    const floating = deps.filter((d) => d.ref.startsWith('sat:') && !d.pinned)
    if (floating.length)
      lines.push(
        `    note: ${floating.map((d) => d.name).join(', ')} load the newest inscription on their sat, so a reinscription changes this build.
` +
          '          For a build that can never change: npm run pin, then ORD_PIN=1 npm run build.',
      )
    logger.info(lines.join('\n') + '\n')
    if (br.length > opt.budget) throw new Error(`[ord] ${name} is ${kb(br.length)} after brotli, over the ${kb(opt.budget)} budget`)
  }

  // ---------------------------------------------------------------- plugin

  let used = [] // registry modules the bundle imports
  let mapNames = [] // modules that must stay in the import map
  let finalCode = ''

  return {
    name: 'ordinals',
    enforce: 'pre',

    config(config, env) {
      // the real path: Vite's HTML handling breaks when a Windows drive letter's case differs from the disk's
      root = fs.realpathSync.native(path.resolve(config.root || process.cwd()))
      profile = opt.modes[env.mode] ? opt.modes[env.mode].profile : opt.profile
      reg = loadRegistry(path.resolve(root, opt.registry), profile, {
        lock: opt.pin ? readLock(path.resolve(root, opt.lockFile)) : null,
      })
      isBuild = env.command === 'build'
      isModuleBuild = isBuild && env.mode === 'module'
      return {
        root,
        base: './',
        // the app has no npm runtime dependencies by design: everything comes from chain
        optimizeDeps: { noDiscovery: true, include: [] },
        // JSX compiles to react/jsx-runtime, which is a registry module in dev and build alike
        esbuild: { jsx: 'automatic', jsxDev: false },
        build: {
          target: 'es2022',
          modulePreload: false,
          cssCodeSplit: false,
          assetsInlineLimit: Number.MAX_SAFE_INTEGER,
          reportCompressedSize: false,
          ...(isModuleBuild
            ? { lib: { entry: path.resolve(root, opt.module.entry), formats: ['es'], fileName: () => opt.module.fileName } }
            : {}),
          emptyOutDir: false, // index.html and module.js share dist/
          rollupOptions: {
            // registry names are turned into chain paths by resolveId below
            external: isOrdPath,
            // "/content/..." looks like a filesystem path to rollup; keep it verbatim
            makeAbsoluteExternalsRelative: false,
            output: { inlineDynamicImports: true },
          },
        },
      }
    },

    configResolved(config) {
      outDir = config.build.outDir
      logger = config.logger
    },

    resolveId(source) {
      // import url from 'ord-url:tone'  ->  the chain path of a registry entry, as a string.
      // For classic scripts, fonts and pages: anything loaded by URL instead of imported.
      if (source.startsWith(URL_PREFIX)) {
        const name = source.slice(URL_PREFIX.length)
        if (!reg.byName[name]) this.error(`${source}: "${name}" is not in ${opt.registry}`)
        return '\0' + source
      }
      const mod = reg.byName[source]
      if (mod) {
        if (mod.kind === 'script')
          this.warn(`"${source}" is a classic script. Load it with libs.script('${mod.path}', '<global>') or a <script src> tag, not import.`)
        else if (mod.kind !== 'esm') this.warn(`"${source}" is ${mod.kind}, not a module: use its URL ${mod.path} instead of importing it.`)
        return { id: mod.path, external: isBuild }
      }
      if (isOrdPath(source)) return { id: source, external: isBuild }
      return null
    },

    // dev: never let Vite try to transform chain content
    load(id) {
      if (id.startsWith('\0' + URL_PREFIX)) return `export default ${JSON.stringify(reg.byName[id.slice(1 + URL_PREFIX.length)].path)}`
      if (!isBuild && isOrdPath(id)) return 'export {}'
      return null
    },

    configureServer(server) {
      server.middlewares.use(middleware())
      if (profile) logger.info(`\n  [ord] ${profile} profile\n`)
    },
    configurePreviewServer(server) {
      if (opt.csp.length)
        server.middlewares.use((req, res, next) => {
          if (/\.html$/.test((req.url || '').split('?')[0])) res.setHeader('content-security-policy', opt.csp)
          next()
        })
      server.middlewares.use(middleware())
    },

    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        // dev gets the whole registry; build is pruned in generateBundle
        const names = Object.keys(reg.byName).filter((n) => reg.byName[n].kind === 'esm')
        return [{ tag: 'script', attrs: { type: 'importmap' }, children: importMap(names), injectTo: 'head-prepend' }]
      },
    },

    generateBundle: {
      order: 'post',
      async handler(_, bundle) {
        const chunks = Object.values(bundle).filter((f) => f.type === 'chunk')
        const paths = new Set(chunks.flatMap((c) => [...c.imports, ...c.dynamicImports]))
        used = [...paths].map((p) => reg.byPath[p] || { name: p, ref: p, path: p, requires: [], status: 'direct path' })

        // inscribed modules import each other by bare name ("three"), which only
        // an import map can resolve. Keep exactly those names.
        const need = new Set()
        const walk = (mod) => mod.requires.forEach((dep) => !need.has(dep) && (need.add(dep), walk(reg.byName[dep])))
        used.forEach(walk)
        // optional: a profile can keep whole groups mapped (importMapGroups), for pages that
        // import modules the build cannot see, such as code typed into a console
        const groups = reg.profile?.importMapGroups || []
        if (used.some((u) => groups.includes(u.group) || u.aliasOf)) {
          for (const mod of Object.values(reg.byName)) if (groups.includes(mod.group)) need.add(mod.name)
          for (const name of Object.keys(reg.profile.alias || {})) need.add(name)
        }
        mapNames = [...need]

        if (isModuleBuild) {
          if (mapNames.length)
            this.warn(`module build depends on bare imports (${mapNames.join(', ')}); the page that loads it must provide an import map`)
          // Vite leaves ES library builds unminified; every byte costs sats here
          const esbuild = await import('esbuild')
          chunks[0].code = (await esbuild.transform(chunks[0].code, { minify: true, format: 'esm', target: 'es2022' })).code
          finalCode = chunks[0].code
          return
        }

        const htmlAsset = Object.values(bundle).find((f) => f.type === 'asset' && f.fileName.endsWith('.html'))
        if (!htmlAsset) return
        htmlName = htmlAsset.fileName
        let html = String(htmlAsset.source)

        html = html.replace(/<script type="importmap"[^>]*>[\s\S]*?<\/script>\s*/, () =>
          mapNames.length ? `<script type="importmap">${importMap(mapNames)}</script>\n` : '',
        )

        for (const file of Object.values(bundle)) {
          const escaped = file.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          if (file.type === 'chunk') {
            const tag = new RegExp(`<script[^>]*src="[^"]*${escaped}"[^>]*></script>`)
            const code = file.code.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--').trim()
            html = html.replace(tag, () => `<script type="module">${code}</script>`)
            delete bundle[file.fileName]
          } else if (file.fileName.endsWith('.css')) {
            const tag = new RegExp(`<link[^>]*href="[^"]*${escaped}"[^>]*>`)
            html = html.replace(tag, () => `<style>${String(file.source).trim()}</style>`)
            delete bundle[file.fileName]
          }
        }

        const left = Object.keys(bundle).filter((f) => f !== htmlAsset.fileName)
        if (left.length) this.warn(`not inlined, will be missing on chain: ${left.join(', ')}`)
        htmlAsset.source = html
        finalCode = html
      },
    },

    async closeBundle() {
      if (!isBuild || !finalCode) return
      // modules reached by URL (ord-url:, script tags, fetch) are dependencies too
      const listed = new Set(used.map((u) => u.path))
      for (const mod of Object.values(reg.byPath))
        if (!listed.has(mod.path) && finalCode.includes(mod.path)) (listed.add(mod.path), used.push(mod))
      await report(finalCode, used, mapNames)
    },
  }
}
