// Minimal OpenF1 client: rate limited, retrying, with an on-disk cache so a
// re-run of the pipeline does not download the same data again.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE = 'https://api.openf1.org/v1'
const CACHE_DIR = join(process.cwd(), '.cache', 'openf1')
// The free tier allows roughly 3 requests/s and 30/min; stay a bit under.
const MIN_INTERVAL_MS = 2100

let lastRequest = 0

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class OpenF1Error extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

function buildUrl(endpoint: string, params: Record<string, string | number>): string {
  // OpenF1 filters like date>=... are written into the key, so build the query by hand.
  const parts = Object.entries(params).map(([k, v]) => {
    const m = /^(.*?)(>=|<=|>|<)$/.exec(k)
    if (m) return `${encodeURIComponent(m[1])}${m[2]}${encodeURIComponent(String(v))}`
    return `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`
  })
  return `${BASE}/${endpoint}${parts.length ? '?' + parts.join('&') : ''}`
}

export async function openf1<T = Record<string, unknown>>(
  endpoint: string,
  params: Record<string, string | number> = {},
  { cache = true }: { cache?: boolean } = {},
): Promise<T[]> {
  const url = buildUrl(endpoint, params)
  const file = join(CACHE_DIR, createHash('sha1').update(url).digest('hex') + '.json')
  if (cache && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as T[]

  for (let attempt = 0; ; attempt++) {
    const wait = lastRequest + MIN_INTERVAL_MS - Date.now()
    if (wait > 0) await sleep(wait)
    lastRequest = Date.now()

    let res: Response
    try {
      res = await fetch(url, { headers: { accept: 'application/json' } })
    } catch (e) {
      if (attempt >= 5) throw e
      await sleep(2000 * 2 ** attempt)
      continue
    }

    if (res.status === 429 || res.status >= 500) {
      if (attempt >= 6) throw new OpenF1Error(`${res.status} for ${url}`, res.status)
      const retryAfter = Number(res.headers.get('retry-after')) || 0
      await sleep(Math.max(retryAfter * 1000, 3000 * 2 ** attempt))
      continue
    }
    if (res.status === 404) {
      // OpenF1 answers 404 "No results found" for an empty result.
      return []
    }
    if (!res.ok) {
      const body = await res.text()
      throw new OpenF1Error(`${res.status} for ${url}: ${body.slice(0, 300)}`, res.status)
    }
    const data = (await res.json()) as T[]
    if (cache) {
      mkdirSync(CACHE_DIR, { recursive: true })
      writeFileSync(file, JSON.stringify(data))
    }
    return data
  }
}

/**
 * Fetch a high-rate endpoint (location, car_data) for one driver over [from, to],
 * split into windows. If a window is refused as too large (422), it is halved.
 */
export async function openf1Windowed<T extends { date: string }>(
  endpoint: string,
  params: Record<string, string | number>,
  from: Date,
  to: Date,
  windowMinutes = 20,
  onProgress?: (done: number, total: number) => void,
): Promise<T[]> {
  const out: T[] = []
  const total = to.getTime() - from.getTime()
  let start = from.getTime()
  let windowMs = windowMinutes * 60_000
  while (start < to.getTime()) {
    const end = Math.min(start + windowMs, to.getTime())
    try {
      const rows = await openf1<T>(endpoint, {
        ...params,
        'date>=': new Date(start).toISOString(),
        'date<': new Date(end).toISOString(),
      })
      out.push(...rows)
      start = end
      onProgress?.(start - from.getTime(), total)
    } catch (e) {
      if (e instanceof OpenF1Error && e.status === 422 && windowMs > 60_000) {
        windowMs = Math.floor(windowMs / 2)
        continue
      }
      throw e
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date))
  return out
}

export async function multiviewerCircuit(circuitKey: number, year: number): Promise<MultiviewerCircuit | null> {
  const file = join(CACHE_DIR, `mv-${circuitKey}-${year}.json`)
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  try {
    const res = await fetch(`https://api.multiviewer.app/api/v1/circuits/${circuitKey}/${year}`, {
      headers: { 'user-agent': 'f1-ar-personal' },
    })
    if (!res.ok) return null
    const data = (await res.json()) as MultiviewerCircuit
    mkdirSync(CACHE_DIR, { recursive: true })
    writeFileSync(file, JSON.stringify(data))
    return data
  } catch {
    return null
  }
}

export interface MultiviewerCircuit {
  corners?: { number: number; letter?: string; angle: number; trackPosition: { x: number; y: number } }[]
  marshalSectors?: { number: number; trackPosition: { x: number; y: number } }[]
  rotation?: number
  x?: number[]
  y?: number[]
}

// ---- Row types (only the fields we use) ----

export interface SessionRow {
  session_key: number
  meeting_key: number
  session_name: string
  session_type: string
  date_start: string
  date_end: string
  country_name: string
  circuit_short_name: string
  circuit_key: number
  location: string
  year: number
}
export interface MeetingRow {
  meeting_key: number
  meeting_name: string
  meeting_official_name: string
  date_start: string
}
export interface DriverRow {
  driver_number: number
  name_acronym: string
  full_name: string
  broadcast_name?: string
  team_name: string | null
  team_colour: string | null
}
export interface LocationRow {
  date: string
  driver_number: number
  x: number
  y: number
  z: number
}
export interface CarDataRow {
  date: string
  driver_number: number
  speed: number
  rpm: number
  n_gear: number
  throttle: number
  brake: number
  drs: number
}
export interface LapRow {
  driver_number: number
  lap_number: number
  date_start: string | null
  lap_duration: number | null
  duration_sector_1: number | null
  duration_sector_2: number | null
  duration_sector_3: number | null
  is_pit_out_lap: boolean
}
export interface PositionRow {
  date: string
  driver_number: number
  position: number
}
export interface IntervalRow {
  date: string
  driver_number: number
  gap_to_leader: number | string | null
  interval: number | string | null
}
export interface StintRow {
  driver_number: number
  stint_number: number
  lap_start: number
  lap_end: number
  compound: string | null
  tyre_age_at_start: number | null
}
export interface PitRow {
  date: string
  driver_number: number
  lap_number: number
  pit_duration: number | null
  lane_duration?: number | null
  stop_duration?: number | null
}
export interface RaceControlRow {
  date: string
  category: string
  flag: string | null
  message: string
  scope: string | null
  sector: number | null
  lap_number: number | null
  driver_number: number | null
}
