// npm run lab:check
// Opens the stress lab (lab.html) in headless Chrome at a few sizes and prints
// what it measured. It fails if a page errors or does not draw its players.
// Frame rates from a machine with no GPU (CI, a container) say nothing about a
// real device: open `npm run lab` on the device you care about for those.

import { createServer } from 'vite'
import { launch, freePort } from './browser.mjs'
const port = await freePort()
const server = await createServer({ configFile: 'vite.lab.config.js', server: { port, host: '127.0.0.1' }, logLevel: 'warn' })
await server.listen()
const browser = await launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1280,720'] })
try {
  for (const query of ['players=1000&boxes=20000', 'players=2000&boxes=100000&moving=0.1', 'players=300&boxes=0&physics=2000', 'players=300&boxes=5000&gpu=webgpu']) {
    const page = await browser.page()
    await page.goto(`http://127.0.0.1:${port}/lab.html?${query}`)
    let stats = null
    for (let i = 0; i < 40 && !(stats?.ready && stats.shown >= 100 && i > 8); i++) {
      await new Promise((r) => setTimeout(r, 1000))
      stats = await page.eval('window.__lab || null').catch((e) => ({ error: String(e) }))
    }
    console.log(query, JSON.stringify(stats))
    const errors = (page.errors || []).filter((e) => !e.includes('favicon'))
    if (errors.length || !stats?.ready || stats.error || stats.shown < stats.players - 1 || !stats.drawCalls || !stats.wallet?.signed || stats.wallet.ownedAfter !== stats.wallet.ownedBefore + 1) {
      console.error('FAILED', errors)
      process.exitCode = 1
    }
  }
} finally {
  await browser.close()
  await server.close()
}
