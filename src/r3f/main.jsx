// Example game, React Three Fiber edition: the same district walk as src/main.js.
//   npm run dev:r3f      then /r3f.html?bitmap=840000&nick=switch
// Add drei, postprocessing, rapier and the rest by importing them by name
// (import { Physics, RigidBody } from 'rapier'); every R3F module in
// inscriptions.json is already in the import map. docs/EXPORTS.md lists their exports.

import { useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { Canvas, useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { rng } from '../stack/index.js'
import { useBitmapInfo, useBlockHeight, useDistrict, useInput, useRoom, useWallet } from './hooks.js'

const params = new URLSearchParams(location.search)
const bitmapNumber = Number(params.get('bitmap') ?? 840000)
const nick = params.get('nick') || 'anon-' + Math.random().toString(36).slice(2, 6)

const SPEED = 6
const JUMP = 7.5
const GRAVITY = 22
const STEP = 0.5

function Player({ district, room }) {
  const mesh = useRef()
  const input = useInput()
  const body = useRef({ vy: 0, grounded: true, yaw: Math.PI / 4, pitch: 0.45 }).current

  useFrame(({ camera }, delta) => {
    const dt = Math.min(delta, 0.05)
    const pos = mesh.current.position
    const { x, y } = input.move
    const sin = Math.sin(body.yaw)
    const cos = Math.cos(body.yaw)
    const dx = (x * cos - y * sin) * SPEED * dt
    const dz = (-x * sin - y * cos) * SPEED * dt
    if (district.heightAt(pos.x + dx, pos.z) <= pos.y + STEP) pos.x += dx
    if (district.heightAt(pos.x, pos.z + dz) <= pos.y + STEP) pos.z += dz

    if (input.action() && body.grounded) body.vy = JUMP
    body.vy -= GRAVITY * dt
    pos.y += body.vy * dt
    const floor = district.heightAt(pos.x, pos.z)
    body.grounded = pos.y <= floor
    if (body.grounded) {
      pos.y = floor
      body.vy = 0
    }
    if (x || y) mesh.current.rotation.y = Math.atan2(dx, dz)

    const look = input.look()
    body.yaw -= look.dx * 0.005
    body.pitch = THREE.MathUtils.clamp(body.pitch + look.dy * 0.004, 0.08, 1.35)
    camera.position.set(
      pos.x + Math.sin(body.yaw) * Math.cos(body.pitch) * 9,
      pos.y + 1.2 + Math.sin(body.pitch) * 9,
      pos.z + Math.cos(body.yaw) * Math.cos(body.pitch) * 9,
    )
    camera.lookAt(pos.x, pos.y + 1.1, pos.z)

    room?.setState({ x: pos.x, y: pos.y, z: pos.z, r: mesh.current.rotation.y })
  })

  return (
    <group ref={mesh} position={[0.01, district.heightAt(0.01, 0.01), 0.01]}>
      <mesh position-y={0.63}>
        <capsuleGeometry args={[0.28, 0.7, 4, 12]} />
        <meshStandardMaterial color="white" roughness={0.5} />
      </mesh>
    </group>
  )
}

function Peer({ peer }) {
  const group = useRef()
  const color = new THREE.Color().setHSL(rng(peer.id)(), 0.7, 0.55)
  useFrame(() => {
    const s = peer.sample()
    group.current.visible = !!s
    if (s) {
      group.current.position.set(s.x, s.y, s.z)
      group.current.rotation.y = s.r
    }
  })
  return (
    <group ref={group} visible={false}>
      <mesh position-y={0.63}>
        <capsuleGeometry args={[0.28, 0.7, 4, 12]} />
        <meshStandardMaterial color={color} roughness={0.5} />
      </mesh>
    </group>
  )
}

function World({ room, peers }) {
  const district = useDistrict(bitmapNumber)
  if (!district) return null
  return (
    <>
      <primitive object={district.mesh} />
      <Player district={district} room={room} />
      {peers.map((p) => (
        <Peer key={p.id} peer={p} />
      ))}
    </>
  )
}

function App() {
  const height = useBlockHeight()
  const { room, peers } = useRoom(`nexus-stack-bitmap-${bitmapNumber}`, { nick })
  const { account, connect, error } = useWallet()
  const claim = useBitmapInfo(bitmapNumber)
  const short = (a) => a.slice(0, 6) + '…' + a.slice(-4)
  const owner = !claim ? '' : !claim.valid ? ' · unclaimed' : claim.owner === account?.address ? ' · yours' : ` · owner ${claim.owner ? short(claim.owner) : 'unknown'}`
  return (
    <>
      <Canvas camera={{ fov: 55, far: 2000 }} dpr={[1, 2]}>
        <color attach="background" args={['#070a12']} />
        <fog attach="fog" args={['#070a12', 30, 140]} />
        <hemisphereLight args={[0xbfd4ff, 0x1a1208, 0.55]} />
        <directionalLight position={[0.6, 1.2, 0.4]} intensity={1.7} color={0xffe2b8} />
        <World room={room} peers={peers} />
      </Canvas>
      <div id="hud">
        <b>{bitmapNumber}.bitmap</b> · R3F{owner}
        <br />
        block {height?.toLocaleString('en-GB') ?? '-'} · peers {room ? peers.length : 'offline'}
      </div>
      <button id="wallet" type="button" onClick={() => connect()}>
        {account ? short(account.address) : error?.code === 'NO_WALLET' ? 'no wallet found' : 'connect wallet'}
      </button>
    </>
  )
}

createRoot(document.getElementById('app')).render(<App />)
