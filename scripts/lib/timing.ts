// Derived timing: track status timeline, race start detection.
import type { RaceControlMessage, TrackStatus, TrackStatusEntry } from '../../shared/format.ts'

export interface RaceControlInput {
  t: number
  category: string
  flag: string | null
  message: string
  scope: string | null
  sector: number | null
}

/**
 * Turn race control messages into a status timeline. `leaderLapStarts` (sorted
 * seconds) is used to end a safety car period when the leader crosses the line
 * after "SAFETY CAR IN THIS LAP", since there is no explicit message for that.
 */
export function buildTrackStatus(messages: RaceControlInput[], leaderLapStarts: number[], vscEndingSeconds = 12): TrackStatusEntry[] {
  type Ev = { t: number; apply: () => void }
  let status: TrackStatus = 'GREEN'
  const yellow = new Set<number>()
  const events: Ev[] = []

  const msgs = [...messages].sort((a, b) => a.t - b.t)
  for (const m of msgs) {
    const text = m.message.toUpperCase()
    const flag = (m.flag ?? '').toUpperCase()
    events.push({
      t: m.t,
      apply: () => {
        if (m.category === 'SafetyCar' || text.includes('SAFETY CAR')) {
          if (text.includes('VIRTUAL SAFETY CAR DEPLOYED')) status = 'VSC'
          else if (text.includes('VIRTUAL SAFETY CAR ENDING')) status = 'VSC_ENDING'
          else if (text.includes('SAFETY CAR DEPLOYED')) status = 'SC'
          else if (text.includes('SAFETY CAR IN THIS LAP')) status = 'SC_ENDING'
          return
        }
        if (flag === 'RED') {
          status = 'RED'
          return
        }
        if (flag === 'CHEQUERED') {
          status = 'CHEQUERED'
          yellow.clear()
          return
        }
        const scope = (m.scope ?? '').toUpperCase()
        if ((flag === 'YELLOW' || flag === 'DOUBLE YELLOW') && scope === 'SECTOR' && m.sector != null) {
          yellow.add(m.sector)
          return
        }
        if (flag === 'CLEAR' && scope === 'SECTOR' && m.sector != null) {
          yellow.delete(m.sector)
          return
        }
        if ((flag === 'GREEN' || flag === 'CLEAR') && scope === 'TRACK') {
          if (status === 'RED' || status === 'VSC_ENDING' || status === 'SC_ENDING' || status === 'YELLOW') status = 'GREEN'
          yellow.clear()
          return
        }
        if (flag === 'YELLOW' && scope === 'TRACK') {
          if (status === 'GREEN') status = 'YELLOW'
        }
      },
    })
  }

  // Resolve end-of-period transitions that have no explicit message.
  const out: TrackStatusEntry[] = []
  const push = (t: number) => {
    const entry = { t, status, yellowSectors: [...yellow].sort((a, b) => a - b) }
    const last = out[out.length - 1]
    if (last && last.status === entry.status && last.yellowSectors.join() === entry.yellowSectors.join()) return
    if (last && last.t === t) out.pop()
    out.push(entry)
  }
  push(0)
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    // Before applying this event, check whether a pending ending finished earlier.
    flushEndings(ev.t)
    ev.apply()
    push(ev.t)
  }
  flushEndings(Infinity)
  return out

  function flushEndings(until: number) {
    const last = out[out.length - 1]
    if (status === 'VSC_ENDING') {
      const t = last.t + vscEndingSeconds
      if (t <= until) {
        status = 'GREEN'
        push(t)
      }
    } else if (status === 'SC_ENDING') {
      const next = leaderLapStarts.find((s) => s > last.t)
      if (next != null && next <= until) {
        status = 'GREEN'
        push(next)
      }
    }
  }
}

/**
 * Lights out: the last moment before `before` at which at least `minStationary`
 * cars were standing still (on the grid), from resampled positions.
 */
export function detectRaceStart(
  perDriver: Float32Array[],
  dt: number,
  before: number,
  minStationary = 12,
  speedThreshold = 10, // units (1/10 m) per second, i.e. 1 m/s
): number | null {
  const samples = perDriver[0]?.length / 3
  const endIdx = Math.min(samples - 2, Math.floor(before / dt))
  for (let i = endIdx; i >= 0; i--) {
    let stationary = 0
    for (const arr of perDriver) {
      const x0 = arr[i * 3],
        y0 = arr[i * 3 + 1],
        x1 = arr[(i + 1) * 3],
        y1 = arr[(i + 1) * 3 + 1]
      if (Number.isNaN(x0) || Number.isNaN(x1)) continue
      const speed = Math.hypot(x1 - x0, y1 - y0) / dt
      if (speed < speedThreshold) stationary++
    }
    if (stationary >= minStationary) return (i + 1) * dt
  }
  return null
}

export function toRaceControl(rows: (RaceControlInput & { lap: number | null; driver: number | null })[]): RaceControlMessage[] {
  return rows
    .map((r) => ({ t: r.t, category: r.category, flag: r.flag, message: r.message, lap: r.lap, driver: r.driver }))
    .sort((a, b) => a.t - b.t)
}
