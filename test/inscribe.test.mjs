// The JSON and link `npm run build:inscribe` hands to the inscriber. People spend bitcoin
// on what is in them, so the content, its encoding and the fee are checked exactly.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import fs from 'node:fs'
import { inscriptionJson, inscriberLink, asciiJson, testCopy, segwitChecksumHolds } from '../tools/inscribe.mjs'

const HTML = Buffer.from('<!doctype html><title>t</title>héllo ₿ 🎮'.repeat(20))
const brotli = zlib.brotliCompressSync(HTML)
const ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' // the public example address

/** What the inscriber does with a link: base64url, atob (latin1), JSON.parse. */
const readLink = (link) => JSON.parse(Buffer.from(link.split('#oodl_json=')[1], 'base64url').toString('latin1'))

test('the build travels through the link byte for byte, marked as already compressed', () => {
  const json = inscriptionJson({ brotli, fileName: 'g.html', developerFee: { address: '', amountSats: 2500 } })
  const link = inscriberLink('https://example.invalid/oodinals', json)
  assert.match(link, /^https:\/\/example\.invalid\/oodinals#oodl_json=[A-Za-z0-9_-]+$/)

  const [item, ...rest] = readLink(link).items
  assert.equal(rest.length, 0)
  assert.ok(zlib.brotliDecompressSync(Buffer.from(item.contentBase64, 'base64')).equals(HTML))
  assert.equal(item.contentEncoding, 'br')
  assert.equal(item.compressBeforeInscribe, false)
  assert.equal(item.contentType, 'text/html;charset=utf-8')
  assert.equal(item.repeatCount, 1)
})

test('text outside ASCII survives the inscriber reading the link with atob', () => {
  const value = { note: 'héllo ₿ 🎮' }
  assert.match(asciiJson(value), /^[\x20-\x7e]*$/)
  assert.deepEqual(readLink('x#oodl_json=' + Buffer.from(asciiJson(value), 'latin1').toString('base64url')), value)
})

test('developer fee: exactly what is configured, and none without an address', () => {
  const on = inscriptionJson({ brotli, fileName: 'g.html', developerFee: { address: ` ${ADDRESS} `, amountSats: 2500, description: 'Fee' } })
  assert.deepEqual(on.fees.developer, { enabled: true, mode: 'transaction', address: ADDRESS, amountSats: 2500, description: 'Fee' })

  for (const developerFee of [undefined, { address: '', amountSats: 2500 }, { address: ADDRESS, amountSats: 0 }])
    assert.deepEqual(inscriptionJson({ brotli, fileName: 'g.html', developerFee }).fees.developer, { enabled: false })

  assert.throws(() => inscriptionJson({ brotli, fileName: 'g.html', developerFee: { address: 'bc1pYOUR_DEV_FEE_ADDRESS_HERE', amountSats: 2500 } }), /not a Bitcoin mainnet address/)
  assert.throws(() => inscriptionJson({ brotli, fileName: 'g.html', developerFee: { address: ADDRESS, amountSats: -1 } }), /whole number/)
  assert.throws(() => inscriptionJson({ brotli, fileName: 'g.html', developerFee: { address: ADDRESS, amountSats: 2500.5 } }), /whole number/)
})

test('a bc1 address with one wrong or missing character is refused', () => {
  const configured = JSON.parse(fs.readFileSync('inscribe.config.json', 'utf8')).developerFee.address
  for (const good of [ADDRESS, configured].filter((a) => a.startsWith('bc1'))) {
    assert.ok(segwitChecksumHolds(good), good)
    const swapped = good.slice(0, 10) + (good[10] === 'q' ? 'p' : 'q') + good.slice(11)
    for (const bad of [swapped, good.slice(0, -1), good + 'q']) {
      assert.equal(segwitChecksumHolds(bad), false, bad)
      assert.throws(() => inscriptionJson({ brotli, fileName: 'g.html', developerFee: { address: bad, amountSats: 2500 } }), /checksum|not a Bitcoin/)
    }
  }
})

test('the test copy has the button; what gets inscribed does not', () => {
  const html = '<!doctype html><body><script>const s = "</body>"</script><canvas></canvas></body></html>'
  const json = inscriptionJson({ brotli: zlib.brotliCompressSync(html), fileName: 'g.html', developerFee: { address: ADDRESS, amountSats: 2500 } })
  const link = inscriberLink('https://example.invalid/o', json)
  const copy = testCopy(html, link, json.fees.developer)

  assert.ok(copy.includes('Ready to inscribe') && copy.includes(link))
  assert.match(copy, /2,500 sat developer fee/)
  assert.ok(copy.startsWith('<!doctype html><body><script>const s = "</body>"</script><canvas></canvas><div id="nexus-inscribe"'), 'added before the last </body>')
  assert.ok(copy.endsWith('</div></body></html>'))
  const inscribed = zlib.brotliDecompressSync(Buffer.from(readLink(link).items[0].contentBase64, 'base64')).toString()
  assert.equal(inscribed, html)
  assert.doesNotMatch(testCopy(html, link, { enabled: false }), /developer fee/)
})
