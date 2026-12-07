// Buildings, grandstands, woods and water around the track (from OpenStreetMap,
// see scripts/lib/osm.ts). Built into two merged meshes: solids and flat areas.
// Heights are true to scale (no exaggeration) so the track can be compared with them.
import { useEffect, useMemo, useState } from 'react'
import { BufferAttribute, BufferGeometry, Color, DoubleSide, ShapeUtils, Vector2 } from 'three'
import type { EnvironmentData, EnvKind } from '../../shared/format.ts'
import { loadEnvironment, type Race } from '../data/loadRace.ts'
import { metres, type ModelSpace } from './coords.ts'
import { noRaycast } from './labels.ts'
import { useView } from './view.ts'

const COLORS: Record<EnvKind, { roof: Color; wall: Color }> = {
  building: { roof: new Color('#a9b0bd'), wall: new Color('#7d8594') },
  grandstand: { roof: new Color('#e4e8ef'), wall: new Color('#9aa6b8') },
  wood: { roof: new Color('#2f6b3a'), wall: new Color('#2f6b3a') },
  water: { roof: new Color('#2b6fa8'), wall: new Color('#2b6fa8') },
}
/** Flat areas lie just above the base plate, under the track. */
const AREA_LIFT = 0.0006

export function Environment({ race, ms }: { race: Race; ms: ModelSpace }) {
  const [data, setData] = useState<EnvironmentData | null>(null)
  const show = useView((s) => s.environment)
  useEffect(() => {
    let alive = true
    setData(null)
    loadEnvironment(race).then((d) => alive && setData(d))
    return () => {
      alive = false
    }
  }, [race])
  const geo = useMemo(() => (data ? buildGeometry(data, race, ms) : null), [data, race, ms])
  useEffect(() => () => (geo?.solids.dispose(), geo?.areas.dispose()), [geo])
  if (!geo) return null
  return (
    <group visible={show} name="environment">
      <mesh geometry={geo.solids} raycast={noRaycast}>
        <meshStandardMaterial vertexColors roughness={0.9} />
      </mesh>
      <mesh geometry={geo.areas} raycast={noRaycast} renderOrder={-1}>
        <meshStandardMaterial vertexColors roughness={1} transparent opacity={0.55} depthWrite={false} side={DoubleSide} />
      </mesh>
    </group>
  )
}

function buildGeometry(data: EnvironmentData, race: Race, ms: ModelSpace) {
  // Ground height near each feature: the nearest centre-line point, with the track's exaggeration.
  const line = race.track.centerline
  const ground = (x: number, y: number) => {
    let best = 0
    let bestD = Infinity
    for (let i = 0; i < line.length; i += 4) {
      const d = (line[i].x - x) ** 2 + (line[i].y - y) ** 2
      if (d < bestD) ((bestD = d), (best = i))
    }
    return ms.lift + line[best].z * ms.s * ms.h
  }
  const solid = { pos: [] as number[], col: [] as number[] }
  const area = { pos: [] as number[], col: [] as number[] }
  const push = (t: typeof solid, c: Color, ...xyz: number[]) => {
    for (let k = 0; k < xyz.length; k += 3) {
      t.pos.push(xyz[k], xyz[k + 1], xyz[k + 2])
      t.col.push(c.r, c.g, c.b)
    }
  }

  for (const f of data.features) {
    const n = f.points.length / 2
    const xs: number[] = []
    const zs: number[] = []
    let cx = 0
    let cy = 0
    for (let i = 0; i < n; i++) {
      xs.push(f.points[i * 2] * ms.s)
      zs.push(-f.points[i * 2 + 1] * ms.s)
      cx += f.points[i * 2] / n
      cy += f.points[i * 2 + 1] / n
    }
    const contour = xs.map((x, i) => new Vector2(x, -zs[i])) // in the x / north plane: counter-clockwise as stored
    const tris = ShapeUtils.triangulateShape(contour, [])
    const c = COLORS[f.kind]
    if (f.kind === 'wood' || f.kind === 'water') {
      const y = AREA_LIFT
      for (const [a, b, d] of tris) push(area, c.roof, xs[a], y, zs[a], xs[d], y, zs[d], xs[b], y, zs[b])
      continue
    }
    const top = ground(cx, cy) + metres(ms, f.height)
    for (const [a, b, d] of tris) push(solid, c.roof, xs[a], top, zs[a], xs[d], top, zs[d], xs[b], top, zs[b])
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      // wall from the plate (y = 0) to the roof, facing outwards
      push(solid, c.wall, xs[i], 0, zs[i], xs[j], 0, zs[j], xs[j], top, zs[j], xs[i], 0, zs[i], xs[j], top, zs[j], xs[i], top, zs[i])
    }
  }
  const make = (t: typeof solid) => {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(t.pos), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(t.col), 3))
    g.computeVertexNormals()
    return g
  }
  return { solids: make(solid), areas: make(area) }
}
