// Ready-made search boxes. Import from here, not from ./index.js, so a game that does not
// use them carries none of this code.
//
//   import { bitmapSearch, nameSearch } from './stack/components.js'
//   bitmapSearch({ parent, onSelect: (result) => travelTo(result.bitmapNumber) })
//   await nameSearch({ parent, onSelect: ({ name, url, record }) => show(record) })
//
// Both are custom elements, <bitmap-search> and <zero-ns-search>, with the same habits:
// open="none" (the default here) | "same" | "new", a cancelable "…-select" event,
// "…-results" and "…-error" events, and search(), resolve() and focus() methods.

import * as sdk from './sdk.js'
import { ord } from './ord.js'
import { bitmapInfo, parcelInfo } from './bitmap.js'

/**
 * "840000", "840000.bitmap", "12.840000" or "12.840000.bitmap"
 *   -> { bitmapNumber, parcelNumber (null for a whole district), name }, or null.
 */
export function parseBitmapQuery(text) {
  const match = /^(?:(0|[1-9]\d{0,8})\.)?(0|[1-9]\d{0,8})(?:\.bitmap)?$/i.exec(String(text ?? '').trim())
  if (!match) return null
  const parcelNumber = match[1] === undefined ? null : Number(match[1])
  const bitmapNumber = Number(match[2])
  return { bitmapNumber, parcelNumber, name: `${parcelNumber === null ? '' : parcelNumber + '.'}${bitmapNumber}.bitmap` }
}

/**
 * Look one Bitmap name up on chain. There is no index of names to suggest from, so this
 * answers for exactly what was typed:
 *   { name, bitmapNumber, parcelNumber, claimed, inscriptionId, owner, url }
 * Throws with a readable message when the text is not a Bitmap name or does not exist yet.
 */
export async function lookupBitmap(query) {
  const asked = parseBitmapQuery(query)
  if (!asked) throw new Error('Type a number like 840000, or a parcel like 12.840000')
  const tip = await ord.blockheight()
  if (asked.bitmapNumber > tip) throw new Error(`Block ${asked.bitmapNumber} does not exist yet (latest: ${tip})`)

  let claimed, inscriptionId, owner
  if (asked.parcelNumber === null) {
    const info = await bitmapInfo(asked.bitmapNumber)
    claimed = info.valid
    inscriptionId = info.valid ? info.inscriptionId : null
    owner = info.owner
  } else {
    const info = await parcelInfo(asked.parcelNumber, asked.bitmapNumber)
    if (!info.exists) throw new Error(`Block ${asked.bitmapNumber} has no parcel ${asked.parcelNumber}`)
    ;({ claimed, inscriptionId, owner } = info)
  }
  return { ...asked, claimed, inscriptionId, owner, url: inscriptionId ? `/content/${inscriptionId}` : null }
}

const STYLE = `
:host{display:block;max-width:420px;font:14px/1.45 system-ui,sans-serif;color:var(--bitmap-text,#f4f7fa);-webkit-user-select:text;user-select:text;touch-action:auto}
:host([theme="light"]){--bitmap-bg:#fff;--bitmap-panel:#f3f5f7;--bitmap-text:#14181d;--bitmap-muted:#5c6670;--bitmap-line:#d4dae0}
form{display:flex;gap:6px}
input{flex:1;min-width:0;font:inherit;color:inherit;background:var(--bitmap-bg,#0c1015);border:1px solid var(--bitmap-line,#2a333d);border-radius:8px;padding:8px 10px}
button{font:inherit;cursor:pointer;border-radius:8px;border:1px solid var(--bitmap-accent,#ff8a1f);padding:8px 12px;color:inherit;background:var(--bitmap-bg,#0c1015)}
.out{margin-top:6px}
.out:empty{display:none}
.result{display:block;width:100%;text-align:left;background:var(--bitmap-panel,#121820)}
small{display:block;color:var(--bitmap-muted,#909aa5);overflow-wrap:anywhere}
.error{color:var(--bitmap-accent,#ff8a1f)}
`

function defineBitmapSearch() {
  if (customElements.get('bitmap-search')) return
  customElements.define(
    'bitmap-search',
    class extends HTMLElement {
      #input
      #out
      #asked = 0

      constructor() {
        super()
        const root = this.attachShadow({ mode: 'open' })
        root.innerHTML = `<style>${STYLE}</style><form role="search"><input type="search" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="Bitmap number or parcel"><button type="submit">Search</button></form><div class="out" aria-live="polite"></div>`
        this.#input = root.querySelector('input')
        this.#out = root.querySelector('.out')
        root.querySelector('form').addEventListener('submit', (e) => {
          e.preventDefault()
          this.search(this.#input.value)
        })
      }

      connectedCallback() {
        this.#input.placeholder = this.getAttribute('placeholder') || '840000 or 12.840000.bitmap'
      }

      focus() {
        this.#input.focus()
      }

      /** The lookup alone: no events, nothing shown. */
      resolve(name) {
        return lookupBitmap(name)
      }

      /** Look up and show the result. Resolves with it, or null when there is none. */
      async search(query) {
        const turn = ++this.#asked
        this.#input.value = query
        this.#show('Searching the chain…')
        try {
          const result = await lookupBitmap(query)
          if (turn !== this.#asked) return null // a newer search replaced this one
          this.#showResult(result)
          this.#emit('bitmap-results', { query, results: [result] })
          return result
        } catch (error) {
          if (turn !== this.#asked) return null
          this.#show(error.message, 'error')
          this.#emit('bitmap-error', { query, error })
          return null
        }
      }

      #emit(type, detail) {
        return this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true, cancelable: type === 'bitmap-select' }))
      }

      #show(text, kind = '') {
        const el = document.createElement('small')
        el.className = kind
        el.textContent = text
        this.#out.replaceChildren(el)
      }

      #showResult(result) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'result'
        // text only: nothing from the chain is ever parsed as HTML
        button.append(result.name)
        const note = document.createElement('small')
        note.textContent = result.claimed ? `claimed · owner ${result.owner ?? 'unknown'}` : 'not claimed'
        button.append(note)
        button.addEventListener('click', () => {
          if (!this.#emit('bitmap-select', result)) return
          const open = this.getAttribute('open') || 'none'
          if (!result.url || open === 'none') return
          if (open === 'new') window.open(result.url, '_blank', 'noopener')
          else location.assign(result.url)
        })
        this.#out.replaceChildren(button)
      }
    },
  )
}

/** Set the attributes, wire onSelect (which replaces the element's own action) and add it to the page. */
function mount(tag, selectEvent, { parent = document.body, onSelect, ...attributes }) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries({ open: 'none', ...attributes })) el.setAttribute(key, value)
  if (onSelect)
    el.addEventListener(selectEvent, (e) => {
      e.preventDefault()
      onSelect(e.detail)
    })
  parent.appendChild(el)
  return el
}

/**
 * Add a <bitmap-search> box. onSelect gets the lookup result when the player picks it.
 * Other options become attributes: theme: 'light', placeholder, open.
 * Style it with --bitmap-accent, --bitmap-bg, --bitmap-panel, --bitmap-text, --bitmap-muted, --bitmap-line.
 */
export function bitmapSearch(options = {}) {
  defineBitmapSearch()
  return mount('bitmap-search', 'bitmap-select', options)
}

/**
 * Add the on-chain 0NS search box, <zero-ns-search>: suggestions as you type, then the
 * verified record. onSelect gets { name, url, record }. Other options become attributes:
 * limit, theme: 'light', open. Style it with the --zero-ns-* variables.
 *
 * It loads the Nexus loader first (about 1.2 MB of script), which the widget needs in
 * order to search, so call this when the player opens the search, not at startup. The
 * first search connects to the 0NS relay and can take many seconds or fail when it is busy.
 */
export async function nameSearch(options = {}) {
  const zeroNS = await sdk.zeroNS()
  zeroNS.defineZeroNSSearch()
  return mount('zero-ns-search', 'zero-ns-select', options)
}
