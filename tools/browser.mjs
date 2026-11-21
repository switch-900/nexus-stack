// Headless Chrome / Edge / Chromium driven over the DevTools protocol, with no
// dependency: Node 22 has WebSocket built in. Used by probe.mjs and e2e.mjs.
//
//   const browser = await launch()
//   const page = await browser.page()
//   await page.goto('http://localhost:4000/')
//   await page.eval(`import('three').then((m) => m.REVISION)`)
//   await browser.close()
//
// CHROME_PATH picks the binary.

import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import path from 'node:path'
import { spawn } from 'node:child_process'

/** A port nothing is listening on. Vite reads port 0 as "use the default", so ask the OS. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

export function findBrowser() {
  const env = process.env
  const candidates = [
    env.CHROME_PATH,
    env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    env['PROGRAMFILES(X86)'] && path.join(env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
    env.PROGRAMFILES && path.join(env.PROGRAMFILES, 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/usr/bin/microsoft-edge',
  ]
  return candidates.find((p) => p && fs.existsSync(p)) || null
}

export async function launch({ executable = findBrowser(), args = [] } = {}) {
  if (!executable) throw new Error('No Chrome, Edge or Chromium found. Set CHROME_PATH to a Chromium-based browser.')
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-browser-'))
  const child = spawn(
    executable,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--mute-audio',
      // software WebGL, so the tools run on machines and CI runners with no GPU
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      '--ignore-gpu-blocklist',
      '--window-size=1280,720',
      ...args,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )

  const wsUrl = await new Promise((resolve, reject) => {
    let text = ''
    const timer = setTimeout(() => reject(new Error('browser did not start in 30 s')), 30_000)
    child.stderr.on('data', (chunk) => {
      text += chunk
      const m = text.match(/DevTools listening on (ws:\/\/\S+)/)
      if (m) (clearTimeout(timer), resolve(m[1]))
    })
    child.once('exit', (code) => (clearTimeout(timer), reject(new Error(`browser exited (${code}) before it was ready`))))
  })

  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Error('cannot reach the browser DevTools socket'))
  })

  let seq = 0
  const waiting = new Map()
  const listeners = new Set()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    if (msg.id) {
      const w = waiting.get(msg.id)
      waiting.delete(msg.id)
      if (msg.error) w?.reject(new Error(msg.error.message))
      else w?.resolve(msg.result)
    } else for (const fn of listeners) fn(msg)
  }
  // A browser that crashes or stops answering must fail the caller, not leave it waiting for ever.
  let gone = null
  ws.onclose = () => {
    gone = new Error('the browser closed its DevTools socket')
    for (const w of waiting.values()) w.reject(gone)
    waiting.clear()
  }
  const send = (method, params = {}, sessionId, timeoutMs = 180_000) =>
    new Promise((resolve, reject) => {
      if (gone) return reject(gone)
      const id = ++seq
      const timer = setTimeout(() => waiting.delete(id) && reject(new Error(`${method} got no answer in ${timeoutMs / 1000} s`)), timeoutMs)
      const settle = (fn) => (value) => (clearTimeout(timer), fn(value))
      waiting.set(id, { resolve: settle(resolve), reject: settle(reject) })
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })

  async function page() {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const cmd = (method, params) => send(method, params, sessionId)
    const errors = []
    const logs = []
    let loaded = null
    listeners.add((msg) => {
      if (msg.sessionId !== sessionId) return
      const p = msg.params
      if (msg.method === 'Runtime.exceptionThrown')
        errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text)
      else if (msg.method === 'Runtime.consoleAPICalled') {
        const text = p.args.map((a) => a.value ?? a.description ?? '').join(' ')
        logs.push({ type: p.type, text })
        if (p.type === 'error') errors.push(text)
      } else if (msg.method === 'Log.entryAdded' && p.entry.level === 'error') errors.push(`${p.entry.text} ${p.entry.url || ''}`.trim())
      else if (msg.method === 'Page.loadEventFired') loaded?.()
    })
    await cmd('Page.enable')
    await cmd('Runtime.enable')
    await cmd('Log.enable')

    return {
      errors,
      logs,
      /** Navigate and wait for the load event. Clears errors and logs from the page before. */
      async goto(url, { timeoutMs = 60_000 } = {}) {
        errors.length = 0
        logs.length = 0
        const done = new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`load timed out: ${url}`)), timeoutMs)
          loaded = () => (clearTimeout(timer), resolve())
        })
        const res = await cmd('Page.navigate', { url })
        if (res.errorText) throw new Error(`${res.errorText}: ${url}`)
        await done
      },
      /** Evaluate an expression in the page; promises are awaited; the value must be JSON. */
      async eval(expression, { timeoutMs = 60_000 } = {}) {
        const res = await Promise.race([
          cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), timeoutMs)),
        ])
        if (res.exceptionDetails)
          throw new Error((res.exceptionDetails.exception?.description || res.exceptionDetails.text).split('\n')[0])
        return res.result.value
      },
      /** Poll an expression until it is truthy. */
      async waitFor(expression, { timeoutMs = 30_000, everyMs = 250 } = {}) {
        const end = Date.now() + timeoutMs
        for (;;) {
          const value = await this.eval(expression).catch(() => null)
          if (value) return value
          if (Date.now() > end) throw new Error(`timed out waiting for: ${expression}`)
          await new Promise((r) => setTimeout(r, everyMs))
        }
      },
      async screenshot(file) {
        const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId, 30_000)
        fs.writeFileSync(file, Buffer.from(data, 'base64'))
      },
      /** Run a script before any of the page's own, on every navigation (for test doubles). */
      init: (source) => cmd('Page.addScriptToEvaluateOnNewDocument', { source }),
      key: (type, code, key = code) => cmd('Input.dispatchKeyEvent', { type, code, key }),
      close: () => send('Target.closeTarget', { targetId }),
    }
  }

  return {
    page,
    async close() {
      try {
        await Promise.race([send('Browser.close'), new Promise((r) => setTimeout(r, 3000))])
      } catch {}
      child.kill()
      // the profile is locked for a moment after the process ends
      for (let i = 0; i < 10; i++) {
        try {
          fs.rmSync(profile, { recursive: true, force: true })
          break
        } catch {
          await new Promise((r) => setTimeout(r, 300))
        }
      }
    },
  }
}
