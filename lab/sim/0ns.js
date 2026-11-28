// Stand-in for the 0NS SDK: the client calls src/stack/names.js makes.
import { world } from './world.js'

const relay = () => {
  if (world.relayDown) throw new Error('Nexus relay unreachable')
}
export function create0NSClient() {
  return {
    async resolve(name) {
      relay()
      return world.names.get(String(name).toLowerCase().replace(/\.0ns$/, '')) ?? null
    },
    async myNames() {
      relay()
      if (!world.state.isConnected) throw new Error('No wallet connected')
      return [...world.names.values()].filter((r) => r.ownerAddress === world.state.ordinalsAddress)
    },
    async search(query, { limit = 8 } = {}) {
      relay()
      const hits = [...world.names.values()].filter((r) => r.name.includes(query))
      return hits.sort((a, b) => a.name.indexOf(query) - b.name.indexOf(query) || a.name.length - b.name.length).slice(0, limit)
    },
  }
}
