// React hooks over the same runtime the plain three.js build uses.
// Needs the r3f profile (set `profile: 'r3f'` in vite.config.js).
// Kept out of ./index.js so a plain three.js game never loads React.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { ord, createInput, joinRoom, loadDistrict, buildDistrict, bitmapInfo, connectWallet, disconnectWallet } from './index.js'

/** Current Bitcoin block height, re-rendering on every new block. null until known. */
export function useBlockHeight(intervalMs) {
  const [height, setHeight] = useState(null)
  useEffect(() => ord.onBlock(setHeight, intervalMs), [intervalMs])
  return height
}

/** Keyboard + touch input bound to the canvas. Read it inside useFrame. */
export function useInput() {
  const el = useThree((s) => s.gl.domElement)
  const input = useMemo(() => createInput(el), [el])
  useEffect(() => () => input.dispose(), [input])
  return input
}

/** A Bitmap district as a ready-to-add InstancedMesh plus heightAt / slotAt. null while loading. */
export function useDistrict(bitmapNumber, options) {
  const [district, setDistrict] = useState(null)
  useEffect(() => {
    let live = true
    setDistrict(null)
    loadDistrict(bitmapNumber, options)
      .then((layout) => live && setDistrict(buildDistrict(layout)))
      .catch((err) => console.error('[bitmap]', err.message))
    return () => (live = false)
  }, [bitmapNumber])
  return district
}

/**
 * Join a Lumamesh room. Returns { room, peers }: room is null while connecting or
 * when the mesh cannot be reached (the game stays single player), peers re-renders
 * on join and leave. Read positions with peer.sample() inside useFrame.
 */
export function useRoom(roomId, options) {
  const [room, setRoom] = useState(null)
  const [peers, setPeers] = useState([])
  useEffect(() => {
    let live = true
    let joined = null
    joinRoom(roomId, options)
      .then((r) => {
        joined = r
        if (!live) return r.leave()
        const sync = () => setPeers([...r.peers.values()])
        r.on('join', sync)
        r.on('leave', sync)
        sync()
        setRoom(r)
      })
      .catch((err) => console.warn('[net] single player:', err.message))
    return () => {
      live = false
      joined?.leave()
      setRoom(null)
      setPeers([])
    }
  }, [roomId])
  return { room, peers }
}

/**
 * The player's wallet. `connect(name?)` must be called from a click.
 * Returns { account, connect, disconnect, error }: account is null until connected.
 */
export function useWallet() {
  const [account, setAccount] = useState(null)
  const [error, setError] = useState(null)
  const connect = useCallback(async (name) => {
    setError(null)
    try {
      const result = await connectWallet(name)
      if (!result.redirected) setAccount(result)
      return result
    } catch (err) {
      setError(err)
      return null
    }
  }, [])
  const disconnect = useCallback(() => disconnectWallet().then(() => setAccount(null)), [])
  return { account, connect, disconnect, error }
}

/** Claim and current owner of N.bitmap: { valid, inscriptionId, owner } or null while loading or unreachable. */
export function useBitmapInfo(bitmapNumber) {
  const [info, setInfo] = useState(null)
  useEffect(() => {
    let live = true
    setInfo(null)
    bitmapInfo(bitmapNumber)
      .then((i) => live && setInfo(i))
      .catch(() => {})
    return () => (live = false)
  }, [bitmapNumber])
  return info
}
