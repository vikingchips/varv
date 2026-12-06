// Builds a track model (centre line, pit lane, sectors, corners) from car positions.
import type { TrackPoint } from '../../shared/format.ts'

const dist2 = (a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2

/** Centripetal-ish Catmull-Rom densification of a polyline (uniform parameterisation, closed or open). */
export function catmullRom(points: TrackPoint[], perSegment: number, closed: boolean): TrackPoint[] {
  const n = points.length
  const out: TrackPoint[] = []
  const get = (i: number) => (closed ? points[(i + n) % n] : points[Math.min(n - 1, Math.max(0, i))])
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1)
    const p1 = get(i)
    const p2 = get(i + 1)
    const p3 = get(i + 2)
    for (let s = 0; s < perSegment; s++) {
      const t = s / perSegment
      const t2 = t * t
      const t3 = t2 * t
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y), z: f(p0.z, p1.z, p2.z, p3.z) })
    }
  }
  if (!closed) out.push(points[n - 1])
  return out
}

/** Resample a polyline at a fixed arc length spacing. */
export function resampleByLength(points: TrackPoint[], spacing: number, closed: boolean): TrackPoint[] {
  const pts = closed ? [...points, points[0]] : points
  const out: TrackPoint[] = [pts[0]]
  let carry = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const seg = Math.sqrt(dist2(a, b))
    if (seg === 0) continue
    let d = spacing - carry
    while (d <= seg) {
      const f = d / seg
      out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f })
      d += spacing
    }
    carry = seg - (d - spacing)
  }
  if (closed && out.length > 1 && dist2(out[out.length - 1], out[0]) < (spacing * 0.5) ** 2) out.pop()
  return out
}

/** Moving average of z (and optionally x/y) over a window of +-radius points. */
export function smooth(points: TrackPoint[], radius: number, closed: boolean, keys: ('x' | 'y' | 'z')[]): TrackPoint[] {
  const n = points.length
  return points.map((p, i) => {
    const q = { ...p }
    for (const k of keys) {
      let sum = 0
      let cnt = 0
      for (let o = -radius; o <= radius; o++) {
        let j = i + o
        if (closed) j = (j + n) % n
        else if (j < 0 || j >= n) continue
        sum += points[j][k]
        cnt++
      }
      q[k] = sum / cnt
    }
    return q
  })
}

export function polylineLength(points: TrackPoint[], closed: boolean): number {
  let len = 0
  for (let i = 1; i < points.length; i++) len += Math.sqrt(dist2(points[i - 1], points[i]))
  if (closed && points.length > 1) len += Math.sqrt(dist2(points[points.length - 1], points[0]))
  return len
}

export function nearestIndex(points: { x: number; y: number }[], p: { x: number; y: number }): { index: number; distance: number } {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i < points.length; i++) {
    const d = dist2(points[i], p)
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return { index: best, distance: Math.sqrt(bestD) }
}

/**
 * Build a closed centre line from the raw samples of one clean lap, ordered in
 * time and starting at the finish line. Units in, units out (1/10 m).
 */
export function buildCenterline(lap: TrackPoint[], spacing = 50): TrackPoint[] {
  // Drop duplicates (car data sometimes repeats a position).
  const pts = lap.filter((p, i) => i === 0 || dist2(p, lap[i - 1]) > 1)
  const dense = catmullRom(pts, 8, true)
  let line = resampleByLength(dense, spacing, true)
  // Light xy smoothing removes GPS-like jitter; heavy z smoothing gives a calm height profile.
  line = smooth(line, 1, true, ['x', 'y'])
  line = smooth(line, 8, true, ['z'])
  return line
}

/**
 * Extract the pit lane from samples of a car driving through it: the longest
 * contiguous run of points that are further than `offTrack` from the centre line,
 * extended by one point on each side so it joins the track.
 */
export function buildPitlane(samples: TrackPoint[], centerline: TrackPoint[], offTrack = 60, spacing = 50): TrackPoint[] {
  const off = samples.map((p) => nearestIndex(centerline, p).distance > offTrack)
  let bestStart = -1
  let bestLen = 0
  for (let i = 0; i < off.length; ) {
    if (!off[i]) {
      i++
      continue
    }
    let j = i
    while (j < off.length && off[j]) j++
    if (j - i > bestLen) {
      bestLen = j - i
      bestStart = i
    }
    i = j
  }
  if (bestLen < 4) return []
  const from = Math.max(0, bestStart - 1)
  const to = Math.min(samples.length - 1, bestStart + bestLen)
  let run = samples.slice(from, to + 1)
  // Snap ends onto the centre line so the pit lane visibly branches off the track.
  run = [centerline[nearestIndex(centerline, run[0]).index], ...run.slice(1, -1), centerline[nearestIndex(centerline, run[run.length - 1]).index]]
  const dense = catmullRom(run, 6, false)
  return smooth(resampleByLength(dense, spacing, false), 1, false, ['x', 'y', 'z'])
}

export function boundsCenter(points: TrackPoint[]): TrackPoint {
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity
  for (const p of points) {
    minX = Math.min(minX, p.x)
    maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y)
    maxY = Math.max(maxY, p.y)
    minZ = Math.min(minZ, p.z)
    maxZ = Math.max(maxZ, p.z)
  }
  // z offset uses the minimum so the lowest point of the track sits at 0.
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: minZ }
}

/**
 * Marshal sectors from MultiViewer are given by their start positions. Convert
 * to index ranges on the centre line, in track order.
 */
export function marshalSectorRanges(
  centerline: TrackPoint[],
  starts: { number: number; x: number; y: number }[],
): { number: number; from: number; to: number }[] {
  const withIdx = starts.map((s) => ({ number: s.number, index: nearestIndex(centerline, s).index })).sort((a, b) => a.index - b.index)
  return withIdx.map((s, i) => {
    const next = withIdx[(i + 1) % withIdx.length]
    const to = (next.index - 1 + centerline.length) % centerline.length
    return { number: s.number, from: s.index, to }
  })
}
