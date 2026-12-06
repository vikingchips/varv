// Writes the synthetic test race to public/data so the app can be tried
// without network access. Not real data; it is listed as "Syntetiskt testrace".
//   npm run demo-race
import { join } from 'node:path'
import { buildRace, writeRace } from './lib/build.ts'
import { syntheticRace } from '../tests/fixtures/synthetic.ts'

const built = buildRace(syntheticRace(), console.log)
console.log('Wrote', writeRace(built, join(process.cwd(), 'public', 'data'), '2000-01-01'))
