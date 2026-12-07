import { telemetryViews, type EnvironmentData, type RaceIndex, type RaceManifest, type Telemetry, type TimingData, type TrackData } from '../../shared/format.ts'

export interface Race {
  manifest: RaceManifest
  track: TrackData
  timing: TimingData
  /** Int16 [driver][sample][x,y,z]; see shared/format.ts */
  positions: Int16Array
}

const base = () => `${import.meta.env.BASE_URL}data`

async function json<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.json() as Promise<T>
}

export function loadIndex(): Promise<RaceIndex> {
  return json<RaceIndex>(`${base()}/index.json`)
}

export async function loadRace(id: string): Promise<Race> {
  const dir = `${base()}/${id}`
  const [manifest, track, timing, buf] = await Promise.all([
    json<RaceManifest>(`${dir}/manifest.json`),
    json<TrackData>(`${dir}/track.json`),
    json<TimingData>(`${dir}/timing.json`),
    fetch(`${dir}/positions.bin`).then((r) => {
      if (!r.ok) throw new Error(`${r.status} positions.bin`)
      return r.arrayBuffer()
    }),
  ])
  return { manifest, track, timing, positions: new Int16Array(buf) }
}

const telemetryCache = new Map<string, Promise<Telemetry | null>>()

export function loadTelemetry(race: Race, driver: number): Promise<Telemetry | null> {
  const key = `${race.manifest.id}/${driver}`
  let p = telemetryCache.get(key)
  if (!p) {
    p = fetch(`${base()}/${race.manifest.id}/telemetry/${driver}.bin`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? telemetryViews(b, race.manifest.samples) : null))
      .catch(() => null)
    telemetryCache.set(key, p)
  }
  return p
}

/** Surroundings from OpenStreetMap, if the race has them; loaded after the race itself. */
export function loadEnvironment(race: Race): Promise<EnvironmentData | null> {
  if (!race.manifest.environment) return Promise.resolve(null)
  return json<EnvironmentData>(`${base()}/${race.manifest.id}/environment.json`).catch(() => null)
}
