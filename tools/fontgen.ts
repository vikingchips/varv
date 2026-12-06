// Dev-only page used by tools/make-font.cjs to generate src/fonts/inter-ext.json.
import { TTFLoader } from '@pmndrs/uikit'

let charset = ' \t'
for (let c = 0x21; c <= 0x7e; c++) charset += String.fromCharCode(c) // Basic Latin
for (let c = 0xa0; c <= 0xff; c++) charset += String.fromCharCode(c) // Latin-1 (åäöüéñ ·×°)
for (let c = 0x100; c <= 0x17f; c++) charset += String.fromCharCode(c) // Latin Extended-A (ćłšž…)
charset += '–—‘’“”•…€'

async function gen(file: string) {
  return new TTFLoader().loadAsync([{ url: `./fonts/${file}`, charset, fontSize: 48, textureSize: [1024, 1024] }])
}
;(async () => {
  try {
    const medium = await gen('Inter-Medium.otf')
    const bold = await gen('Inter-Bold.otf')
    ;(window as any).__font = { medium, bold }
  } catch (e) {
    ;(window as any).__fontError = String(e)
  }
})()
