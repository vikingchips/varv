// Text labels as canvas textures on sprites: local (no font download), cheap,
// and they always face the viewer, also in XR.
import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three'

export interface LabelTexture {
  texture: CanvasTexture
  aspect: number // width / height
}

const cache = new Map<string, LabelTexture>()

/**
 * Raycast override for label sprites. THREE.Sprite.raycast needs
 * raycaster.camera, which XR ray pointers do not set: it throws and stops all
 * pointer events in the scene. Labels are not interactive, so skip them.
 */
export function noRaycast(): void {}

export function labelTexture(text: string, opts: { fg?: string; bg?: string; accent?: string; bold?: boolean } = {}): LabelTexture {
  const key = JSON.stringify([text, opts])
  const hit = cache.get(key)
  if (hit) return hit
  const canvas = document.createElement('canvas')
  const aspect = drawLabel(canvas, text, opts)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearFilter
  texture.generateMipmaps = false
  const res = { texture, aspect }
  cache.set(key, res)
  return res
}

/** Draws a label into a canvas (resizing it); returns width / height. */
export function drawLabel(canvas: HTMLCanvasElement, text: string, opts: { fg?: string; bg?: string; accent?: string; bold?: boolean } = {}): number {
  const fontPx = 64
  const pad = 18
  const accentW = opts.accent ? 14 : 0
  const ctx = canvas.getContext('2d')!
  const font = `${opts.bold === false ? 500 : 700} ${fontPx}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
  ctx.font = font
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2 + accentW
  const h = fontPx + pad * 1.4
  canvas.width = w
  canvas.height = h
  ctx.font = font
  if (opts.bg) {
    ctx.fillStyle = opts.bg
    roundRect(ctx, 0, 0, w, h, h * 0.22)
    ctx.fill()
  }
  if (opts.accent) {
    ctx.fillStyle = opts.accent
    roundRect(ctx, 6, 8, accentW - 4, h - 16, 4)
    ctx.fill()
  }
  ctx.fillStyle = opts.fg ?? '#ffffff'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, pad + accentW, h / 2 + 2)
  return w / h
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
