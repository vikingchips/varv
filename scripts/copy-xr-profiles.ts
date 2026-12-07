// Copies the controller/hand profiles used on Quest from @webxr-input-profiles/assets
// to public/xr-profiles/, with a profilesList.json that lists only those.
// The app loads them from there instead of the jsDelivr CDN: @pmndrs/xr creates
// no controller (and so no pointer) when the layout cannot be fetched.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const PROFILES = ['meta-quest-touch-plus', 'meta-quest-touch-plus-v2', 'meta-quest-touch-pro', 'oculus-touch-v3', 'generic-hand']

const require = createRequire(import.meta.url)
const src = join(dirname(require.resolve('@webxr-input-profiles/assets/package.json')), 'dist', 'profiles')
const dest = join(import.meta.dirname, '..', 'public', 'xr-profiles')

const list = JSON.parse(readFileSync(join(src, 'profilesList.json'), 'utf8')) as Record<string, unknown>
rmSync(dest, { recursive: true, force: true })
mkdirSync(dest, { recursive: true })
const pruned: Record<string, unknown> = {}
for (const id of PROFILES) {
  if (!list[id]) throw new Error(`profile ${id} missing in package`)
  pruned[id] = list[id]
  cpSync(join(src, id), join(dest, id), { recursive: true })
}
writeFileSync(join(dest, 'profilesList.json'), JSON.stringify(pruned, null, 2) + '\n')
console.log(`copied ${PROFILES.length} profiles to ${dest}`)
