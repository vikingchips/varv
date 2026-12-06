// Pure functions answering "what is the state of the race at time t?".
// t is seconds relative to manifest.t0.
import { NO_POSITION, type DriverInfo, type DriverTiming, type RaceManifest, type StintData, type TimingData, type TrackStatusEntry } from '../../shared/format.ts'

/** Index of the last element with key(el) <= t, or -1. Array must be sorted by key. */
export function lastAtOrBefore<T>(arr: readonly T[], t: number, key: (el: T) => number): number {
  let lo = 0
  let hi = arr.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (key(arr[mid]) <= t) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}

/** Current lap (1-based) of a driver at time t; 0 before the start. */
export function currentLap(d: DriverTiming, t: number): number {
  let lap = 0
  for (let i = 0; i < d.lapStarts.length; i++) {
    const s = d.lapStarts[i]
    if (s == null) continue
    if (s <= t) lap = i + 1
    else break
  }
  return lap
}

export function positionAt(d: DriverTiming, t: number): number | null {
  const i = lastAtOrBefore(d.positions, t, (p) => p[0])
  return i >= 0 ? d.positions[i][1] : (d.positions[0]?.[1] ?? null)
}

export function gapAt(d: DriverTiming, t: number): { gap: number | string | null; interval: number | string | null } {
  const i = lastAtOrBefore(d.gaps, t, (g) => g[0])
  if (i < 0) return { gap: null, interval: null }
  return { gap: d.gaps[i][1], interval: d.gaps[i][2] }
}

export function stintAt(d: DriverTiming, lap: number): StintData | null {
  if (d.stints.length === 0) return null
  const l = Math.max(1, lap)
  let found: StintData | null = null
  for (const s of d.stints) if (s.lapStart <= l) found = s
  return found ?? d.stints[0]
}

export function tyreAt(d: DriverTiming, t: number): { compound: string; age: number } | null {
  const lap = currentLap(d, t)
  const s = stintAt(d, lap)
  if (!s) return null
  return { compound: s.compound, age: s.ageAtStart + Math.max(0, Math.max(1, lap) - s.lapStart) }
}

export function inPitAt(d: DriverTiming, t: number, defaultLane = 22): boolean {
  return d.pits.some((p) => t >= p.t && t <= p.t + (p.laneDuration ?? defaultLane))
}

export function pitCountAt(d: DriverTiming, t: number): number {
  return d.pits.filter((p) => p.t <= t).length
}

export function isRetiredAt(d: DriverTiming, t: number): boolean {
  return d.retiredAt != null && t >= d.retiredAt
}

export function trackStatusAt(timing: TimingData, t: number): TrackStatusEntry {
  const i = lastAtOrBefore(timing.trackStatus, t, (s) => s.t)
  return timing.trackStatus[Math.max(0, i)] ?? { t: 0, status: 'GREEN', yellowSectors: [] }
}

export function raceControlUntil(timing: TimingData, t: number, count: number) {
  const i = lastAtOrBefore(timing.raceControl, t, (m) => m.t)
  return timing.raceControl.slice(Math.max(0, i - count + 1), i + 1).reverse()
}

export interface StandingRow {
  driver: DriverInfo
  index: number // index in manifest.drivers / positions.bin
  position: number
  lap: number
  gap: number | string | null
  interval: number | string | null
  tyre: { compound: string; age: number } | null
  pitStops: number
  inPit: boolean
  retired: boolean
}

export function standingsAt(manifest: RaceManifest, timing: TimingData, t: number): StandingRow[] {
  const rows = manifest.drivers.map((driver, index) => {
    const d = timing.drivers[index]
    const { gap, interval } = gapAt(d, t)
    return {
      driver,
      index,
      position: positionAt(d, t) ?? 99,
      lap: currentLap(d, t),
      gap,
      interval,
      tyre: tyreAt(d, t),
      pitStops: pitCountAt(d, t),
      inPit: inPitAt(d, t),
      retired: isRetiredAt(d, t),
    }
  })
  rows.sort((a, b) => Number(a.retired) - Number(b.retired) || a.position - b.position)
  return rows
}

export function leaderLapAt(rows: StandingRow[]): number {
  return rows.find((r) => !r.retired)?.lap ?? 0
}

/** Sample index (fractional) of time t. */
export const sampleAt = (manifest: RaceManifest, t: number) => t / manifest.dt

/**
 * Interpolated position of a car in track units (1/10 m, centred). Uses Catmull-Rom
 * between the four surrounding samples when available, otherwise linear.
 * Returns false when the car has no position at that time.
 */
export function carPositionAt(
  positions: Int16Array,
  manifest: RaceManifest,
  driverIndex: number,
  t: number,
  out: { x: number; y: number; z: number },
): boolean {
  const n = manifest.samples
  const s = t / manifest.dt
  const i = Math.floor(s)
  if (i < 0 || i >= n - 1) return false
  const f = s - i
  const base = driverIndex * n * 3
  const scale = manifest.positionScale
  const at = (k: number) => base + Math.min(n - 1, Math.max(0, k)) * 3
  const p1 = at(i)
  const p2 = at(i + 1)
  if (positions[p1] === NO_POSITION || positions[p2] === NO_POSITION) return false
  const p0 = positions[at(i - 1)] === NO_POSITION ? p1 : at(i - 1)
  const p3 = positions[at(i + 2)] === NO_POSITION ? p2 : at(i + 2)
  const f2 = f * f
  const f3 = f2 * f
  const cr = (o: number) => {
    const a = positions[p0 + o],
      b = positions[p1 + o],
      c = positions[p2 + o],
      d = positions[p3 + o]
    return 0.5 * (2 * b + (-a + c) * f + (2 * a - 5 * b + 4 * c - d) * f2 + (-a + 3 * b - 3 * c + d) * f3)
  }
  out.x = cr(0) * scale
  out.y = cr(1) * scale
  out.z = cr(2) * scale
  return true
}

/** Lap boundaries of the leader, for the timeline (seconds rel t0, index 0 = lap 1). */
export function leaderLapStarts(manifest: RaceManifest, timing: TimingData): number[] {
  // Use the driver who completed the most laps (the winner or a lapped finisher).
  let best: DriverTiming | null = null
  for (const d of timing.drivers) {
    if (!best || d.lapStarts.filter((s) => s != null).length > best.lapStarts.filter((s) => s != null).length) best = d
  }
  const starts = (best?.lapStarts ?? []).map((s, i) => s ?? (i === 0 ? manifest.raceStart : null))
  return starts.filter((s): s is number => s != null)
}

export function formatGap(v: number | string | null): string {
  if (v == null) return ''
  if (typeof v === 'string') return v.replace(' LAPS', 'L').replace(' LAP', 'L')
  return `+${v.toFixed(v < 10 ? 3 : 1)}`
}

export function formatClock(s: number): string {
  const sign = s < 0 ? '-' : ''
  const a = Math.abs(s)
  const h = Math.floor(a / 3600)
  const m = Math.floor((a % 3600) / 60)
  const sec = Math.floor(a % 60)
  return `${sign}${h > 0 ? h + ':' + String(m).padStart(2, '0') : m}:${String(sec).padStart(2, '0')}`
}
