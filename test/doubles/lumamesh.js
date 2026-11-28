// Stand-in for Lumamesh: one simulated mesh shared by a test file.
import { createSimMesh } from '../../src/sim/mesh.js'

export const VERSION = 'sim'
export const mesh = createSimMesh()
export const connect = mesh.connect
