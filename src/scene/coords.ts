// Mapping from track units (1/10 m; x east, y north, z up) to model space
// (metres in the table model; three.js y up). North maps to -z so the map is
// not mirrored when seen from above.
import type { TrackData } from '../../shared/format.ts'

export interface ModelSpace {
  /** model metres per track unit */
  s: number
  /** vertical exaggeration */
  h: number
  /** model height of the lowest track point (lifts the track above the base plate) */
  lift: number
  /** half extents of the track in model space */
  halfX: number
  halfZ: number
}

/** Size of the longest side of the track in the model, in metres. */
export const MODEL_SIZE = 0.8
export const HEIGHT_EXAGGERATION = 3
export const TRACK_LIFT = 0.006

export function modelSpace(track: TrackData, size = MODEL_SIZE, h = HEIGHT_EXAGGERATION): ModelSpace {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  for (const p of [...track.centerline, ...track.pitlane]) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
  }
  const s = size / Math.max(maxX - minX, maxY - minY, 1)
  return { s, h, lift: TRACK_LIFT, halfX: (Math.max(Math.abs(minX), Math.abs(maxX)) * s), halfZ: Math.max(Math.abs(minY), Math.abs(maxY)) * s }
}

export function toModel<T extends { x: number; y: number; z: number }>(ms: ModelSpace, x: number, y: number, z: number, out: T): T {
  out.x = x * ms.s
  out.y = ms.lift + z * ms.s * ms.h
  out.z = -y * ms.s
  return out
}

/** Model length of `m` real metres (track units are 1/10 m). */
export function metres(ms: ModelSpace, m: number): number {
  return m * 10 * ms.s
}
