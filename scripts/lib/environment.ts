// Writes public/data/<id>/environment.json for a race already on disk and marks it in the manifest.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLATE_MARGIN, type RaceManifest, type TrackData } from '../../shared/format.ts'
import { modelSpace } from '../../src/scene/coords.ts'
import { buildEnvironment, CIRCUIT_CENTRES } from './osm.ts'

/** Above this fit error (m) the surroundings would be visibly misplaced: skip them. */
const MAX_FIT_ERROR = 15

export async function writeEnvironment(dir: string, centre?: { lat: number; lon: number }, log: (...a: unknown[]) => void = console.log): Promise<boolean> {
  const manifestFile = join(dir, 'manifest.json')
  const manifest: RaceManifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  const track: TrackData = JSON.parse(readFileSync(join(dir, 'track.json'), 'utf8'))
  const at = centre ?? CIRCUIT_CENTRES[manifest.circuit]
  if (!at) {
    log(`No centre coordinates for ${manifest.circuit}: give --lat and --lon to add surroundings.`)
    return false
  }
  const ms = modelSpace(track)
  // The base plate in track units (the model is symmetric around the track origin).
  const bounds = { halfX: (ms.halfX + PLATE_MARGIN) / ms.s, halfY: (ms.halfZ + PLATE_MARGIN) / ms.s }
  const env = await buildEnvironment(track, at, bounds, log)
  if (env.fitError > MAX_FIT_ERROR) {
    log(`The OSM race track does not match ours (${env.fitError} m): no surroundings written.`)
    return false
  }
  const json = JSON.stringify(env)
  writeFileSync(join(dir, 'environment.json'), json)
  manifest.environment = true
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 1))
  log(`Wrote environment.json (${(json.length / 1024).toFixed(0)} kB)`)
  return true
}
