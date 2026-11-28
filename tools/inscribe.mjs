// Build the game and get it ready to inscribe.
//
//   npm run build:inscribe             build, then open dist/inscribe.html
//   npm run build:inscribe -- --no-open
//
// Writes dist/inscribe.json, the inscriber's JSON holding the brotli-compressed build;
// dist/test.html, the game with a "Ready to inscribe" button for the test page; and
// dist/inscribe.html: a page with one button that opens the inscriber with that
// JSON already in the link (#oodl_json=). Nothing is signed or sent here: the
// inscriber shows the costs and your wallet asks before anything is spent.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

const CONTENT_TYPE = 'text/html;charset=utf-8'

/** The inscriber reads the link with atob(), which only gives plain ASCII back intact. */
export const asciiJson = (value) => JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

/**
 * A native segwit address (bc1...) carries a checksum (BIP-173, and BIP-350 for taproot):
 * true when it holds, so a mistyped or cut-off address is caught before anyone pays to it.
 */
export function segwitChecksumHolds(address) {
  const CHARS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
  const data = [...address.slice(3)].map((c) => CHARS.indexOf(c))
  if (!address.startsWith('bc1') || data.length < 7 || data.includes(-1)) return false
  let chk = 1
  for (const value of [3, 3, 0, 2, 3, ...data]) { // 3,3,0,2,3 is the "bc" prefix, expanded
    const top = chk >> 25
    chk = ((chk & 0x1ffffff) << 5) ^ value
    ;[0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => (top >> i) & 1 && (chk ^= g))
  }
  return chk === (data[0] === 0 ? 1 : 0x2bc830a3)
}

/** The inscriber's JSON for one brotli-compressed HTML file. */
export function inscriptionJson({ brotli, fileName, developerFee }) {
  const address = String(developerFee?.address ?? '').trim()
  const amountSats = Number(developerFee?.amountSats ?? 0)
  if (!Number.isSafeInteger(amountSats) || amountSats < 0) throw new Error('inscribe.config.json: developerFee.amountSats must be a whole number of sats')
  if (address && !/^(bc1[0-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/.test(address))
    throw new Error('inscribe.config.json: developerFee.address is not a Bitcoin mainnet address')
  if (address.startsWith('bc1') && !segwitChecksumHolds(address))
    throw new Error('inscribe.config.json: developerFee.address fails its checksum: a character is wrong or missing')
  return {
    version: 1,
    fees: {
      developer:
        address && amountSats > 0
          ? { enabled: true, mode: 'transaction', address, amountSats, description: developerFee.description || 'Developer fee' }
          : { enabled: false },
    },
    items: [
      {
        fileName,
        contentType: CONTENT_TYPE,
        contentBase64: Buffer.from(brotli).toString('base64'),
        contentEncoding: 'br',
        compressBeforeInscribe: false, // already compressed: never twice
        repeatCount: 1,
      },
    ],
  }
}

export const inscriberLink = (inscriberUrl, json) => `${inscriberUrl}#oodl_json=${Buffer.from(asciiJson(json), 'latin1').toString('base64url')}`

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/**
 * The game with a "Ready to inscribe" button over it, for the test page. The button opens
 * the inscriber with the JSON of the game *without* the button: this copy is never what
 * gets inscribed. Everything is styled inline so the game's own CSS cannot easily move it.
 */
export function testCopy(html, link, developerFee) {
  const fee = developerFee.enabled ? `Adds a ${developerFee.amountSats.toLocaleString('en-GB')} sat developer fee. ` : ''
  const overlay =
    '<div id="nexus-inscribe" style="position:fixed;right:12px;bottom:44px;z-index:2147483647;max-width:230px;text-align:right;font:12px/1.4 system-ui,sans-serif;color:#e8ecf4;touch-action:auto">' +
    `<a href="${escapeHtml(link)}" target="_blank" rel="noopener" style="display:inline-block;background:#f7931a;color:#111;font-weight:700;font-size:14px;text-decoration:none;border-radius:999px;padding:11px 18px">Ready to inscribe</a>` +
    `<div style="margin-top:6px;background:#05070dd9;border-radius:8px;padding:6px 9px">${escapeHtml(fee)}Check every amount, including the inscriber's own tip.</div>` +
    '</div>'
  const end = html.lastIndexOf('</body>')
  return end < 0 ? html + overlay : html.slice(0, end) + overlay + html.slice(end)
}

function page({ name, link, json, facts, warnings }) {
  const fee = json.fees.developer
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Inscribe ${escapeHtml(name)}</title>
<style>
body{margin:0;background:#05070d;color:#e8ecf4;font:15px/1.55 system-ui,sans-serif;padding:24px}
main{max-width:620px;margin:0 auto}
h1{font-size:24px;margin:0 0 16px}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0 0 20px}
dt{opacity:.65}
dd{margin:0;overflow-wrap:anywhere}
.warn{border:1px solid #f7931a;border-radius:8px;padding:10px 14px;margin:0 0 12px}
a.button,button{display:inline-block;font:600 16px system-ui,sans-serif;border-radius:999px;padding:13px 22px;margin:0 8px 10px 0;cursor:pointer;text-decoration:none;border:1px solid #f7931a}
a.button{background:#f7931a;color:#111}
button{background:transparent;color:inherit}
small{opacity:.65}
</style>
</head>
<body>
<main>
<h1>Inscribe ${escapeHtml(name)}</h1>
${warnings.map((w) => `<p class="warn">${escapeHtml(w)}</p>`).join('\n')}
<dl>
${facts.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('\n')}
<dt>Developer fee</dt><dd>${fee.enabled ? `${fee.amountSats.toLocaleString('en-GB')} sats to ${escapeHtml(fee.address)}, on top of network fees` : 'none'}</dd>
</dl>
<p><a class="button" href="${escapeHtml(link)}" target="_blank" rel="noopener">Open in the inscriber</a>
<button type="button" id="save">Download JSON</button></p>
<p>In the inscriber: connect your wallet, check the file, the fee rate and every amount, then inscribe. <b>Inscribing spends bitcoin and cannot be undone.</b></p>
<p class="warn">The inscriber has its own optional "Tip the dev" setting, separate from the developer fee above. When last checked it was already counted in the total at 5,000 sats. Set it to what you want, including 0, before you inscribe.</p>
<p><small>If the inscriber opens empty, download the JSON and paste it into its JSON tab.</small></p>
</main>
<script>
document.getElementById('save').onclick = () => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([${JSON.stringify(asciiJson(json)).replace(/</g, '\\u003c')}], { type: 'application/json' }))
  a.download = 'inscribe.json'
  a.click()
}
</script>
</body>
</html>
`
}

function open(file) {
  const url = pathToFileURL(file).href
  const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [file]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
  child.on('error', () => {})
  child.unref()
}

async function main() {
  const config = JSON.parse(fs.readFileSync('inscribe.config.json', 'utf8'))
  await build()

  const html = fs.readFileSync('dist/index.html')
  const brotli = fs.readFileSync('dist/index.html.br')
  if (!zlib.brotliDecompressSync(brotli).equals(html)) throw new Error('dist/index.html.br does not unpack to dist/index.html')
  const manifest = JSON.parse(fs.readFileSync('dist/index.manifest.json', 'utf8'))

  const title = /<title>([^<]*)<\/title>/.exec(html.toString('utf8'))?.[1].trim() || 'game'
  const fileName = (title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'game') + '.html'
  const json = inscriptionJson({ brotli, fileName, developerFee: config.developerFee })
  const link = inscriberLink(config.inscriberUrl, json)

  const warnings = []
  if (html.includes('my-nexus-game')) warnings.push('The game still has the starter name. Change it in src/config.js before you inscribe: unrenamed games share multiplayer rooms.')
  const floating = manifest.dependencies.filter((d) => d.ref.startsWith('sat:') && !d.pinned).map((d) => d.name)
  if (floating.length) warnings.push(`These libraries follow the newest inscription on their sat, so your game can change after you inscribe it: ${floating.join(', ')}. See "Inscribing in detail" in the guide to pin them.`)

  const facts = [
    ['File', fileName],
    ['Type', `${CONTENT_TYPE}, content encoding br (already compressed)`],
    ['Size', `${brotli.length.toLocaleString('en-GB')} bytes compressed, ${html.length.toLocaleString('en-GB')} unpacked`],
    ['SHA-256 unpacked', crypto.createHash('sha256').update(html).digest('hex')],
  ]
  fs.writeFileSync('dist/test.html', testCopy(html.toString('utf8'), link, json.fees.developer))
  fs.writeFileSync('dist/inscribe.json', JSON.stringify(json, null, 2) + '\n')
  fs.writeFileSync('dist/inscribe.html', page({ name: title, link, json, facts, warnings }))

  console.log('\n  Ready to inscribe')
  console.log('    dist/test.html       your game with a "Ready to inscribe" button, for the test page (not for inscribing)')
  console.log('    dist/inscribe.json   the JSON for the inscriber')
  console.log(`    dist/inscribe.html   one button that opens the inscriber with it (link: ${(link.length / 1024).toFixed(1)} KB)`)
  const fee = json.fees.developer
  console.log(`    developer fee        ${fee.enabled ? `${fee.amountSats} sats to ${fee.address}` : 'none (no address in inscribe.config.json)'}`)
  for (const w of warnings) console.log(`    ! ${w}`)
  console.log('')
  if (!process.argv.includes('--no-open') && !process.env.CI) open(path.resolve('dist/inscribe.html'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main()
