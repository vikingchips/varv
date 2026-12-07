import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { CanvasTexture, CapsuleGeometry, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Sprite, Vector3 } from 'three'
import type { Race } from '../data/loadRace.ts'
import { carPositionAt, formatGap, inPitAt, standingsAt } from '../data/raceState.ts'
import { useClock, useClockSample } from '../playback/clock.ts'
import { CAR_HEIGHT_M, CAR_LENGTH_M, carGeometries } from './carModel.ts'
import { metres, toModel, type ModelSpace } from './coords.ts'
import { drawLabel, labelTexture, noRaycast } from './labels.ts'
import { TRACK_WIDTH_M } from './Track.tsx'

/** Cars are never shorter than this in the room (metres); larger models show them 1:1. */
const MIN_CAR_WORLD_LENGTH = 0.014
/** Label height in the room at table size (metres); grows with √(model scale). */
const LABEL_WORLD_HEIGHT = 0.011
/** Keep cars on the asphalt: OpenF1 positions are a few metres off. */
const MAX_LATERAL_M = TRACK_WIDTH_M / 2 - 1
/** Farther than this from the centre line the car is somewhere else (pit lane, run-off): no clamping. */
const CLAMP_RANGE_M = 25
const SEARCH_WINDOW = 40

export function Cars({ race, ms }: { race: Race; ms: ModelSpace }) {
  const { manifest, track, timing } = race
  const geo = useMemo(() => carGeometries(), [])
  const hitGeometry = useMemo(() => {
    // Generous, invisible hit area in car metres (the cars are small at table size).
    const g = new CapsuleGeometry(1.6, CAR_LENGTH_M * 1.2, 2, 6)
    g.rotateZ(Math.PI / 2)
    g.translate(0, 0.5, 0)
    return g
  }, [])
  const bodyMaterial = useMemo(() => new MeshStandardMaterial({ roughness: 0.4, metalness: 0.25 }), [])
  const darkMaterial = useMemo(() => new MeshStandardMaterial({ color: '#17191d', roughness: 0.7 }), [])
  const root = useRef<Group>(null)
  const body = useRef<InstancedMesh>(null)
  const dark = useRef<InstancedMesh>(null)
  const groups = useRef<(Group | null)[]>([])
  const labels = useRef<(Sprite | null)[]>([])
  const rings = useRef<(Mesh | null)[]>([])
  const select = useClock((s) => s.select)
  const n = manifest.drivers.length

  const cars = useMemo(
    () =>
      manifest.drivers.map((d) => ({
        driver: d,
        label: labelTexture(d.code, { fg: '#ffffff', bg: 'rgba(12,13,16,0.82)', accent: d.color }),
      })),
    [manifest],
  )

  // Centre line in track units, for keeping cars on the track.
  const line = useMemo(() => {
    const c = track.centerline
    const xs = new Float64Array(c.length)
    const ys = new Float64Array(c.length)
    c.forEach((p, i) => ((xs[i] = p.x), (ys[i] = p.y)))
    return { xs, ys, n: c.length }
  }, [track])
  const lastIndex = useMemo(() => new Int32Array(n).fill(-1), [n])

  useEffect(() => {
    const b = body.current
    if (!b) return
    const c = new Color()
    cars.forEach((car, i) => b.setColorAt(i, c.set(car.driver.color)))
    if (b.instanceColor) b.instanceColor.needsUpdate = true
  }, [cars])

  const tmp = useMemo(
    () => ({
      a: { x: 0, y: 0, z: 0 },
      b: { x: 0, y: 0, z: 0 },
      va: new Vector3(),
      ws: new Vector3(),
      m: new Matrix4(),
      q: new Quaternion(),
      s: new Vector3(),
      zero: new Matrix4().makeScale(0, 0, 0),
    }),
    [],
  )

  /** Moves (x, y) sideways towards the centre line if it is beyond the track edge. */
  const clampToTrack = (i: number, p: { x: number; y: number }) => {
    const { xs, ys, n: m } = line
    let best = -1
    let bestD = Infinity
    const from = lastIndex[i] < 0 ? 0 : lastIndex[i] - SEARCH_WINDOW
    const to = lastIndex[i] < 0 ? m - 1 : lastIndex[i] + SEARCH_WINDOW
    for (let k = from; k <= to; k++) {
      const j = ((k % m) + m) % m
      const dx = xs[j] - p.x
      const dy = ys[j] - p.y
      const d = dx * dx + dy * dy
      if (d < bestD) ((bestD = d), (best = j))
    }
    const range = CLAMP_RANGE_M * 10
    if (bestD > range * range) {
      lastIndex[i] = -1 // search everything next time
      return
    }
    lastIndex[i] = best
    const j = (best + 1) % m
    const tx = xs[j] - xs[best]
    const ty = ys[j] - ys[best]
    const len = Math.hypot(tx, ty) || 1
    // signed lateral distance from the centre line
    const lat = ((p.x - xs[best]) * -ty + (p.y - ys[best]) * tx) / len
    const max = MAX_LATERAL_M * 10
    if (Math.abs(lat) <= max) return
    const corr = (Math.sign(lat) * max - lat) / len
    p.x += -ty * corr
    p.y += tx * corr
  }

  useFrame(() => {
    const { t, selected } = useClock.getState()
    const b = body.current
    const d = dark.current
    if (!b || !d || !root.current) return
    // Size: true scale unless that is too small to see in the room.
    root.current.getWorldScale(tmp.ws)
    const world = tmp.ws.x
    const perMetre = metres(ms, 1)
    const exaggeration = Math.max(1, MIN_CAR_WORLD_LENGTH / (CAR_LENGTH_M * perMetre * world))
    const carScale = perMetre * exaggeration
    const labelH = (LABEL_WORLD_HEIGHT * Math.sqrt(world)) / world / carScale // in car metres

    for (let i = 0; i < n; i++) {
      const g = groups.current[i]
      if (!g) continue
      const dt = timing.drivers[i]
      const ok = carPositionAt(race.positions, manifest, i, t, tmp.a)
      if (!ok) {
        g.visible = false
        g.scale.setScalar(0) // also shrinks the invisible hit area, which rays hit even when hidden
        b.setMatrixAt(i, tmp.zero)
        d.setMatrixAt(i, tmp.zero)
        continue
      }
      g.visible = true
      if (!inPitAt(dt, t, 30)) clampToTrack(i, tmp.a)
      else lastIndex[i] = -1
      toModel(ms, tmp.a.x, tmp.a.y, tmp.a.z, tmp.va)
      g.position.copy(tmp.va)
      // Heading and slope from where the car is a moment later; keep the old ones when stationary.
      if (carPositionAt(race.positions, manifest, i, t + 0.3, tmp.b)) {
        const dx = tmp.b.x - tmp.a.x
        const dy = tmp.b.y - tmp.a.y
        const dist = Math.hypot(dx, dy)
        if (dist > 2) {
          g.rotation.set(0, Math.atan2(dy, dx), Math.atan2((tmp.b.z - tmp.a.z) * ms.h, dist), 'YZX') // north (-z) is +y in track space
        }
      }
      g.scale.setScalar(carScale)
      g.updateMatrix()
      b.setMatrixAt(i, g.matrix)
      d.setMatrixAt(i, g.matrix)

      const isSel = selected === cars[i].driver.number
      const label = labels.current[i]
      if (label) {
        const h = isSel ? labelH * 1.5 : labelH
        label.scale.set(h * cars[i].label.aspect, h, 1)
        label.position.y = CAR_HEIGHT_M * 1.3 + h / 2
        label.renderOrder = isSel ? 4 : 3
      }
      const ring = rings.current[i]
      if (ring) ring.visible = isSel
    }
    b.instanceMatrix.needsUpdate = true
    d.instanceMatrix.needsUpdate = true
  })

  return (
    <group ref={root}>
      <instancedMesh ref={body} args={[geo.body, bodyMaterial, n]} frustumCulled={false} raycast={noRaycast} instanceMatrix-usage={DynamicDrawUsage} />
      <instancedMesh ref={dark} args={[geo.dark, darkMaterial, n]} frustumCulled={false} raycast={noRaycast} instanceMatrix-usage={DynamicDrawUsage} />
      {cars.map((c, i) => (
        <group key={c.driver.number} ref={(g) => void (groups.current[i] = g)} visible={false} scale={0}>
          {/* Invisible hit area; the visible car is drawn by the instanced meshes. */}
          <mesh
            geometry={hitGeometry}
            onClick={(e) => {
              e.stopPropagation()
              select(c.driver.number)
            }}
          >
            <meshBasicMaterial visible={false} />
          </mesh>
          <mesh ref={(m) => void (rings.current[i] = m)} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.05, 0]} visible={false} raycast={noRaycast}>
            <ringGeometry args={[CAR_LENGTH_M * 0.62, CAR_LENGTH_M * 0.75, 40]} />
            <meshBasicMaterial color="#ffffff" toneMapped={false} transparent opacity={0.9} />
          </mesh>
          <sprite ref={(s) => void (labels.current[i] = s)} raycast={noRaycast}>
            <spriteMaterial map={c.label.texture} transparent depthWrite={false} />
          </sprite>
        </group>
      ))}
      <GapLabel race={race} groups={groups} labels={labels} />
    </group>
  )
}

/**
 * For the selected driver: the interval to the car ahead, above the selected car
 * (above its name). Redrawn into one canvas, so changing numbers do not fill a cache.
 */
function GapLabel({ race, groups, labels }: { race: Race; groups: React.RefObject<(Group | null)[]>; labels: React.RefObject<(Sprite | null)[]> }) {
  const t = useClockSample(2)
  const selected = useClock((s) => s.selected)
  const sprite = useRef<Sprite>(null)
  const label = useMemo(() => {
    const canvas = document.createElement('canvas')
    return { canvas, texture: new CanvasTexture(canvas), aspect: 1 }
  }, [])

  const text = useMemo(() => {
    if (selected == null) return null
    const rows = standingsAt(race.manifest, race.timing, t)
    const k = rows.findIndex((r) => r.driver.number === selected)
    if (k <= 0 || rows[k].retired || rows[k].inPit) return null
    const gap = formatGap(rows[k].interval)
    return gap && gap !== '–' ? `${gap} till ${rows[k - 1].driver.code}` : null
  }, [race, t, selected])

  useEffect(() => {
    if (!text) return
    label.aspect = drawLabel(label.canvas, text, { fg: '#ffd400', bg: 'rgba(12,13,16,0.85)' })
    label.texture.needsUpdate = true
  }, [text, label])

  useFrame(() => {
    const s = sprite.current
    if (!s) return
    const index = race.manifest.drivers.findIndex((d) => d.number === selected)
    const g = index >= 0 ? groups.current[index] : null
    const name = index >= 0 ? labels.current[index] : null
    s.visible = !!text && !!g?.visible && !!name
    if (!s.visible || !g || !name) return
    // Above the name label, in the selected car's frame (same scale as the label).
    const h = name.scale.y * 0.7
    s.scale.set(h * label.aspect, h, 1)
    s.position.copy(name.position).applyMatrix4(g.matrix)
    s.position.y += (name.scale.y / 2 + h / 2 + h * 0.15) * g.scale.y
    s.scale.multiplyScalar(g.scale.y)
  })

  return (
    <sprite ref={sprite} raycast={noRaycast} visible={false} renderOrder={5}>
      <spriteMaterial map={label.texture} transparent depthWrite={false} />
    </sprite>
  )
}
