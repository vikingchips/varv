// Surroundings from OpenStreetMap: buildings, grandstands, woods and water
// around a circuit, fitted onto our track coordinates.
//
// Our track has no latitude/longitude (OpenF1 positions are local, in 1/10 m),
// so the OSM race track (highway=raceway) is fitted onto our centre line with a
// rigid 2D transform (rotation, translation, optional mirroring; the scale is
// known: metres). The same transform then brings every OSM object onto the model.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EnvironmentData, EnvFeature, EnvKind, TrackData } from '../../shared/format.ts'
import { resampleByLength } from './track.ts'

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors (ODbL)'

/** Approximate centre of each circuit (manifest.circuit), to find it in OSM. */
export const CIRCUIT_CENTRES: Record<string, { lat: number; lon: number }> = {
  Melbourne: { lat: -37.8497, lon: 144.968 },
  Silverstone: { lat: 52.0786, lon: -1.0169 },
  Zandvoort: { lat: 52.3888, lon: 4.5409 },
  Monza: { lat: 45.6156, lon: 9.2811 },
  'Spa-Francorchamps': { lat: 50.4372, lon: 5.9714 },
  Suzuka: { lat: 34.8431, lon: 136.5407 },
  Interlagos: { lat: -23.7036, lon: -46.6997 },
  Spielberg: { lat: 47.2197, lon: 14.7647 },
  Hungaroring: { lat: 47.5789, lon: 19.2486 },
  Montreal: { lat: 45.5, lon: -73.5228 },
  Catalunya: { lat: 41.57, lon: 2.2611 },
  Imola: { lat: 44.3439, lon: 11.7167 },
  Sakhir: { lat: 26.0325, lon: 50.5106 },
  Shanghai: { lat: 31.3389, lon: 121.22 },
  Austin: { lat: 30.1328, lon: -97.6411 },
}

// ---------- geometry ----------

export interface P2 {
  x: number
  y: number
}

/** Local metres east (x) / north (y) of an origin; fine over a few km. */
export function project(lat: number, lon: number, lat0: number, lon0: number): P2 {
  const R = 6371008.8
  const rad = Math.PI / 180
  return { x: (lon - lon0) * rad * R * Math.cos(lat0 * rad), y: (lat - lat0) * rad * R }
}

export function unproject(p: P2, lat0: number, lon0: number): { lat: number; lon: number } {
  const R = 6371008.8
  const rad = Math.PI / 180
  return { lat: lat0 + p.y / R / rad, lon: lon0 + p.x / (R * Math.cos(lat0 * rad)) / rad }
}

/** Rigid transform from track metres to OSM metres: p' = R(θ)·M·p + t, M mirrors y when `mirror`. */
export interface Fit {
  theta: number
  mirror: boolean
  /** OSM metres per track metre (≈ 1; OpenF1 units are only roughly 1/10 m) */
  scale?: number
  tx: number
  ty: number
  /** RMS distance (m) of the best 80 % of centre-line points to the OSM race track */
  error: number
  /** share of centre-line points within 15 m of the OSM race track */
  inliers?: number
}

export function applyFit(f: Fit, p: P2): P2 {
  const k = f.scale ?? 1
  const y = f.mirror ? -p.y : p.y
  const c = Math.cos(f.theta) * k
  const s = Math.sin(f.theta) * k
  return { x: c * p.x - s * y + f.tx, y: s * p.x + c * y + f.ty }
}

export function invertFit(f: Fit, q: P2): P2 {
  const k = f.scale ?? 1
  const x = (q.x - f.tx) / k
  const y = (q.y - f.ty) / k
  const c = Math.cos(f.theta)
  const s = Math.sin(f.theta)
  const px = c * x + s * y
  const py = -s * x + c * y
  return { x: px, y: f.mirror ? -py : py }
}

/** Grid for nearest-point queries. */
class PointGrid {
  private cells = new Map<string, P2[]>()
  constructor(
    points: P2[],
    private size: number,
  ) {
    for (const p of points) {
      const k = this.key(Math.floor(p.x / size), Math.floor(p.y / size))
      let c = this.cells.get(k)
      if (!c) this.cells.set(k, (c = []))
      c.push(p)
    }
  }
  private key(i: number, j: number) {
    return `${i},${j}`
  }
  /** Nearest point within `rings` cells, or null. */
  nearest(p: P2, rings = 3): { p: P2; d2: number } | null {
    const ci = Math.floor(p.x / this.size)
    const cj = Math.floor(p.y / this.size)
    let best: P2 | null = null
    let bestD = Infinity
    for (let r = 0; r <= rings; r++) {
      for (let i = ci - r; i <= ci + r; i++)
        for (let j = cj - r; j <= cj + r; j++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue
          for (const q of this.cells.get(this.key(i, j)) ?? []) {
            const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2
            if (d < bestD) ((bestD = d), (best = q))
          }
        }
      // a point in ring r is at most (r+1)·size away; one more ring can still be closer
      if (best && bestD <= (r * this.size) ** 2) break
    }
    return best ? { p: best, d2: bestD } : null
  }
}

const TRIM = 0.8
const FAR = 200 // m: pairs farther than this are ignored

/** One ICP run from a start transform; returns the refined fit. */
function icp(src: P2[], grid: PointGrid, start: Fit, iterations: number, withScale = false): Fit {
  let f = { ...start }
  for (let it = 0; it < iterations; it++) {
    const pairs: { a: P2; b: P2; d2: number }[] = []
    for (const p of src) {
      const m = f.mirror ? { x: p.x, y: -p.y } : p
      const q = applyFit(f, p)
      const n = grid.nearest(q, Math.ceil(FAR / 40))
      if (n && n.d2 < FAR * FAR) pairs.push({ a: m, b: n.p, d2: n.d2 })
    }
    if (pairs.length < src.length * 0.3) return { ...f, error: Infinity, inliers: 0 }
    const inliers = pairs.filter((u) => u.d2 < 15 * 15).length / src.length
    pairs.sort((u, v) => u.d2 - v.d2)
    const use = pairs.slice(0, Math.max(3, Math.floor(pairs.length * TRIM)))
    // 2D Kabsch: best rotation + translation from mirrored source points `a` to targets `b`.
    let ax = 0, ay = 0, bx = 0, by = 0
    for (const { a, b } of use) ((ax += a.x), (ay += a.y), (bx += b.x), (by += b.y))
    ax /= use.length; ay /= use.length; bx /= use.length; by /= use.length
    let sxy = 0, sxx = 0, saa = 0
    for (const { a, b } of use) {
      const px = a.x - ax, py = a.y - ay, qx = b.x - bx, qy = b.y - by
      sxx += px * qx + py * qy
      sxy += px * qy - py * qx
      saa += px * px + py * py
    }
    const theta = Math.atan2(sxy, sxx)
    // Similarity (Umeyama) with the scale kept near 1.
    const k = withScale ? Math.min(1.1, Math.max(0.9, Math.hypot(sxx, sxy) / saa)) : 1
    const c = Math.cos(theta) * k, s = Math.sin(theta) * k
    f = { theta, mirror: f.mirror, scale: k, tx: bx - (c * ax - s * ay), ty: by - (s * ax + c * ay), error: 0 }
    const rms = Math.sqrt(use.reduce((acc, u) => acc + u.d2, 0) / use.length)
    f.error = rms
    f.inliers = inliers
  }
  return f
}

/**
 * Finds the rigid transform that puts our centre line (metres) onto the OSM race
 * track lines (metres). Coarse search over rotation (and mirroring), then ICP.
 */
export function fitTrack(centerlineM: P2[], raceways: P2[][]): Fit {
  const target = raceways.flatMap((l) => densify(l, 8))
  const grid = new PointGrid(target, 40)
  const step = Math.max(1, Math.floor(centerlineM.length / 150))
  const src = centerlineM.filter((_, i) => i % step === 0)
  const coarse = src.filter((_, i) => i % 4 === 0)

  // Coarse: a raster of "near the OSM race track" (within ~40 m); for every rotation
  // and mirroring, slide the centre line over it and count points that land on it.
  // Robust against other layouts and karting tracks in the data and a rough centre.
  const CELL = 10
  const DILATE = 4 // cells
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of target) ((minX = Math.min(minX, p.x)), (minY = Math.min(minY, p.y)), (maxX = Math.max(maxX, p.x)), (maxY = Math.max(maxY, p.y)))
  minX -= 100; minY -= 100; maxX += 100; maxY += 100
  const W = Math.ceil((maxX - minX) / CELL), H = Math.ceil((maxY - minY) / CELL)
  const raster = new Uint8Array(W * H)
  for (const p of target) {
    const ci = Math.floor((p.x - minX) / CELL), cj = Math.floor((p.y - minY) / CELL)
    for (let a = -DILATE; a <= DILATE; a++)
      for (let b = -DILATE; b <= DILATE; b++) {
        if (a * a + b * b > DILATE * DILATE) continue
        const i = ci + a, j = cj + b
        if (i >= 0 && j >= 0 && i < W && j < H) raster[j * W + i] = 1
      }
  }
  const score = (pts: P2[], tx: number, ty: number) => {
    let n = 0
    for (const p of pts) {
      const i = Math.floor((p.x + tx - minX) / CELL), j = Math.floor((p.y + ty - minY) / CELL)
      if (i >= 0 && j >= 0 && i < W && j < H && raster[j * W + i]) n++
    }
    return n
  }
  const candidates: { f: Fit; n: number }[] = []
  const T = 50 // m, translation step
  for (const mirror of [false, true]) {
    for (let deg = 0; deg < 360; deg += 2) {
      const theta = (deg * Math.PI) / 180
      const rot = coarse.map((p) => applyFit({ theta, mirror, tx: 0, ty: 0, error: 0 }, p))
      let rx0 = Infinity, ry0 = Infinity, rx1 = -Infinity, ry1 = -Infinity
      for (const p of rot) ((rx0 = Math.min(rx0, p.x)), (ry0 = Math.min(ry0, p.y)), (rx1 = Math.max(rx1, p.x)), (ry1 = Math.max(ry1, p.y)))
      let best = { n: -1, tx: 0, ty: 0 }
      for (let tx = minX - rx0; tx <= maxX - rx1; tx += T)
        for (let ty = minY - ry0; ty <= maxY - ry1; ty += T) {
          const n = score(rot, tx, ty)
          if (n > best.n) best = { n, tx, ty }
        }
      candidates.push({ f: { theta, mirror, tx: best.tx, ty: best.ty, error: Infinity }, n: best.n })
    }
  }
  candidates.sort((a, b) => b.n - a.n)
  let best: Fit = { theta: 0, mirror: false, tx: 0, ty: 0, error: Infinity, inliers: -1 }
  for (const c of candidates.slice(0, 12)) {
    const f = icp(src, grid, c.f, 25)
    if ((f.inliers ?? 0) > (best.inliers ?? 0) + 0.01 || (Math.abs((f.inliers ?? 0) - (best.inliers ?? 0)) <= 0.01 && f.error < best.error)) best = f
  }
  return icp(src, grid, best, 30, true)
}

function centroid(ps: P2[]): P2 {
  let x = 0, y = 0
  for (const p of ps) ((x += p.x), (y += p.y))
  return { x: x / ps.length, y: y / ps.length }
}

/** Points along a polyline at most `spacing` apart. */
export function densify(line: P2[], spacing: number): P2[] {
  const out: P2[] = []
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / spacing))
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
  }
  if (line.length) out.push(line[line.length - 1])
  return out
}

/** Douglas–Peucker simplification. */
export function simplify(pts: P2[], tol: number): P2[] {
  if (pts.length < 4) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [i, j] = stack.pop()!
    const a = pts[i], b = pts[j]
    const dx = b.x - a.x, dy = b.y - a.y
    const len = Math.hypot(dx, dy) || 1
    let far = -1, farD = tol
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((pts[k].x - a.x) * dy - (pts[k].y - a.y) * dx) / len
      if (d > farD) ((farD = d), (far = k))
    }
    if (far >= 0) {
      keep[far] = 1
      stack.push([i, far], [far, j])
    }
  }
  return pts.filter((_, k) => keep[k])
}

export function polygonArea(pts: P2[]): number {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length]
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

// ---------- tags ----------

/** What an OSM element becomes in the model, or null to skip it. */
export function classify(tags: Record<string, string>): EnvKind | null {
  if (tags.building === 'grandstand' || tags.man_made === 'grandstand' || tags['building:use'] === 'grandstand') return 'grandstand'
  if (tags.building && tags.building !== 'no') return 'building'
  if (tags.natural === 'water' || tags.landuse === 'reservoir' || tags.landuse === 'basin') return 'water'
  if (tags.natural === 'wood' || tags.landuse === 'forest') return 'wood'
  return null
}

/** Height in metres: height tag, else levels × 3.2 m, else a default by kind. */
export function heightOf(tags: Record<string, string>, kind: EnvKind): number {
  const h = parseFloat((tags.height ?? '').replace(',', '.'))
  if (Number.isFinite(h) && h > 0 && h < 400) return h
  const levels = parseFloat(tags['building:levels'] ?? '')
  const roof = parseFloat(tags['roof:levels'] ?? '') || 0
  if (Number.isFinite(levels) && levels > 0 && levels < 100) return (levels + roof * 0.5) * 3.2
  if (kind === 'grandstand') return 12
  if (kind === 'building') return 7
  if (kind === 'wood') return 14
  return 0
}

// ---------- Overpass ----------

// Public Overpass instances, tried in order (the main one resets connections from some networks).
const OVERPASS = ['https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass-api.de/api/interpreter']
const CACHE_DIR = join(process.cwd(), '.cache', 'osm')

interface OsmGeom {
  lat: number
  lon: number
}
interface OsmElement {
  type: 'way' | 'relation' | 'node'
  id: number
  tags?: Record<string, string>
  geometry?: OsmGeom[]
  members?: { type: string; role: string; geometry?: OsmGeom[] }[]
}

export async function overpass(query: string): Promise<OsmElement[]> {
  mkdirSync(CACHE_DIR, { recursive: true })
  const file = join(CACHE_DIR, createHash('sha1').update(query).digest('hex') + '.json')
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).elements
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(OVERPASS[attempt % OVERPASS.length], {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'f1-ar-hobby-project' },
      body: 'data=' + encodeURIComponent(query),
    }).catch((e) => e as Error)
    let problem = res instanceof Error ? `${res.message} (${String((res as { cause?: unknown }).cause)})` : `HTTP ${res.status}`
    if (!(res instanceof Error) && res.ok) {
      // Overpass reports some errors (busy, database restarting) as a 200 HTML page.
      const text = await res.text()
      try {
        const data = JSON.parse(text)
        if (data.remark && /error/i.test(data.remark)) throw new Error(data.remark)
        writeFileSync(file, text)
        return data.elements
      } catch (e) {
        problem = (e as Error).message.slice(0, 120)
      }
    }
    if (attempt >= 20) throw new Error(`Overpass: ${problem}`)
    await new Promise((r) => setTimeout(r, Math.min(60000, 5000 * (attempt + 1))))
  }
}

// ---------- the whole step ----------

/**
 * Fetches the surroundings for a track and returns them in track units (1/10 m).
 * `bounds` is the area to cover, in track units (|x| ≤ halfX, |y| ≤ halfY).
 */
export async function buildEnvironment(
  track: TrackData,
  centre: { lat: number; lon: number },
  bounds: { halfX: number; halfY: number },
  log: (...a: unknown[]) => void = () => {},
): Promise<EnvironmentData> {
  const { lat: lat0, lon: lon0 } = centre
  const ways = await overpass(`[out:json][timeout:60];way["highway"="raceway"](around:3500,${lat0},${lon0});out geom;`)
  const raceways = ways.filter((w) => w.geometry).map((w) => w.geometry!.map((g) => project(g.lat, g.lon, lat0, lon0)))
  if (raceways.length === 0) throw new Error('no highway=raceway found near the given centre')
  const centerlineM = resampleByLength(track.centerline, 50, true).map((p) => ({ x: p.x / 10, y: p.y / 10 }))
  const fit = fitTrack(centerlineM, raceways)
  log(`fit: ${(fit.error).toFixed(1)} m rms, rotation ${((fit.theta * 180) / Math.PI).toFixed(1)}°${fit.mirror ? ', mirrored' : ''}`)

  // Bounding box of the area in lat/lon.
  const corners = [
    { x: -bounds.halfX, y: -bounds.halfY },
    { x: bounds.halfX, y: -bounds.halfY },
    { x: bounds.halfX, y: bounds.halfY },
    { x: -bounds.halfX, y: bounds.halfY },
  ].map((p) => unproject(applyFit(fit, { x: p.x / 10, y: p.y / 10 }), lat0, lon0))
  const s = Math.min(...corners.map((c) => c.lat)), n = Math.max(...corners.map((c) => c.lat))
  const w = Math.min(...corners.map((c) => c.lon)), e = Math.max(...corners.map((c) => c.lon))
  // Query in tiles of about 800 m: big answers get cut off on the way.
  const tilesY = Math.max(1, Math.ceil(((n - s) * 111000) / 800))
  const tilesX = Math.max(1, Math.ceil(((e - w) * 111000 * Math.cos((lat0 * Math.PI) / 180)) / 800))
  const seen = new Set<string>()
  const elements: OsmElement[] = []
  for (let i = 0; i < tilesY; i++) {
    for (let j = 0; j < tilesX; j++) {
      const bbox = [s + ((n - s) * i) / tilesY, w + ((e - w) * j) / tilesX, s + ((n - s) * (i + 1)) / tilesY, w + ((e - w) * (j + 1)) / tilesX].map((v) => v.toFixed(6)).join(',')
      const part = await overpass(
        `[out:json][timeout:90];(` +
          `way["building"](${bbox});relation["building"](${bbox});` +
          `way["man_made"="grandstand"](${bbox});` +
          `way["natural"~"^(water|wood)$"](${bbox});relation["natural"~"^(water|wood)$"](${bbox});` +
          `way["landuse"~"^(forest|reservoir|basin)$"](${bbox});relation["landuse"~"^(forest|reservoir|basin)$"](${bbox});` +
          `);out geom;`,
      )
      for (const el of part) {
        const key = `${el.type}/${el.id}`
        if (!seen.has(key)) (seen.add(key), elements.push(el))
      }
      log(`  tile ${i * tilesX + j + 1}/${tilesX * tilesY}: ${part.length} objects`)
    }
  }

  const toTrack = (g: OsmGeom): P2 => {
    const p = invertFit(fit, project(g.lat, g.lon, lat0, lon0))
    return { x: p.x * 10, y: p.y * 10 }
  }
  const inside = (p: P2) => Math.abs(p.x) <= bounds.halfX && Math.abs(p.y) <= bounds.halfY
  const clampP = (p: P2): P2 => ({ x: Math.max(-bounds.halfX, Math.min(bounds.halfX, p.x)), y: Math.max(-bounds.halfY, Math.min(bounds.halfY, p.y)) })

  const features: (EnvFeature & { area: number })[] = []
  for (const el of elements) {
    const tags = el.tags ?? {}
    const kind = classify(tags)
    if (!kind) continue
    const rings =
      el.type === 'way' ? [el.geometry ?? []] : (el.members ?? []).filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry!)
    for (const ring of rings) {
      if (ring.length < 4) continue
      let pts = ring.map(toTrack)
      if (pts.length > 1 && pts[0].x === pts[pts.length - 1].x && pts[0].y === pts[pts.length - 1].y) pts.pop()
      const c = centroid(pts)
      const flat = kind === 'wood' || kind === 'water'
      if (!flat && !inside(c)) continue // buildings: keep whole ones on the plate
      if (flat) {
        if (!pts.some(inside)) continue
        pts = pts.map(clampP) // areas: cut at the plate edge
      }
      pts = simplify([...pts, pts[0]], 10).slice(0, -1) // 1 m
      if (pts.length < 3) continue
      let area = polygonArea(pts)
      if (area < 0) ((pts = pts.reverse()), (area = -area)) // counter-clockwise
      if (area < (flat ? 2000 : 1500)) continue // < 20 / 15 m² (track units are 1/10 m)
      features.push({ kind, height: Math.round(heightOf(tags, kind) * 10) / 10, points: pts.flatMap((p) => [Math.round(p.x), Math.round(p.y)]), area })
    }
  }
  // Keep the largest when there are very many (dense cities).
  features.sort((a, b) => b.area - a.area)
  const kept = features.slice(0, 4000).map(({ area: _a, ...f }) => f)
  const count = (k: EnvKind) => kept.filter((f) => f.kind === k).length
  log(`environment: ${count('building')} buildings, ${count('grandstand')} grandstands, ${count('wood')} woods, ${count('water')} water`)
  return { attribution: OSM_ATTRIBUTION, fitError: Math.round(fit.error * 10) / 10, features: kept }
}
