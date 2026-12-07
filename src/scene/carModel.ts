// A low-poly open-wheel race car built from primitives, in metres, nose along +x,
// wheels standing on y = 0. Two merged geometries: the body (team colour) and the
// dark parts (wings, floor, wheels, halo). Generic shape, no team livery.
import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, SphereGeometry, TorusGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export const CAR_LENGTH_M = 5.6
export const CAR_WIDTH_M = 2.0
export const CAR_HEIGHT_M = 0.95

function box(x0: number, x1: number, width: number, y0: number, y1: number, z = 0): BufferGeometry {
  const g = new BoxGeometry(x1 - x0, y1 - y0, width)
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, z)
  return g
}

/**
 * Box tapering along x: at x0 the cross-section is w0 × (y0a..y0b), at x1 it is
 * w1 × (y1a..y1b). Flat-shaded (non-indexed) so it reads well at small sizes.
 */
function taper(x0: number, x1: number, w0: number, y0: [number, number], w1: number, y1: [number, number], z = 0): BufferGeometry {
  const v = (x: number, w: number, y: number, s: number) => [x, y, z + (s * w) / 2]
  const c = [
    v(x0, w0, y0[0], -1), v(x0, w0, y0[0], 1), v(x0, w0, y0[1], 1), v(x0, w0, y0[1], -1),
    v(x1, w1, y1[0], -1), v(x1, w1, y1[0], 1), v(x1, w1, y1[1], 1), v(x1, w1, y1[1], -1),
  ]
  // faces as quads (counter-clockwise seen from outside)
  const quads = [
    [0, 1, 2, 3], // back (x0)
    [5, 4, 7, 6], // front (x1)
    [3, 2, 6, 7], // top
    [0, 4, 5, 1], // bottom
    [1, 5, 6, 2], // +z side
    [0, 3, 7, 4], // -z side
  ]
  const pos: number[] = []
  for (const [a, b, cc, d] of quads) pos.push(...c[a], ...c[b], ...c[cc], ...c[a], ...c[cc], ...c[d])
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

function wheel(x: number, z: number, radius: number, width: number): BufferGeometry {
  const g = new CylinderGeometry(radius, radius, width, 14, 1)
  g.rotateX(Math.PI / 2)
  g.translate(x, radius, z)
  return g
}

/** Strip uv/index so geometries from different generators merge. */
function plain(g: BufferGeometry): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g
  n.deleteAttribute('uv')
  if (!n.getAttribute('normal')) n.computeVertexNormals()
  return n
}

export function carGeometries(): { body: BufferGeometry; dark: BufferGeometry } {
  const body = [
    taper(1.15, 2.6, 0.62, [0.18, 0.55], 0.2, [0.16, 0.3]), // nose
    taper(-0.25, 1.15, 0.8, [0.12, 0.72], 0.62, [0.18, 0.55]), // monocoque / cockpit
    taper(-1.05, 0.55, 1.0, [0.12, 0.5], 1.55, [0.12, 0.6]), // sidepods
    taper(-2.15, -0.25, 0.3, [0.25, 0.5], 0.7, [0.12, 0.95]), // engine cover
    box(-0.45, -0.1, 0.32, 0.9, 1.08), // airbox above the driver
    taper(-2.15, -0.6, 0.025, [0.5, 0.75], 0.025, [0.9, 0.98]), // shark fin
    new SphereGeometry(0.14, 10, 8).translate(0.25, 0.8, 0), // helmet
  ]
  const dark = [
    box(-1.95, 1.05, 1.85, 0.04, 0.1), // floor
    box(2.45, 2.8, 1.95, 0.06, 0.12), // front wing main plane
    box(2.5, 2.75, 1.95, 0.14, 0.18), // front wing flap
    box(2.42, 2.8, 0.03, 0.04, 0.3, 0.97), // front endplates
    box(2.42, 2.8, 0.03, 0.04, 0.3, -0.97),
    box(-2.8, -2.45, 1.0, 0.82, 0.92), // rear wing main plane
    box(-2.75, -2.5, 1.0, 0.95, 1.0), // rear wing flap
    box(-2.85, -2.4, 0.03, 0.35, 1.0, 0.5), // rear endplates
    box(-2.85, -2.4, 0.03, 0.35, 1.0, -0.5),
    box(-2.2, -1.9, 0.9, 0.08, 0.3), // diffuser
    wheel(1.75, 0.8, 0.36, 0.36),
    wheel(1.75, -0.8, 0.36, 0.36),
    wheel(-1.85, 0.8, 0.36, 0.42),
    wheel(-1.85, -0.8, 0.36, 0.42),
    new TorusGeometry(0.33, 0.035, 6, 14, Math.PI).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2).translate(0.35, 0.88, 0), // halo
    box(0.62, 0.68, 0.06, 0.7, 0.88), // halo pillar
  ]
  return { body: mergeGeometries(body.map(plain))!, dark: mergeGeometries(dark.map(plain))! }
}
