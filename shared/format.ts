// Data format shared by the fetch pipeline (scripts/) and the app (src/).
// One race lives in public/data/<id>/ as:
//   manifest.json  (RaceManifest)
//   track.json     (TrackData)
//   timing.json    (TimingData)
//   positions.bin  (Int16, see POSITIONS_LAYOUT)
//   telemetry/<driverNumber>.bin (see TELEMETRY_LAYOUT)
//
// Times are seconds relative to manifest.t0 (an ISO timestamp).
// Coordinates are OpenF1/livetiming units (1/10 m), centred on the track's
// bounding box centre: x east, y north, z up.

export const FORMAT_VERSION = 1

/** Value written into positions.bin when a car has no position (retired, not on track, data gap). */
export const NO_POSITION = -32768

export interface RaceIndexEntry {
  id: string
  year: number
  round: number
  name: string // e.g. "Italian Grand Prix"
  circuit: string // e.g. "Monza"
  country: string
  date: string // ISO date of the race
  /** optional exact video link; without it the app links to a search on F1's YouTube channel */
  youtube?: string
}

export interface RaceIndex {
  races: RaceIndexEntry[]
}

export interface DriverInfo {
  number: number
  code: string // three-letter acronym, e.g. "VER"
  name: string
  team: string
  color: string // "#rrggbb"
}

export interface RaceManifest {
  formatVersion: number
  id: string
  year: number
  round: number
  name: string
  circuit: string
  country: string
  sessionKey: number
  youtube?: string
  /** true when environment.json (buildings etc. from OpenStreetMap) exists */
  environment?: boolean
  t0: string // ISO timestamp of sample 0
  dt: number // seconds between samples
  samples: number // samples per driver
  /** Multiply an Int16 value in positions.bin by this to get 1/10 m units. */
  positionScale: number
  /** Seconds (relative to t0) of lights out, detected from the data. */
  raceStart: number
  /** Seconds (relative to t0) when the winner took the chequered flag. */
  raceEnd: number
  totalLaps: number
  /** Order of drivers in positions.bin. */
  drivers: DriverInfo[]
}

/** positions.bin: Int16Array of length drivers.length * samples * 3, laid out [driver][sample][x,y,z]. */
export const POSITIONS_LAYOUT = 'int16 [driver][sample][x,y,z]'

/**
 * telemetry/<n>.bin: struct of arrays over `samples` entries:
 *   speed    Uint16[samples] km/h
 *   rpm      Uint16[samples]
 *   gear     Uint8[samples]
 *   throttle Uint8[samples] 0..100
 *   brake    Uint8[samples] 0..100
 *   drs      Uint8[samples] 0 off, 1 available/eligible, 2 open
 */
export const TELEMETRY_BYTES_PER_SAMPLE = 2 + 2 + 1 + 1 + 1 + 1

export function telemetryViews(buffer: ArrayBuffer, samples: number) {
  let o = 0
  const speed = new Uint16Array(buffer, o, samples)
  o += samples * 2
  const rpm = new Uint16Array(buffer, o, samples)
  o += samples * 2
  const gear = new Uint8Array(buffer, o, samples)
  o += samples
  const throttle = new Uint8Array(buffer, o, samples)
  o += samples
  const brake = new Uint8Array(buffer, o, samples)
  o += samples
  const drs = new Uint8Array(buffer, o, samples)
  return { speed, rpm, gear, throttle, brake, drs }
}

export type Telemetry = ReturnType<typeof telemetryViews>

export interface TrackPoint {
  x: number
  y: number
  z: number
}

export interface TrackData {
  /** Closed loop centre line, ~5 m spacing, starting at the finish line. */
  centerline: TrackPoint[]
  /** Pit lane polyline from entry to exit (may be empty if it could not be derived). */
  pitlane: TrackPoint[]
  /** Indices into centerline where sector 2 and sector 3 start (sector 1 starts at 0). */
  sectorStarts: [number, number]
  corners: { number: number; letter?: string; index: number; x: number; y: number }[]
  /** Marshal sectors (for yellow flag display): each covers centerline[from..to] (wrapping). */
  marshalSectors: { number: number; from: number; to: number }[]
  /** Suggested rotation in degrees (from MultiViewer) so the map looks like the usual TV map. */
  rotation: number
  /** Track length in metres, measured along the centre line. */
  lengthMeters: number
}

export type TrackStatus = 'GREEN' | 'YELLOW' | 'SC' | 'SC_ENDING' | 'VSC' | 'VSC_ENDING' | 'RED' | 'CHEQUERED'

export interface TrackStatusEntry {
  t: number
  status: TrackStatus
  /** Marshal sectors with yellow / double yellow at this time. */
  yellowSectors: number[]
}

export interface RaceControlMessage {
  t: number
  category: string
  flag: string | null
  message: string
  lap: number | null
  driver: number | null
}

export interface StintData {
  stint: number
  lapStart: number
  lapEnd: number
  compound: string // SOFT, MEDIUM, HARD, INTERMEDIATE, WET, UNKNOWN
  ageAtStart: number
}

export interface PitStopData {
  t: number // pit entry (seconds rel t0)
  lap: number
  laneDuration: number | null // seconds in the pit lane
  stopDuration: number | null // stationary time if known
}

export interface DriverTiming {
  number: number
  /** Start times of each lap, index 0 = lap 1. null if unknown. */
  lapStarts: (number | null)[]
  lapDurations: (number | null)[]
  /** Position changes: [t, position][] sorted by t. */
  positions: [number, number][]
  /** Gap/interval updates: [t, gapToLeader, interval][]; gaps are seconds, or strings such as "+1 LAP". */
  gaps: [number, number | string | null, number | string | null][]
  stints: StintData[]
  pits: PitStopData[]
  /** Seconds at which the car stopped for good (retired), if it did. */
  retiredAt: number | null
}

export interface TimingData {
  drivers: DriverTiming[]
  trackStatus: TrackStatusEntry[]
  raceControl: RaceControlMessage[]
}

/** Link to the race on YouTube: the stored video, else a search on the official F1 channel. */
export function youtubeLink(r: { year: number; name: string; youtube?: string }): string {
  return r.youtube ?? `https://www.youtube.com/@Formula1/search?query=${encodeURIComponent(`${r.year} ${r.name} race highlights`)}`
}

// ---------- environment.json: surroundings from OpenStreetMap ----------

export type EnvKind = 'building' | 'grandstand' | 'wood' | 'water'

export interface EnvFeature {
  kind: EnvKind
  /** metres above the ground (0 for water) */
  height: number
  /** footprint, counter-clockwise, flat [x0, y0, x1, y1, …] in track units (1/10 m) */
  points: number[]
}

export interface EnvironmentData {
  attribution: string
  /** RMS distance (m) between our centre line and the OSM race track after fitting */
  fitError: number
  features: EnvFeature[]
}

/** Margin of the base plate around the track, in model metres at table size (0.8 m). */
export const PLATE_MARGIN = 0.1
