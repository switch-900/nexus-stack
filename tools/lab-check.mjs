// npm run lab:check
// Opens the stress lab in headless Chrome and prints what it measured: first the
// dev server at four settings, then the built single page (dist-lab/lab.html)
// behind the preview server. It fails if a page errors, does not draw its
// players, or the wallet and market steps did not happen.
//
// With no chain to read, run it as ORD_OFFLINE=1 npm run lab:check: three.js and
// Rapier then come from npm. The built page is still checked, but only its plain
// WebGL setting, because its WebGPU renderer and Rapier exist only on chain.
//
// Frame rates from a machine with no GPU (CI, a container) say nothing about a
// real device: open `npm run lab` on the device you care about for those.

import { createServer, build, preview } from 'vite'
import { launch, freePort } from './browser.mjs'

const configFile = 'vite.lab.config.js'
const offline = process.env.ORD_OFFLINE === '1'
const browser = await launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1280,720'] })

async function check(label, url) {
  const page = await browser.page()
  await page.goto(url)
  let stats = null
  for (let i = 0; i < 90 && !(stats?.ready && stats.shown >= 100 && stats.drawCalls && i > 8); i++) {
    await new Promise((r) => setTimeout(r, 1000))
    stats = await page.eval('window.__lab || null').catch((e) => ({ error: String(e) }))
  }
  console.log(label, JSON.stringify(stats))
  // offline, the on-chain Rapier is asked for first and refused: that is the fallback working
  const errors = (page.errors || []).filter((e) => !e.includes('favicon') && !(offline && /502 .*\/r\/tx\//.test(e)))
  const w = stats?.wallet
  if (errors.length || !stats?.ready || stats.shown < stats.players - 1 || !stats.drawCalls || !w?.signed || w.ownedAfter !== w.ownedBefore + 1) {
    console.error('FAILED', label, errors)
    process.exitCode = 1
  }
  await page.close()
}

const servers = []
try {
  const dev = await createServer({ configFile, server: { port: await freePort(), host: '127.0.0.1' }, logLevel: 'warn' })
  await dev.listen()
  servers.push(dev)
  const devUrl = `http://127.0.0.1:${dev.config.server.port}/lab.html?`
  for (const query of ['players=1000&boxes=20000', 'players=2000&boxes=100000&moving=0.1', 'players=300&boxes=0&physics=2000', 'players=300&boxes=5000&gpu=webgpu'])
    await check('dev   ' + query, devUrl + query)

  await build({ configFile, logLevel: 'warn' })
  const built = await preview({ configFile, preview: { port: await freePort(), host: '127.0.0.1' }, logLevel: 'warn' })
  servers.push(built.httpServer)
  const builtUrl = `http://127.0.0.1:${built.config.preview.port}/lab.html?`
  for (const query of offline ? ['players=1000&boxes=20000'] : ['players=1000&boxes=20000', 'players=300&boxes=0&physics=500', 'players=300&boxes=5000&gpu=webgpu'])
    await check('built ' + query, builtUrl + query)
  if (offline) console.log('built: WebGPU and physics settings skipped (ORD_OFFLINE: they load from chain)')
} finally {
  await browser.close()
  for (const s of servers) await s.close()
}
