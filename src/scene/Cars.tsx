import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import { CapsuleGeometry, Group, Mesh, MeshStandardMaterial, Sprite, Vector3 } from 'three'
import type { Race } from '../data/loadRace.ts'
import { carPositionAt } from '../data/raceState.ts'
import { useClock } from '../playback/clock.ts'
import { toModel, type ModelSpace } from './coords.ts'
import { labelTexture, noRaycast } from './labels.ts'

const CAR_LENGTH = 0.016
const CAR_RADIUS = 0.0042
const LABEL_HEIGHT = 0.011

export function Cars({ race, ms }: { race: Race; ms: ModelSpace }) {
  const { manifest } = race
  const geometry = useMemo(() => {
    const g = new CapsuleGeometry(CAR_RADIUS, CAR_LENGTH - CAR_RADIUS * 2, 4, 10)
    g.rotateZ(Math.PI / 2) // lie along x
    return g
  }, [])
  const hitGeometry = useMemo(() => {
    const g = new CapsuleGeometry(CAR_RADIUS * 2, CAR_LENGTH * 1.5, 2, 6)
    g.rotateZ(Math.PI / 2)
    return g
  }, [])
  const groups = useRef<(Group | null)[]>([])
  const labels = useRef<(Sprite | null)[]>([])
  const rings = useRef<(Mesh | null)[]>([])
  const select = useClock((s) => s.select)

  const cars = useMemo(
    () =>
      manifest.drivers.map((d) => ({
        driver: d,
        material: new MeshStandardMaterial({ color: d.color, roughness: 0.35, metalness: 0.2, emissive: d.color, emissiveIntensity: 0.25 }),
        label: labelTexture(d.code, { fg: '#ffffff', bg: 'rgba(12,13,16,0.82)', accent: d.color }),
      })),
    [manifest],
  )

  const tmp = useMemo(() => ({ a: { x: 0, y: 0, z: 0 }, b: { x: 0, y: 0, z: 0 }, va: new Vector3(), vb: new Vector3() }), [])

  useFrame(() => {
    const { t, selected } = useClock.getState()
    for (let i = 0; i < cars.length; i++) {
      const g = groups.current[i]
      if (!g) continue
      const ok = carPositionAt(race.positions, manifest, i, t, tmp.a)
      if (!ok) {
        g.visible = false
        continue
      }
      g.visible = true
      toModel(ms, tmp.a.x, tmp.a.y, tmp.a.z, tmp.va)
      g.position.set(tmp.va.x, tmp.va.y + CAR_RADIUS + 0.0006, tmp.va.z)
      // Heading from where the car is a moment later; keep the old heading when stationary.
      if (carPositionAt(race.positions, manifest, i, t + 0.3, tmp.b)) {
        const dx = tmp.b.x - tmp.a.x
        const dy = tmp.b.y - tmp.a.y
        if (dx * dx + dy * dy > 4) g.rotation.y = Math.atan2(dy, dx) // north (-z) is +y in track space
      }
      const isSel = selected === cars[i].driver.number
      const label = labels.current[i]
      if (label) {
        const h = isSel ? LABEL_HEIGHT * 1.5 : LABEL_HEIGHT
        label.scale.set(h * cars[i].label.aspect, h, 1)
        label.position.y = CAR_RADIUS + 0.006 + h / 2
        // Undo the car's heading so the label is not affected (sprites face the camera anyway).
        label.renderOrder = isSel ? 4 : 3
      }
      const ring = rings.current[i]
      if (ring) ring.visible = isSel
    }
  })

  return (
    <group>
      {cars.map((c, i) => (
        <group key={c.driver.number} ref={(g) => void (groups.current[i] = g)} visible={false}>
          <mesh geometry={geometry} material={c.material} />
          {/* Invisible, larger hit area: the cars are small at table size. */}
          <mesh
            geometry={hitGeometry}
            onClick={(e) => {
              e.stopPropagation()
              select(c.driver.number)
            }}
          >
            <meshBasicMaterial visible={false} />
          </mesh>
          <mesh ref={(m) => void (rings.current[i] = m)} rotation={[-Math.PI / 2, 0, 0]} position={[0, -CAR_RADIUS + 0.0003, 0]} visible={false}>
            <ringGeometry args={[CAR_LENGTH * 0.75, CAR_LENGTH * 0.95, 32]} />
            <meshBasicMaterial color="#ffffff" toneMapped={false} transparent opacity={0.9} />
          </mesh>
          <sprite ref={(s) => void (labels.current[i] = s)} raycast={noRaycast}>
            <spriteMaterial map={c.label.texture} transparent depthWrite={false} />
          </sprite>
        </group>
      ))}
    </group>
  )
}
