// Pure processing: raw OpenF1 rows -> the app's race files. No network here,
// so it can be tested with synthetic rows (tests/build.test.ts).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  FORMAT_VERSION,
  NO_POSITION,
  type DriverInfo,
  type DriverTiming,
  type RaceIndex,
  type RaceManifest,
  type TimingData,
  type TrackData,
  type TrackPoint,
} from '../../shared/format.ts'
import type {
  CarDataRow,
  DriverRow,
  IntervalRow,
  LapRow,
  LocationRow,
  MultiviewerCircuit,
  PitRow,
  PositionRow,
  RaceControlRow,
  SessionRow,
  StintRow,
} from './openf1.ts'
import { quantizePositions, resampleHold, resamplePositions } from './resample.ts'
import { buildTrackStatus, detectRaceStart, toRaceControl } from './timing.ts'
import { boundsCenter, buildCenterline, buildPitlane, marshalSectorRanges, nearestIndex, polylineLength } from './track.ts'

export const DT = 0.25

export interface RawRace {
  session: SessionRow
  round: number
  name: string
  drivers: DriverRow[]
  laps: LapRow[]
  positions: PositionRow[]
  intervals: IntervalRow[]
  stints: StintRow[]
  pits: PitRow[]
  raceControl: RaceControlRow[]
  /** location rows per driver number, sorted by date */
  locations: Map<number, LocationRow[]>
  /** car_data rows per driver number (may be missing for some or all drivers) */
  carData: Map<number, CarDataRow[]>
  circuit: MultiviewerCircuit | null
}

export interface BuiltRace {
  manifest: RaceManifest
  track: TrackData
  timing: TimingData
  positions: Int16Array
  telemetry: Map<number, Uint8Array>
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

export const raceId = (session: SessionRow, round: number) => `${session.year}-${String(round).padStart(2, '0')}-${slug(session.circuit_short_name)}`

/** Time window to fetch and store: from just before the session start until a few minutes after the last lap. */
export function timeWindow(session: SessionRow, laps: LapRow[]) {
  const sessionStart = new Date(session.date_start)
  const t0 = new Date(sessionStart.getTime() - 60_000)
  let lastLapEnd = 0
  for (const l of laps) {
    if (!l.date_start) continue
    lastLapEnd = Math.max(lastLapEnd, new Date(l.date_start).getTime() + (l.lap_duration ?? 120) * 1000)
  }
  const end = new Date(Math.max(lastLapEnd, sessionStart.getTime() + 30 * 60_000) + 3 * 60_000)
  return { t0, end, samples: Math.ceil((end.getTime() - t0.getTime()) / 1000 / DT) }
}

export function buildRace(raw: RawRace, log: (...a: unknown[]) => void = () => {}): BuiltRace {
  const { session, laps, positions, intervals, stints, pits, raceControl, locations } = raw
  const { t0, samples } = timeWindow(session, laps)
  const rel = (iso: string) => (new Date(iso).getTime() - t0.getTime()) / 1000

  const drivers = raw.drivers
    .filter((d, i, all) => all.findIndex((o) => o.driver_number === d.driver_number) === i)
    .sort((a, b) => a.driver_number - b.driver_number)

  // ---- Positions + telemetry ----
  const resampled = drivers.map((d) =>
    resamplePositions(
      (locations.get(d.driver_number) ?? []).map((r) => ({ t: rel(r.date), x: r.x, y: r.y, z: r.z })),
      samples,
      DT,
    ),
  )
  const telemetry = new Map<number, Uint8Array>()
  for (const d of drivers) {
    const rows = raw.carData.get(d.driver_number)
    if (rows?.length) telemetry.set(d.driver_number, packTelemetry(rows, rel, samples))
  }

  // ---- Laps ----
  const lapsByDriver = new Map<number, LapRow[]>()
  for (const l of laps) {
    const arr = lapsByDriver.get(l.driver_number) ?? []
    arr.push(l)
    lapsByDriver.set(l.driver_number, arr)
  }
  for (const arr of lapsByDriver.values()) arr.sort((a, b) => a.lap_number - b.lap_number)
  const maxLapNumber = Math.max(0, ...laps.map((l) => l.lap_number))

  const lastPos = new Map<number, number>()
  for (const p of [...positions].sort((a, b) => a.date.localeCompare(b.date))) lastPos.set(p.driver_number, p.position)
  const winner = [...lastPos.entries()].find(([, pos]) => pos === 1)?.[0] ?? drivers[0].driver_number
  const winnerLaps = lapsByDriver.get(winner) ?? []
  const leaderLapStarts = winnerLaps.filter((l) => l.date_start).map((l) => rel(l.date_start!))

  // ---- Track ----
  const trackLap = pickTrackLap(laps, locations)
  if (!trackLap) throw new Error('Could not find a clean lap to build the track from')
  const centerRaw = buildCenterline(trackLap.points)
  log(`track from #${trackLap.lap.driver_number} lap ${trackLap.lap.lap_number}: ${trackLap.points.length} raw points -> ${centerRaw.length} centre line points`)

  // Pit lane: try several stops, keep plausible candidates (near the track,
  // 150..1600 m long, at most 200 m away) and use the one with the median length.
  const candidates: { lane: TrackPoint[]; len: number }[] = []
  for (const p of pits.slice(0, 20)) {
    const loc = locations.get(p.driver_number) ?? []
    const from = new Date(p.date).getTime() - 40_000
    const to = new Date(p.date).getTime() + 70_000
    const pts = loc
      .filter((r) => {
        const t = new Date(r.date).getTime()
        return t >= from && t <= to && !(r.x === 0 && r.y === 0)
      })
      .map((r) => ({ x: r.x, y: r.y, z: r.z }))
    const lane = buildPitlane(pts, centerRaw)
    if (lane.length < 2) continue
    const len = polylineLength(lane, false) / 10
    const maxDist = Math.max(...lane.map((q) => nearestIndex(centerRaw, q).distance)) / 10
    const ok = len >= 150 && len <= 1600 && maxDist <= 200
    log(`  pit candidate #${p.driver_number} lap ${p.lap_number}: ${Math.round(len)} m, max ${Math.round(maxDist)} m from track${ok ? '' : ' (rejected)'}`)
    if (ok) candidates.push({ lane, len })
  }
  candidates.sort((a, b) => a.len - b.len)
  const pitRaw: TrackPoint[] = candidates[Math.floor(candidates.length / 2)]?.lane ?? []
  log(`pit lane: ${pitRaw.length} points from ${candidates.length} candidates`)

  const sectorStarts: [number, number] = [0, 0]
  const l = trackLap.lap
  const lapStartMs = new Date(l.date_start!).getTime()
  ;[l.duration_sector_1 ?? 0, (l.duration_sector_1 ?? 0) + (l.duration_sector_2 ?? 0)].forEach((s, i) => {
    const p = interpolateAt(locations.get(l.driver_number)!, lapStartMs + s * 1000)
    sectorStarts[i] = p ? nearestIndex(centerRaw, p).index : Math.round(((i + 1) * centerRaw.length) / 3)
  })

  const mv = raw.circuit
  const corners = (mv?.corners ?? []).map((c) => {
    const { index } = nearestIndex(centerRaw, c.trackPosition)
    return { number: c.number, letter: c.letter || undefined, index, x: c.trackPosition.x, y: c.trackPosition.y }
  })
  const marshal = mv?.marshalSectors?.length
    ? marshalSectorRanges(
        centerRaw,
        mv.marshalSectors.map((m) => ({ number: m.number, x: m.trackPosition.x, y: m.trackPosition.y })),
      )
    : []
  log(`corners ${corners.length}, marshal sectors ${marshal.length}`)

  const offset = boundsCenter(centerRaw)
  const shift = (p: TrackPoint) => ({ x: round1(p.x - offset.x), y: round1(p.y - offset.y), z: round1(p.z - offset.z) })
  const track: TrackData = {
    centerline: centerRaw.map(shift),
    pitlane: pitRaw.map(shift),
    sectorStarts,
    corners: corners.map((c) => ({ ...c, x: round1(c.x - offset.x), y: round1(c.y - offset.y) })),
    marshalSectors: marshal,
    rotation: mv?.rotation ?? 0,
    lengthMeters: Math.round(polylineLength(centerRaw, true) / 10),
  }
  log(`track length ${track.lengthMeters} m`)

  const { data: posData, scale } = quantizePositions(resampled, offset, NO_POSITION)

  // ---- Race start / end ----
  const lap2 = leaderLapStarts[1] ?? rel(session.date_start) + 300
  const raceStart = detectRaceStart(resampled, DT, lap2) ?? leaderLapStarts[0] ?? rel(session.date_start)
  const chequered = raceControl.find((m) => (m.flag ?? '').toUpperCase() === 'CHEQUERED')
  const wl = winnerLaps[winnerLaps.length - 1]
  const raceEnd = chequered
    ? rel(chequered.date)
    : wl?.date_start && wl.lap_duration
      ? rel(wl.date_start) + wl.lap_duration
      : samples * DT
  // OpenF1 sometimes adds a lap that starts at the chequered flag; it is not a race lap.
  const totalLaps =
    winnerLaps.filter((l) => !l.date_start || rel(l.date_start) < raceEnd - 5).reduce((m, l) => Math.max(m, l.lap_number), 0) || maxLapNumber
  log(`race start ${fmt(raceStart)}, end ${fmt(raceEnd)}, ${totalLaps} laps`)

  // ---- Timing ----
  const driverTimings: DriverTiming[] = drivers.map((d, di) => {
    const dl = lapsByDriver.get(d.driver_number) ?? []
    const lapStarts: (number | null)[] = []
    const lapDurations: (number | null)[] = []
    for (const lap of dl) {
      lapStarts[lap.lap_number - 1] = lap.date_start ? round2(rel(lap.date_start)) : null
      lapDurations[lap.lap_number - 1] = lap.lap_duration
    }
    for (let i = 0; i < lapStarts.length; i++) {
      lapStarts[i] ??= null
      lapDurations[i] ??= null
    }
    // Lap 1 starts at lights out (OpenF1 often has no start time for it).
    if (lapStarts.length > 0) lapStarts[0] = round2(raceStart)
    const pos = positions
      .filter((p) => p.driver_number === d.driver_number)
      .map((p) => [round2(rel(p.date)), p.position] as [number, number])
      .sort((a, b) => a[0] - b[0])
    const gaps = intervals
      .filter((p) => p.driver_number === d.driver_number)
      .map((p) => [round2(rel(p.date)), p.gap_to_leader, p.interval] as [number, number | string | null, number | string | null])
      .sort((a, b) => a[0] - b[0])
    const st = stints
      .filter((s) => s.driver_number === d.driver_number)
      .sort((a, b) => a.stint_number - b.stint_number)
      .map((s) => ({
        stint: s.stint_number,
        lapStart: s.lap_start,
        lapEnd: s.lap_end,
        compound: (s.compound ?? 'UNKNOWN').toUpperCase(),
        ageAtStart: s.tyre_age_at_start ?? 0,
      }))
    const pt = pits
      .filter((p) => p.driver_number === d.driver_number)
      .map((p) => ({
        t: round2(rel(p.date)),
        lap: p.lap_number,
        laneDuration: p.lane_duration ?? p.pit_duration ?? null,
        stopDuration: p.stop_duration ?? null,
      }))
      .sort((a, b) => a.t - b.t)
    const retiredAt = dl.length < totalLaps - 3 ? lastMovement(resampled[di], DT) : null
    return { number: d.driver_number, lapStarts, lapDurations, positions: pos, gaps, stints: st, pits: pt, retiredAt }
  })

  const rcInput = raceControl.map((m) => ({
    t: round2(rel(m.date)),
    category: m.category,
    flag: m.flag,
    message: m.message,
    scope: m.scope,
    sector: m.sector,
    lap: m.lap_number,
    driver: m.driver_number,
  }))
  const timing: TimingData = {
    drivers: driverTimings,
    trackStatus: buildTrackStatus(rcInput, leaderLapStarts),
    raceControl: toRaceControl(rcInput),
  }

  const driverInfo: DriverInfo[] = drivers.map((d) => ({
    number: d.driver_number,
    code: d.name_acronym,
    name: d.full_name,
    team: d.team_name ?? '',
    color: '#' + (d.team_colour ?? '888888').replace('#', '').toLowerCase(),
  }))

  const manifest: RaceManifest = {
    formatVersion: FORMAT_VERSION,
    id: raceId(session, raw.round),
    year: session.year,
    round: raw.round,
    name: raw.name,
    circuit: session.circuit_short_name,
    country: session.country_name,
    sessionKey: session.session_key,
    t0: t0.toISOString(),
    dt: DT,
    samples,
    positionScale: scale,
    raceStart: round2(raceStart),
    raceEnd: round2(raceEnd),
    totalLaps,
    drivers: driverInfo,
  }
  return { manifest, track, timing, positions: posData, telemetry }
}

export function writeRace(built: BuiltRace, root: string, indexDate: string): string {
  const { manifest } = built
  const dir = join(root, manifest.id)
  const indexFile = join(root, 'index.json')
  const index: RaceIndex = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : { races: [] }
  // Keep a video link set earlier unless a new one is given.
  manifest.youtube ??= index.races.find((r) => r.id === manifest.id)?.youtube
  mkdirSync(join(dir, 'telemetry'), { recursive: true })
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1))
  writeFileSync(join(dir, 'track.json'), JSON.stringify(built.track))
  writeFileSync(join(dir, 'timing.json'), JSON.stringify(built.timing))
  writeFileSync(join(dir, 'positions.bin'), new Uint8Array(built.positions.buffer, built.positions.byteOffset, built.positions.byteLength))
  for (const [n, buf] of built.telemetry) writeFileSync(join(dir, 'telemetry', `${n}.bin`), buf)

  index.races = index.races.filter((r) => r.id !== manifest.id)
  index.races.push({ id: manifest.id, year: manifest.year, round: manifest.round, name: manifest.name, circuit: manifest.circuit, country: manifest.country, date: indexDate, ...(manifest.youtube ? { youtube: manifest.youtube } : {}) })
  index.races.sort((a, b) => b.date.localeCompare(a.date))
  writeFileSync(indexFile, JSON.stringify(index, null, 1))
  return dir
}

function pickTrackLap(laps: LapRow[], locs: Map<number, LocationRow[]>) {
  const candidates = laps
    .filter((l) => l.date_start && l.lap_duration && !l.is_pit_out_lap && l.lap_number > 1 && l.duration_sector_1 && l.duration_sector_2)
    .sort((a, b) => a.lap_duration! - b.lap_duration!)
    .slice(0, 15)
  for (const lap of candidates) {
    const from = new Date(lap.date_start!).getTime()
    const to = from + lap.lap_duration! * 1000
    const all = locs.get(lap.driver_number) ?? []
    const raw = all.filter((r) => {
      const t = new Date(r.date).getTime()
      return t > from && t < to && !(r.x === 0 && r.y === 0)
    })
    if (raw.length < lap.lap_duration! * 2.5) continue
    // Start exactly on the finish line: prepend the interpolated position at lap start.
    const start = interpolateAt(all, from)
    const points = [...(start ? [start] : []), ...raw.map((r) => ({ x: r.x, y: r.y, z: r.z }))]
    const first = points[0]
    const last = points[points.length - 1]
    if (Math.hypot(first.x - last.x, first.y - last.y) > 600) continue // >60 m gap: missing data
    return { lap, points }
  }
  return null
}

function interpolateAt(rows: LocationRow[], ms: number): TrackPoint | null {
  for (let i = 1; i < rows.length; i++) {
    const tb = new Date(rows[i].date).getTime()
    if (tb < ms) continue
    const a = rows[i - 1]
    const b = rows[i]
    const ta = new Date(a.date).getTime()
    if (tb - ta > 3000) return null
    const f = tb === ta ? 0 : (ms - ta) / (tb - ta)
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f }
  }
  return null
}

function packTelemetry(rows: CarDataRow[], rel: (iso: string) => number, samples: number): Uint8Array {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date))
  const t = sorted.map((r) => rel(r.date))
  const ch = (f: (r: CarDataRow) => number) => resampleHold(t, sorted.map(f), samples, DT)
  const buf = new ArrayBuffer(samples * 8)
  new Uint16Array(buf, 0, samples).set(ch((r) => Math.max(0, r.speed)))
  new Uint16Array(buf, samples * 2, samples).set(ch((r) => Math.max(0, r.rpm)))
  new Uint8Array(buf, samples * 4, samples).set(ch((r) => Math.max(0, r.n_gear)))
  new Uint8Array(buf, samples * 5, samples).set(ch((r) => Math.min(100, Math.max(0, r.throttle))))
  new Uint8Array(buf, samples * 6, samples).set(ch((r) => Math.min(100, Math.max(0, r.brake))))
  new Uint8Array(buf, samples * 7, samples).set(ch((r) => (r.drs >= 10 ? 2 : r.drs === 8 ? 1 : 0)))
  return new Uint8Array(buf)
}

function lastMovement(arr: Float32Array, dt: number): number | null {
  for (let i = arr.length / 3 - 2; i >= 0; i--) {
    const x0 = arr[i * 3],
      y0 = arr[i * 3 + 1],
      x1 = arr[(i + 1) * 3],
      y1 = arr[(i + 1) * 3 + 1]
    if (Number.isNaN(x0) || Number.isNaN(x1)) continue
    if (Math.hypot(x1 - x0, y1 - y0) / dt > 50) return round2((i + 1) * dt)
  }
  return null
}

const round1 = (v: number) => Math.round(v * 10) / 10
const round2 = (v: number) => Math.round(v * 100) / 100
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
