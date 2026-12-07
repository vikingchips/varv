import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, Color, Shape, ShapeGeometry, Vector3 } from 'three'
import { PLATE_MARGIN, type TrackData, type TrackStatusEntry } from '../../shared/format.ts'
import type { Race } from '../data/loadRace.ts'
import { trackStatusAt } from '../data/raceState.ts'
import { useClock } from '../playback/clock.ts'
import { metres, toModel, type ModelSpace } from './coords.ts'
import { labelTexture, noRaycast } from './labels.ts'

/** Real widths in metres; the model shows them true to scale like the cars. */
export const TRACK_WIDTH_M = 13
const PIT_WIDTH_M = 9
const EDGE_FRACTION = 0.14 // coloured edge stripes, share of the track width

const SECTOR_COLORS = ['#e8364f', '#2f9bff', '#b97cff'].map((c) => new Color(c))
const FLAG_COLORS = {
  yellow: new Color('#ffd400'),
  sc: new Color('#ff9a00'),
  red: new Color('#ff2a2a'),
  chequered: new Color('#ffffff'),
}

function toVectors(ms: ModelSpace, pts: TrackData['centerline']) {
  return pts.map((p) => toModel(ms, p.x, p.y, p.z, new Vector3()))
}

/** Left/right offsets of a polyline in the horizontal plane. */
function offsets(points: Vector3[], closed: boolean, offset: number) {
  const n = points.length
  const out: Vector3[] = []
  const tmp = new Vector3()
  for (let i = 0; i < n; i++) {
    const prev = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)]
    const next = closed ? points[(i + 1) % n] : points[Math.min(n - 1, i + 1)]
    tmp.subVectors(next, prev).setY(0).normalize()
    // normal to the left of the direction of travel
    out.push(new Vector3(points[i].x + tmp.z * offset, points[i].y, points[i].z - tmp.x * offset))
  }
  return out
}

/** Strip between two polylines (same length). */
function stripGeometry(a: Vector3[], b: Vector3[], closed: boolean, yOffset = 0, withColor = false): BufferGeometry {
  const n = a.length
  const pos = new Float32Array(n * 2 * 3)
  for (let i = 0; i < n; i++) {
    pos.set([a[i].x, a[i].y + yOffset, a[i].z], i * 6)
    pos.set([b[i].x, b[i].y + yOffset, b[i].z], i * 6 + 3)
  }
  const idx: number[] = []
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n
    const a0 = i * 2,
      b0 = i * 2 + 1,
      a1 = j * 2,
      b1 = j * 2 + 1
    idx.push(a0, b0, a1, b0, b1, a1)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  if (withColor) g.setAttribute('color', new BufferAttribute(new Float32Array(n * 2 * 3).fill(1), 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** Vertical wall from a polyline down to y = 0. */
function wallGeometry(edge: Vector3[], closed: boolean): BufferGeometry {
  const ground = edge.map((p) => new Vector3(p.x, 0, p.z))
  return stripGeometry(edge, ground, closed)
}

export function sectorOfIndex(track: TrackData, i: number): number {
  const [s2, s3] = track.sectorStarts
  if (i >= s3) return 2
  if (i >= s2) return 1
  return 0
}

function inRange(i: number, from: number, to: number) {
  return from <= to ? i >= from && i <= to : i >= from || i <= to
}

/** Fill per-vertex colours of the two edge strips for a given track status. */
export function paintEdges(track: TrackData, status: TrackStatusEntry, colors: Float32Array) {
  const n = track.centerline.length
  const yellowRanges = track.marshalSectors.filter((m) => status.yellowSectors.includes(m.number))
  const c = new Color()
  for (let i = 0; i < n; i++) {
    switch (status.status) {
      case 'SC':
      case 'SC_ENDING':
      case 'VSC':
      case 'VSC_ENDING':
        c.copy(FLAG_COLORS.sc)
        break
      case 'RED':
        c.copy(FLAG_COLORS.red)
        break
      case 'CHEQUERED':
        c.copy(FLAG_COLORS.chequered)
        break
      default:
        c.copy(SECTOR_COLORS[sectorOfIndex(track, i)])
        if (status.status === 'YELLOW' || yellowRanges.some((r) => inRange(i, r.from, r.to))) c.copy(FLAG_COLORS.yellow)
    }
    colors.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6)
  }
}

export function Track({ race, ms }: { race: Race; ms: ModelSpace }) {
  const { track } = race
  const geo = useMemo(() => {
    const TRACK_WIDTH = metres(ms, TRACK_WIDTH_M)
    const PIT_WIDTH = metres(ms, PIT_WIDTH_M)
    const EDGE_WIDTH = TRACK_WIDTH * EDGE_FRACTION
    const center = toVectors(ms, track.centerline)
    const left = offsets(center, true, TRACK_WIDTH / 2)
    const right = offsets(center, true, -TRACK_WIDTH / 2)
    const leftIn = offsets(center, true, TRACK_WIDTH / 2 - EDGE_WIDTH)
    const rightIn = offsets(center, true, -TRACK_WIDTH / 2 + EDGE_WIDTH)
    const top = stripGeometry(left, right, true)
    const walls = [wallGeometry(left, true), wallGeometry(right, true)]
    const edgeL = stripGeometry(left, leftIn, true, 0.0003, true)
    const edgeR = stripGeometry(rightIn, right, true, 0.0003, true)

    let pit: BufferGeometry | null = null
    let pitWalls: BufferGeometry[] = []
    if (track.pitlane.length > 2) {
      const pc = toVectors(ms, track.pitlane).map((p) => p.setY(p.y - 0.0004))
      const pl = offsets(pc, false, PIT_WIDTH / 2)
      const pr = offsets(pc, false, -PIT_WIDTH / 2)
      pit = stripGeometry(pl, pr, false)
      pitWalls = [wallGeometry(pl, false), wallGeometry(pr, false)]
    }

    // Finish line: a white bar across the track at index 0.
    const dir = new Vector3().subVectors(center[1], center[center.length - 1]).setY(0).normalize()
    const finish = { position: center[0].clone().setY(center[0].y + 0.0005), angle: Math.atan2(-dir.z, dir.x), width: TRACK_WIDTH * 1.25 }

    const corners = track.corners.map((c) => {
      const p = center[c.index]
      const i = c.index
      const d = new Vector3().subVectors(center[(i + 1) % center.length], center[(i - 1 + center.length) % center.length]).setY(0).normalize()
      // Put the number on the outside of the corner: offset opposite to the curvature.
      const prev = center[(i - 4 + center.length) % center.length]
      const next = center[(i + 4) % center.length]
      const turn = Math.sign((p.x - prev.x) * (next.z - p.z) - (p.z - prev.z) * (next.x - p.x)) || 1
      const off = 0.022 * turn
      return {
        label: `${c.number}${c.letter ?? ''}`,
        position: new Vector3(p.x + d.z * off, p.y + 0.008, p.z - d.x * off),
      }
    })
    return { top, walls, edgeL, edgeR, pit, pitWalls, finish, corners }
  }, [track, ms])

  // Repaint edge colours when the track status changes.
  const lastStatus = useRef<TrackStatusEntry | null>(null)
  useFrame(() => {
    const status = trackStatusAt(race.timing, useClock.getState().t)
    if (status === lastStatus.current) return
    lastStatus.current = status
    for (const g of [geo.edgeL, geo.edgeR]) {
      const attr = g.getAttribute('color') as BufferAttribute
      paintEdges(track, status, attr.array as Float32Array)
      attr.needsUpdate = true
    }
  })

  return (
    <group>
      <mesh geometry={geo.top}>
        <meshStandardMaterial color="#3a3d44" roughness={0.9} side={2} />
      </mesh>
      {geo.walls.map((g, i) => (
        <mesh key={i} geometry={g}>
          <meshStandardMaterial color="#1b1d22" roughness={1} side={2} transparent opacity={0.85} />
        </mesh>
      ))}
      <mesh geometry={geo.edgeL}>
        <meshBasicMaterial vertexColors side={2} toneMapped={false} />
      </mesh>
      <mesh geometry={geo.edgeR}>
        <meshBasicMaterial vertexColors side={2} toneMapped={false} />
      </mesh>
      {geo.pit && (
        <mesh geometry={geo.pit}>
          <meshStandardMaterial color="#5b616b" roughness={0.9} side={2} />
        </mesh>
      )}
      {geo.pitWalls.map((g, i) => (
        <mesh key={`pw${i}`} geometry={g}>
          <meshStandardMaterial color="#1b1d22" roughness={1} side={2} transparent opacity={0.6} />
        </mesh>
      ))}
      <mesh position={geo.finish.position} rotation={[0, geo.finish.angle, 0]}>
        <boxGeometry args={[0.0025, 0.0008, geo.finish.width]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </mesh>
      {geo.corners.map((c) => (
        <CornerLabel key={c.label + c.position.x} text={c.label} position={c.position} />
      ))}
    </group>
  )
}

function CornerLabel({ text, position }: { text: string; position: Vector3 }) {
  const { texture, aspect } = useMemo(() => labelTexture(text, { fg: '#d7dbe2', bold: false }), [text])
  const h = 0.011
  return (
    <sprite position={position} scale={[h * aspect, h, 1]} renderOrder={2} raycast={noRaycast}>
      <spriteMaterial map={texture} transparent depthWrite={false} opacity={0.75} />
    </sprite>
  )
}

/** Rounded base plate under the track; it is what you grab to move the model. */
export function basePlateGeometry(ms: ModelSpace, margin = PLATE_MARGIN): ShapeGeometry {
  const w = ms.halfX + margin
  const d = ms.halfZ + margin
  const r = 0.05
  const s = new Shape()
  s.moveTo(-w + r, -d)
  s.lineTo(w - r, -d)
  s.quadraticCurveTo(w, -d, w, -d + r)
  s.lineTo(w, d - r)
  s.quadraticCurveTo(w, d, w - r, d)
  s.lineTo(-w + r, d)
  s.quadraticCurveTo(-w, d, -w, d - r)
  s.lineTo(-w, -d + r)
  s.quadraticCurveTo(-w, -d, -w + r, -d)
  const g = new ShapeGeometry(s, 6)
  g.rotateX(-Math.PI / 2)
  return g
}
