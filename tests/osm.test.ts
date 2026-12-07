import { describe, expect, it } from 'vitest'
import { buildRace } from '../scripts/lib/build.ts'
import { applyFit, classify, fitTrack, heightOf, invertFit, simplify, type Fit, type P2 } from '../scripts/lib/osm.ts'
import { syntheticRace } from './fixtures/synthetic.ts'

const { track } = buildRace(syntheticRace())
// The synthetic track is symmetric; add a bump on one side so mirroring can be told apart.
const centerM: P2[] = track.centerline.map((p) => {
  const x = p.x / 10
  const y = p.y / 10
  return { x: x > 0 ? x + 120 * Math.exp(-(((y - 150) / 80) ** 2)) : x, y }
})

describe('fitTrack', () => {
  for (const mirror of [false, true]) {
    it(`finds a known rotation and offset${mirror ? ' (mirrored)' : ''}`, { timeout: 30000 }, () => {
      const truth: Fit = { theta: 1.1, mirror, tx: 830, ty: -415, error: 0 }
      // OSM-like data: the same track moved and turned, split in pieces, with noise and an unrelated karting track.
      const moved = centerM.map((p, i) => {
        const q = applyFit(truth, p)
        return { x: q.x + Math.sin(i * 1.7) * 2, y: q.y + Math.cos(i * 2.3) * 2 }
      })
      const pieces = [moved.slice(0, 200), moved.slice(195)]
      const karting = Array.from({ length: 40 }, (_, i) => ({ x: 2500 + Math.cos(i / 6) * 60, y: 600 + Math.sin(i / 6) * 40 }))
      const fit = fitTrack(centerM, [...pieces, karting])
      expect(fit.mirror).toBe(mirror)
      expect(fit.error).toBeLessThan(5)
      // A point near the track lands where the true transform puts it.
      const p = { x: 120, y: -80 }
      const a = applyFit(fit, p)
      const b = applyFit(truth, p)
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(5)
      const back = invertFit(fit, a)
      expect(Math.hypot(back.x - p.x, back.y - p.y)).toBeLessThan(1e-6)
    })
  }
})

describe('OSM tags', () => {
  it('classifies elements', () => {
    expect(classify({ building: 'grandstand' })).toBe('grandstand')
    expect(classify({ man_made: 'grandstand' })).toBe('grandstand')
    expect(classify({ building: 'yes' })).toBe('building')
    expect(classify({ natural: 'water' })).toBe('water')
    expect(classify({ landuse: 'forest' })).toBe('wood')
    expect(classify({ highway: 'raceway' })).toBeNull()
  })
  it('takes the height from height, then levels, then a default', () => {
    expect(heightOf({ height: '21.5' }, 'building')).toBe(21.5)
    expect(heightOf({ height: '9,5 m' }, 'building')).toBe(9.5)
    expect(heightOf({ 'building:levels': '3' }, 'building')).toBeCloseTo(9.6)
    expect(heightOf({}, 'grandstand')).toBe(12)
    expect(heightOf({}, 'building')).toBe(7)
  })
  it('simplifies straight runs away', () => {
    const line = [0, 1, 2, 3, 4].map((x) => ({ x, y: 0 })).concat([{ x: 4, y: 4 }])
    expect(simplify(line, 0.1)).toEqual([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }])
  })
})
