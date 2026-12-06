import { describe, expect, it } from 'vitest'
import { NO_POSITION, telemetryViews } from '../shared/format.ts'
import { buildRace, DT } from '../scripts/lib/build.ts'
import { quantizePositions, resampleHold, resamplePositions } from '../scripts/lib/resample.ts'
import { buildTrackStatus } from '../scripts/lib/timing.ts'
import { marshalSectorRanges } from '../scripts/lib/track.ts'
import { carPositionAt, currentLap, inPitAt, leaderLapStarts, standingsAt, trackStatusAt, tyreAt } from '../src/data/raceState.ts'
import { SYN, SYN_TRACK_LENGTH_UNITS, syntheticRace } from './fixtures/synthetic.ts'

const raw = syntheticRace()
const built = buildRace(raw)
const { manifest, track, timing } = built
const t0Ms = Date.parse(manifest.t0)
const rel = (ms: number) => (ms - t0Ms) / 1000
const lightsOut = rel(SYN.sessionStart + SYN.lightsOut * 1000)

describe('buildRace (synthetic race)', () => {
  it('writes consistent sizes', () => {
    expect(manifest.drivers).toHaveLength(SYN.drivers)
    expect(built.positions.length).toBe(SYN.drivers * manifest.samples * 3)
    expect(manifest.dt).toBe(DT)
    expect(manifest.totalLaps).toBe(SYN.laps)
  })

  it('builds a track of the right length with pit lane, sectors, corners', () => {
    expect(track.lengthMeters).toBeGreaterThan((SYN_TRACK_LENGTH_UNITS / 10) * 0.97)
    expect(track.lengthMeters).toBeLessThan((SYN_TRACK_LENGTH_UNITS / 10) * 1.03)
    expect(track.pitlane.length).toBeGreaterThan(10)
    const n = track.centerline.length
    expect(track.sectorStarts[0]).toBeGreaterThan(n * 0.25)
    expect(track.sectorStarts[1]).toBeGreaterThan(track.sectorStarts[0])
    expect(track.corners).toHaveLength(6)
    expect(track.marshalSectors).toHaveLength(8)
    // Centred: bounding box around 0
    const xs = track.centerline.map((p) => p.x)
    expect(Math.abs(Math.max(...xs) + Math.min(...xs))).toBeLessThan(5)
    expect(Math.min(...track.centerline.map((p) => p.z))).toBeGreaterThanOrEqual(0)
  })

  it('detects lights out and the chequered flag', () => {
    expect(Math.abs(manifest.raceStart - lightsOut)).toBeLessThan(1)
    expect(manifest.raceEnd).toBeGreaterThan(lightsOut + SYN.laps * SYN.baseLap * 0.95)
  })

  it('places cars on the track and hides retired cars', () => {
    const p = { x: 0, y: 0, z: 0 }
    const t = lightsOut + 200
    for (let i = 0; i < SYN.drivers - 1; i++) {
      expect(carPositionAt(built.positions, manifest, i, t, p)).toBe(true)
      const nearest = Math.min(...track.centerline.map((c) => Math.hypot(c.x - p.x, c.y - p.y)))
      expect(nearest).toBeLessThan(30) // within 3 m of the centre line
    }
    const retired = timing.drivers[SYN.retireDriver]
    expect(retired.retiredAt).not.toBeNull()
    expect(carPositionAt(built.positions, manifest, SYN.retireDriver, manifest.raceEnd - 10, p)).toBe(false)
  })

  it('answers standings, laps, tyres and pit state', () => {
    const mid = lightsOut + 4.5 * SYN.baseLap
    const rows = standingsAt(manifest, timing, mid)
    expect(rows[0].driver.code).toBe('D01')
    expect(rows[0].lap).toBe(5)
    const late = standingsAt(manifest, timing, manifest.raceEnd - 5)
    expect(late[late.length - 1].driver.number).toBe(SYN.retireDriver + 1)
    expect(late[late.length - 1].retired).toBe(true)

    const pd = timing.drivers[SYN.pitDriver]
    expect(tyreAt(pd, lightsOut + 2 * SYN.baseLap)?.compound).toBe('MEDIUM')
    expect(tyreAt(pd, lightsOut + 7.5 * SYN.baseLap)?.compound).toBe('HARD')
    expect(inPitAt(pd, pd.pits[0].t + 5)).toBe(true)
    expect(inPitAt(pd, pd.pits[0].t - 5)).toBe(false)
    expect(currentLap(timing.drivers[0], lightsOut - 10)).toBe(0)
    expect(leaderLapStarts(manifest, timing)).toHaveLength(SYN.laps)
  })

  it('derives track status: yellow sector, safety car and its end', () => {
    const statuses = timing.trackStatus.map((s) => s.status)
    expect(statuses).toContain('SC')
    expect(statuses).toContain('SC_ENDING')
    expect(statuses[statuses.length - 1]).toBe('CHEQUERED')
    const scEnd = timing.trackStatus.findIndex((s) => s.status === 'SC_ENDING')
    expect(timing.trackStatus[scEnd + 1].status).toBe('GREEN')
    expect(timing.trackStatus.some((s) => s.yellowSectors.includes(4))).toBe(true)
    expect(trackStatusAt(timing, lightsOut + 10).status).toBe('GREEN')
  })

  it('packs telemetry', () => {
    const buf = built.telemetry.get(1)!
    const tel = telemetryViews(buf.buffer as ArrayBuffer, manifest.samples)
    const i = Math.round((lightsOut + 100) / DT)
    expect(tel.speed[i]).toBeGreaterThan(100)
    expect(tel.gear[i]).toBeGreaterThan(0)
  })
})

describe('resampling', () => {
  it('interpolates linearly and leaves gaps empty', () => {
    const out = resamplePositions(
      [
        { t: 0, x: 0, y: 0, z: 0.5 },
        { t: 1, x: 10, y: 20, z: 0.5 },
        { t: 10, x: 100, y: 100, z: 0.5 },
      ],
      12,
      0.5,
    )
    expect(out[3]).toBeCloseTo(5) // t=0.5
    expect(out[4]).toBeCloseTo(10)
    expect(Number.isNaN(out[3 * 4])).toBe(true) // t=2 lies in a 9 s gap
  })

  it('round-trips quantization', () => {
    const a = new Float32Array([100, 200, 30, NaN, NaN, NaN])
    const { data, scale } = quantizePositions([a], { x: 50, y: 50, z: 0 }, NO_POSITION)
    expect(scale).toBe(1)
    expect([...data]).toEqual([50, 150, 30, NO_POSITION, NO_POSITION, NO_POSITION])
  })

  it('holds values and expires them', () => {
    const v = resampleHold([0, 1], [5, 7], 8, 1, 3)
    expect([...v]).toEqual([5, 7, 7, 7, 7, 0, 0, 0])
  })
})

describe('track helpers', () => {
  it('turns marshal sector starts into wrapping ranges', () => {
    const line = Array.from({ length: 10 }, (_, i) => ({ x: i * 10, y: 0, z: 0 }))
    const r = marshalSectorRanges(line, [
      { number: 2, x: 50, y: 0 },
      { number: 1, x: 10, y: 0 },
    ])
    expect(r).toEqual([
      { number: 1, from: 1, to: 4 },
      { number: 2, from: 5, to: 0 },
    ])
  })

  it('ends a VSC after a delay and red flag on green', () => {
    const s = buildTrackStatus(
      [
        { t: 10, category: 'SafetyCar', flag: null, message: 'VIRTUAL SAFETY CAR DEPLOYED', scope: null, sector: null },
        { t: 50, category: 'SafetyCar', flag: null, message: 'VIRTUAL SAFETY CAR ENDING', scope: null, sector: null },
        { t: 100, category: 'Flag', flag: 'RED', message: 'RED FLAG', scope: 'Track', sector: null },
        { t: 200, category: 'Flag', flag: 'GREEN', message: 'TRACK CLEAR', scope: 'Track', sector: null },
      ],
      [],
    )
    expect(s.map((e) => [e.t, e.status])).toEqual([
      [0, 'GREEN'],
      [10, 'VSC'],
      [50, 'VSC_ENDING'],
      [62, 'GREEN'],
      [100, 'RED'],
      [200, 'GREEN'],
    ])
  })
})
