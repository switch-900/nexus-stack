// Stand-in for Lumamesh: one simulated mesh shared by everything on the page.
import { createSimMesh } from '../sim-mesh.js'

export const VERSION = 'sim'
// ?degree= on the lab page sets how many links each member holds
const degree = typeof location === 'undefined' ? 6 : Number(new URLSearchParams(location.search).get('degree')) || 6
export const mesh = createSimMesh({ degree })
export const connect = mesh.connect
