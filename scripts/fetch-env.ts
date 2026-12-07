// Fetches buildings, grandstands, woods and water around a race's circuit from
// OpenStreetMap and writes public/data/<id>/environment.json.
//   npm run fetch-env -- --race 2025-15-zandvoort [--lat 52.39 --lon 4.54]
//   npm run fetch-env -- --all
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { RaceIndex } from '../shared/format.ts'
import { writeEnvironment } from './lib/environment.ts'

const ROOT = join(process.cwd(), 'public', 'data')
const { values: args } = parseArgs({
  options: { race: { type: 'string' }, all: { type: 'boolean', default: false }, lat: { type: 'string' }, lon: { type: 'string' } },
})

const centre = args.lat && args.lon ? { lat: Number(args.lat), lon: Number(args.lon) } : undefined
const ids = args.all ? (JSON.parse(readFileSync(join(ROOT, 'index.json'), 'utf8')) as RaceIndex).races.map((r) => r.id) : args.race ? [args.race] : []
if (ids.length === 0) {
  console.error('Give --race <id> or --all')
  process.exit(1)
}
for (const id of ids) {
  console.log(`\n${id}`)
  await writeEnvironment(join(ROOT, id), centre).catch((e) => console.error(`  failed: ${e.message}`))
}
