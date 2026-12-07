// Fetch one historical race from OpenF1 and write it in the app's format.
//
//   npm run fetch-race -- --year 2025 --list          list the season's races
//   npm run fetch-race -- --year 2025 --round 12
//   npm run fetch-race -- --session-key 9590
//
// Raw responses are cached in .cache/ so re-running only redoes the processing.
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { writeEnvironment } from './lib/environment.ts'
import { buildRace, raceId, timeWindow, writeRace, type RawRace } from './lib/build.ts'
import {
  multiviewerCircuit,
  openf1,
  openf1Windowed,
  type CarDataRow,
  type DriverRow,
  type IntervalRow,
  type LapRow,
  type LocationRow,
  type MeetingRow,
  type PitRow,
  type PositionRow,
  type RaceControlRow,
  type SessionRow,
  type StintRow,
} from './lib/openf1.ts'

const OUT_ROOT = join(process.cwd(), 'public', 'data')

const { values: args } = parseArgs({
  options: {
    year: { type: 'string' },
    round: { type: 'string' },
    'session-key': { type: 'string' },
    list: { type: 'boolean', default: false },
    'skip-telemetry': { type: 'boolean', default: false },
    youtube: { type: 'string' },
    lat: { type: 'string' }, // circuit centre for the OSM surroundings, if not in scripts/lib/osm.ts
    lon: { type: 'string' }, // exact video link for the race (optional)
  },
})

const log = (...a: unknown[]) => console.log(...a)

async function raceSessions(year: number) {
  const s = await openf1<SessionRow>('sessions', { year, session_name: 'Race' })
  return s.sort((a, b) => a.date_start.localeCompare(b.date_start))
}

async function main() {
  let session: SessionRow | undefined
  let round = 0

  if (args['session-key']) {
    ;[session] = await openf1<SessionRow>('sessions', { session_key: Number(args['session-key']) })
    if (!session) throw new Error('No such session')
    const races = await raceSessions(session.year)
    round = races.findIndex((s) => s.session_key === session!.session_key) + 1
  } else {
    if (!args.year) throw new Error('Give --year (and --round) or --session-key')
    const races = await raceSessions(Number(args.year))
    if (args.list || !args.round) {
      races.forEach((s, i) =>
        log(`${String(i + 1).padStart(2)}  ${s.date_start.slice(0, 10)}  ${s.circuit_short_name.padEnd(18)} ${s.country_name}  (session ${s.session_key})`),
      )
      return
    }
    round = Number(args.round)
    session = races[round - 1]
    if (!session) throw new Error(`Round ${round} not found; ${races.length} races in ${args.year}`)
  }

  const [meeting] = await openf1<MeetingRow>('meetings', { meeting_key: session.meeting_key })
  const name = meeting?.meeting_name ?? `${session.country_name} Grand Prix`
  log(`\n${name} ${session.year} (round ${round}, session ${session.session_key}) -> ${raceId(session, round)}`)

  const sk = session.session_key
  const drivers = await openf1<DriverRow>('drivers', { session_key: sk })
  const laps = await openf1<LapRow>('laps', { session_key: sk })
  const positions = await openf1<PositionRow>('position', { session_key: sk })
  const intervals = await openf1<IntervalRow>('intervals', { session_key: sk })
  const stints = await openf1<StintRow>('stints', { session_key: sk })
  const pits = await openf1<PitRow>('pit', { session_key: sk })
  const raceControl = await openf1<RaceControlRow>('race_control', { session_key: sk })
  log(`drivers ${drivers.length}, laps ${laps.length}, positions ${positions.length}, intervals ${intervals.length}, race control ${raceControl.length}`)

  const { t0, end } = timeWindow(session, laps)
  log(`window ${t0.toISOString()} .. ${end.toISOString()} (${((end.getTime() - t0.getTime()) / 60_000).toFixed(1)} min)`)

  const numbers = [...new Set(drivers.map((d) => d.driver_number))].sort((a, b) => a - b)
  const locations = new Map<number, LocationRow[]>()
  const carData = new Map<number, CarDataRow[]>()
  for (const [i, n] of numbers.entries()) {
    const code = drivers.find((d) => d.driver_number === n)?.name_acronym ?? n
    const progress = (what: string) => (done: number, total: number) =>
      process.stdout.write(`\r  [${i + 1}/${numbers.length}] ${code} ${what} ${Math.round((done / total) * 100)}%      `)
    locations.set(n, await openf1Windowed<LocationRow>('location', { session_key: sk, driver_number: n }, t0, end, 20, progress('location')))
    if (!args['skip-telemetry']) {
      carData.set(n, await openf1Windowed<CarDataRow>('car_data', { session_key: sk, driver_number: n }, t0, end, 20, progress('car_data')))
    }
  }
  process.stdout.write('\n')

  const circuit = await multiviewerCircuit(session.circuit_key, session.year)
  const raw: RawRace = { session, round, name, drivers, laps, positions, intervals, stints, pits, raceControl, locations, carData, circuit }
  const built = buildRace(raw, log)
  if (args.youtube) built.manifest.youtube = args.youtube
  const dir = writeRace(built, OUT_ROOT, session.date_start.slice(0, 10))
  log(`\nWrote ${dir}`)
  // Surroundings from OpenStreetMap; the race works without them.
  const centre = args.lat && args.lon ? { lat: Number(args.lat), lon: Number(args.lon) } : undefined
  await writeEnvironment(dir, centre, log).catch((e) => log(`No surroundings: ${e.message}`))
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
