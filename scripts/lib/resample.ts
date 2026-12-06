// Resampling of irregular OpenF1 samples onto a fixed time grid.

export interface TimedXYZ {
  t: number // seconds rel t0
  x: number
  y: number
  z: number
}

/**
 * Linear interpolation of positions onto t = i * dt, i in [0, samples).
 * Grid points further than maxGap seconds from real data on either side are NaN.
 */
export function resamplePositions(rows: TimedXYZ[], samples: number, dt: number, maxGap = 3): Float32Array {
  const out = new Float32Array(samples * 3).fill(NaN)
  // OpenF1 reports 0,0,0 for cars that are not on track (garage, retired).
  const pts = rows.filter((r) => !(r.x === 0 && r.y === 0 && r.z === 0)).sort((a, b) => a.t - b.t)
  if (pts.length < 2) return out
  let j = 0
  for (let i = 0; i < samples; i++) {
    const t = i * dt
    if (t < pts[0].t || t > pts[pts.length - 1].t) continue
    while (j < pts.length - 2 && pts[j + 1].t < t) j++
    const a = pts[j]
    const b = pts[j + 1]
    if (b.t - a.t > maxGap) continue
    const span = b.t - a.t
    const f = span > 0 ? (t - a.t) / span : 0
    out[i * 3] = a.x + (b.x - a.x) * f
    out[i * 3 + 1] = a.y + (b.y - a.y) * f
    out[i * 3 + 2] = a.z + (b.z - a.z) * f
  }
  return out
}

/**
 * Sample-and-hold resampling of a scalar channel. Grid points more than maxGap
 * seconds after the last real sample get `fallback`.
 */
export function resampleHold(
  times: number[],
  values: number[],
  samples: number,
  dt: number,
  maxGap = 3,
  fallback = 0,
): Float32Array {
  const out = new Float32Array(samples).fill(fallback)
  let j = -1
  for (let i = 0; i < samples; i++) {
    const t = i * dt
    while (j + 1 < times.length && times[j + 1] <= t) j++
    if (j < 0) continue
    if (t - times[j] > maxGap) continue
    out[i] = values[j]
  }
  return out
}

/** Quantize resampled positions to Int16 with a common scale; NaN becomes `noValue`. */
export function quantizePositions(
  perDriver: Float32Array[],
  offset: { x: number; y: number; z: number },
  noValue: number,
): { data: Int16Array; scale: number } {
  let maxAbs = 1
  for (const arr of perDriver) {
    for (let i = 0; i < arr.length; i += 3) {
      if (Number.isNaN(arr[i])) continue
      maxAbs = Math.max(maxAbs, Math.abs(arr[i] - offset.x), Math.abs(arr[i + 1] - offset.y), Math.abs(arr[i + 2] - offset.z))
    }
  }
  // Keep the scale an integer >= 1 so typical tracks keep full 1/10 m precision.
  const scale = Math.max(1, Math.ceil(maxAbs / 32000))
  const n = perDriver[0]?.length ?? 0
  const data = new Int16Array(perDriver.length * n)
  perDriver.forEach((arr, d) => {
    const base = d * n
    for (let i = 0; i < n; i += 3) {
      if (Number.isNaN(arr[i])) {
        data[base + i] = noValue
        data[base + i + 1] = noValue
        data[base + i + 2] = noValue
      } else {
        data[base + i] = Math.round((arr[i] - offset.x) / scale)
        data[base + i + 1] = Math.round((arr[i + 1] - offset.y) / scale)
        data[base + i + 2] = Math.round((arr[i + 2] - offset.z) / scale)
      }
    }
  })
  return { data, scale }
}
