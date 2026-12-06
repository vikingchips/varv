// A synthetic race in raw OpenF1 row format. Used by tests and for running the
// app without network (npm run demo-race). Not real data.
import type { RawRace } from '../../scripts/lib/build.ts'
import type {
  CarDataRow,
  DriverRow,
  IntervalRow,
  LapRow,
  LocationRow,
  PitRow,
  PositionRow,
  RaceControlRow,
  StintRow,
} from '../../scripts/lib/openf1.ts'

export const SYN = {
  laps: 10,
  drivers: 20,
  formation: 100, // seconds after session start
  lightsOut: 160, // seconds after session start
  sessionStart: Date.parse('2025-06-01T13:00:00Z'),
  baseLap: 90,
  pitDriver: 3, // index
  pitLap: 5,
  retireDriver: 19, // index
  retireAtLaps: 3.5,
  scLap: 6,
}

const TEAMS = [
  ['Red', 'e8002d'],
  ['Blue', '2f6bff'],
  ['Green', '229971'],
  ['Orange', 'ff8000'],
  ['Silver', '27f4d2'],
  ['Pink', 'ff87bc'],
  ['Purple', '6692ff'],
  ['White', 'b6babd'],
  ['Teal', '52e252'],
  ['Navy', '1868db'],
]

/** Closed curve sampled densely, with cumulative arc length (units 1/10 m). */
function buildCurve() {
  const N = 4000
  const pts: { x: number; y: number; z: number }[] = []
  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2
    pts.push({
      x: 8000 * Math.cos(th) + 1500 * Math.cos(2 * th) + 3000,
      y: 4500 * Math.sin(th) + 1000 * Math.sin(3 * th) - 2000,
      z: 150 * Math.sin(th) + 60 * Math.cos(2 * th) + 400,
    })
  }
  const cum = [0]
  for (let i = 1; i <= N; i++) {
    const a = pts[i - 1]
    const b = pts[i % N]
    cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y))
  }
  return { pts, cum, length: cum[N] }
}

const curve = buildCurve()
export const SYN_TRACK_LENGTH_UNITS = curve.length

function pointAt(d: number, lateral = 0) {
  const L = curve.length
  const s = ((d % L) + L) % L
  let lo = 0,
    hi = curve.pts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (curve.cum[mid] <= s) lo = mid
    else hi = mid - 1
  }
  const a = curve.pts[lo]
  const b = curve.pts[(lo + 1) % curve.pts.length]
  const f = (s - curve.cum[lo]) / (curve.cum[lo + 1] - curve.cum[lo])
  const p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f }
  if (lateral) {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
    p.x += (-(b.y - a.y) / len) * lateral
    p.y += ((b.x - a.x) / len) * lateral
  }
  return p
}

const iso = (ms: number) => new Date(ms).toISOString()

export function syntheticRace(): RawRace {
  const S = SYN.sessionStart
  const L = curve.length
  const lightsOut = S + SYN.lightsOut * 1000
  const lapTime = (k: number) => SYN.baseLap + 0.35 * k
  const grid = (k: number) => -80 * (k + 1)
  const raceDuration = SYN.laps * lapTime(0) + 120
  const end = lightsOut + raceDuration * 1000

  const drivers: DriverRow[] = Array.from({ length: SYN.drivers }, (_, k) => ({
    driver_number: k + 1,
    name_acronym: `D${String(k + 1).padStart(2, '0')}`,
    full_name: `Driver ${k + 1}`,
    team_name: TEAMS[k >> 1][0],
    team_colour: TEAMS[k >> 1][1],
  }))

  /** Distance along the track of car k at time ms (null = no position). */
  const finishTime = (k: number) => lightsOut + ((SYN.laps * L - grid(k)) / L) * lapTime(k) * 1000
  const leaderFinish = finishTime(0)
  function dist(k: number, ms: number): number | null {
    const tS = (ms - S) / 1000
    if (tS < 0) return grid(k)
    if (tS < SYN.formation) return grid(k) + (L * tS) / SYN.formation
    if (ms < lightsOut) return grid(k)
    const d = grid(k) + (L / lapTime(k)) * ((ms - lightsOut) / 1000)
    if (k === SYN.retireDriver && d > SYN.retireAtLaps * L) {
      const stopAt = lightsOut + ((SYN.retireAtLaps * L - grid(k)) / L) * lapTime(k) * 1000
      return ms - stopAt < 30_000 ? SYN.retireAtLaps * L : null
    }
    // After the leader finishes, each car stops after crossing the line once more.
    if (ms > leaderFinish) {
      const lapsDone = Math.floor(d / L)
      const atLeaderFinish = grid(k) + (L / lapTime(k)) * ((leaderFinish - lightsOut) / 1000)
      const lastLine = (Math.floor(atLeaderFinish / L) + 1) * L
      if (lapsDone * L >= lastLine) return ms - finishTime(k) < 60_000 ? Math.min(d, lastLine + 2000) : null
    }
    return d
  }
  const lateralAt = (k: number, d: number) => {
    if (k !== SYN.pitDriver) return 0
    const c = SYN.pitLap * L
    const off = d - c
    if (Math.abs(off) > 1500) return 0
    return 160 * Math.min(1, (1500 - Math.abs(off)) / 300)
  }

  const locations = new Map<number, LocationRow[]>()
  const carData = new Map<number, CarDataRow[]>()
  const t0 = S - 60_000
  for (let k = 0; k < SYN.drivers; k++) {
    const locs: LocationRow[] = []
    const cars: CarDataRow[] = []
    for (let ms = t0; ms < end; ms += 270 + ((k * 7) % 11)) {
      const d = dist(k, ms)
      const n = k + 1
      if (d == null) {
        locs.push({ date: iso(ms), driver_number: n, x: 0, y: 0, z: 0 })
        continue
      }
      const p = pointAt(d, lateralAt(k, d))
      locs.push({ date: iso(ms), driver_number: n, x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) })
      const moving = ms >= lightsOut && d < SYN.laps * L + 2000
      const speed = moving ? Math.round(((L / lapTime(k)) * 0.36) * (1 + 0.15 * Math.sin(d / 900))) : 0
      cars.push({
        date: iso(ms),
        driver_number: n,
        speed,
        rpm: moving ? 9000 + Math.round(2500 * Math.sin(d / 900)) : 4000,
        n_gear: moving ? 5 + Math.round(2 * Math.sin(d / 900)) : 0,
        throttle: moving ? (Math.sin(d / 900) > -0.6 ? 100 : 0) : 0,
        brake: moving && Math.sin(d / 900) < -0.6 ? 100 : 0,
        drs: moving && Math.sin(d / 900) > 0.8 ? 12 : 0,
      })
    }
    locations.set(k + 1, locs)
    carData.set(k + 1, cars)
  }

  const laps: LapRow[] = []
  for (let k = 0; k < SYN.drivers; k++) {
    for (let lap = 1; lap <= SYN.laps; lap++) {
      const startD = lap === 1 ? grid(k) : (lap - 1) * L
      const startMs = lightsOut + ((startD - grid(k)) / L) * lapTime(k) * 1000
      if (dist(k, startMs + 1) == null) break
      if (k === SYN.retireDriver && lap > SYN.retireAtLaps + 1) break
      const dur = lap === 1 ? null : lapTime(k)
      laps.push({
        driver_number: k + 1,
        lap_number: lap,
        date_start: lap === 1 ? null : iso(startMs),
        lap_duration: dur,
        duration_sector_1: dur && dur / 3,
        duration_sector_2: dur && dur / 3,
        duration_sector_3: dur && dur / 3,
        is_pit_out_lap: k === SYN.pitDriver && lap === SYN.pitLap + 1,
      })
    }
  }

  const positions: PositionRow[] = drivers.map((d, k) => ({ date: iso(S - 30_000), driver_number: d.driver_number, position: k + 1 }))
  // The retired car drops to last.
  const retireMs = lightsOut + ((SYN.retireAtLaps * L - grid(SYN.retireDriver)) / L) * lapTime(SYN.retireDriver) * 1000
  positions.push({ date: iso(retireMs + 20_000), driver_number: SYN.retireDriver + 1, position: SYN.drivers })

  const intervals: IntervalRow[] = []
  for (let ms = lightsOut + 4000; ms < leaderFinish; ms += 4000) {
    for (let k = 0; k < SYN.drivers; k++) {
      intervals.push({
        date: iso(ms),
        driver_number: k + 1,
        gap_to_leader: k === 0 ? 0 : Math.round(((ms - lightsOut) / 1000 / lapTime(0)) * 0.35 * k * 1000) / 1000 + k * 0.3,
        interval: k === 0 ? 0 : 0.65,
      })
    }
  }

  const stints: StintRow[] = drivers.flatMap((d, k) =>
    k === SYN.pitDriver
      ? [
          { driver_number: d.driver_number, stint_number: 1, lap_start: 1, lap_end: SYN.pitLap, compound: 'MEDIUM', tyre_age_at_start: 0 },
          { driver_number: d.driver_number, stint_number: 2, lap_start: SYN.pitLap + 1, lap_end: SYN.laps, compound: 'HARD', tyre_age_at_start: 0 },
        ]
      : [{ driver_number: d.driver_number, stint_number: 1, lap_start: 1, lap_end: SYN.laps, compound: k % 3 === 0 ? 'SOFT' : 'MEDIUM', tyre_age_at_start: k % 4 }],
  )

  const pitEntryD = SYN.pitLap * L - 1500
  const pitEntryMs = lightsOut + ((pitEntryD - grid(SYN.pitDriver)) / L) * lapTime(SYN.pitDriver) * 1000
  const pits: PitRow[] = [{ date: iso(pitEntryMs), driver_number: SYN.pitDriver + 1, lap_number: SYN.pitLap, pit_duration: 22.1, lane_duration: 22.1, stop_duration: 2.4 }]

  const leaderLapStart = (lap: number) => lightsOut + (((lap - 1) * L - grid(0)) / L) * lapTime(0) * 1000
  const rc = (ms: number, category: string, flag: string | null, message: string, extra: Partial<RaceControlRow> = {}): RaceControlRow => ({
    date: iso(ms),
    category,
    flag,
    message,
    scope: null,
    sector: null,
    lap_number: null,
    driver_number: null,
    ...extra,
  })
  const raceControl: RaceControlRow[] = [
    rc(S - 5000, 'Flag', 'GREEN', 'GREEN LIGHT - PIT EXIT OPEN', { scope: 'Track' }),
    rc(leaderLapStart(3) + 20_000, 'Flag', 'YELLOW', 'YELLOW IN TRACK SECTOR 4', { scope: 'Sector', sector: 4, lap_number: 3 }),
    rc(leaderLapStart(3) + 50_000, 'Flag', 'CLEAR', 'CLEAR IN TRACK SECTOR 4', { scope: 'Sector', sector: 4, lap_number: 3 }),
    rc(leaderLapStart(SYN.scLap) + 30_000, 'SafetyCar', null, 'SAFETY CAR DEPLOYED', { lap_number: SYN.scLap }),
    rc(leaderLapStart(SYN.scLap + 1) + 30_000, 'SafetyCar', null, 'SAFETY CAR IN THIS LAP', { lap_number: SYN.scLap + 1 }),
    rc(leaderFinish, 'Flag', 'CHEQUERED', 'CHEQUERED FLAG', { scope: 'Track', lap_number: SYN.laps }),
  ]

  // Marshal sector starts spread along the track.
  const marshalSectors = Array.from({ length: 8 }, (_, i) => ({ number: i + 1, trackPosition: pointAt((i / 8) * L + 100) }))
  const corners = Array.from({ length: 6 }, (_, i) => ({ number: i + 1, angle: 0, trackPosition: pointAt(((i + 0.5) / 6) * L) }))

  return {
    session: {
      session_key: 1,
      meeting_key: 1,
      session_name: 'Race',
      session_type: 'Race',
      date_start: iso(S),
      date_end: iso(S + 2 * 3600_000),
      country_name: 'Testland',
      circuit_short_name: 'Syntetisk',
      circuit_key: 0,
      location: 'Testland',
      year: 2025,
    },
    round: 0,
    name: 'Syntetiskt testrace',
    drivers,
    laps,
    positions,
    intervals,
    stints,
    pits,
    raceControl,
    locations,
    carData,
    circuit: { corners, marshalSectors, rotation: 0 },
  }
}
