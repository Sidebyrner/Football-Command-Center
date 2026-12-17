/**
 * Textures drawn on a canvas instead of loaded from files: the engraved
 * plaque (so a winner's name appears the moment it's known), the sewer-green
 * marble and the soft contact shadow under each trophy.
 */
import * as THREE from 'three'

const PLAQUE_FONT = '"Saira Extra Condensed", "Arial Narrow", sans-serif'

/** Brass plate with engraved lines: the first in caps, the last (the winner) largest. */
export async function engravingTexture(lines: string[], { width = 1024, height = 384 } = {}): Promise<THREE.CanvasTexture> {
  // The hub's display face is loaded with the page; wait for it so the first draw isn't a fallback.
  try {
    await Promise.race([document.fonts.load(`800 120px ${PLAQUE_FONT}`), new Promise((r) => setTimeout(r, 800))])
  } catch { /* draw with the fallback */ }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!

  // Brushed brass: a warm gradient with fine horizontal streaks.
  const g = ctx.createLinearGradient(0, 0, 0, height)
  g.addColorStop(0, '#d8b46a')
  g.addColorStop(0.5, '#b8913f')
  g.addColorStop(1, '#8f6c2a')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, width, height)
  const rand = mulberry(7)
  for (let i = 0; i < 900; i++) {
    const y = rand() * height
    ctx.strokeStyle = rand() > 0.5 ? 'rgba(255,240,200,0.07)' : 'rgba(60,40,10,0.07)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(rand() * width * 0.3, y)
    ctx.lineTo(width * (0.7 + rand() * 0.3), y)
    ctx.stroke()
  }
  // A thin border, inset.
  ctx.strokeStyle = 'rgba(70,48,12,0.55)'
  ctx.lineWidth = 6
  ctx.strokeRect(22, 22, width - 44, height - 44)

  // One line (the stills) sits in the middle; three put the winner largest, at the bottom.
  const one = lines.length === 1
  const sizes = (one ? [0.34] : [0.2, 0.15, 0.27]).map((s) => s * height)
  const ys = (one ? [0.53] : [0.3, 0.5, 0.76]).map((y) => y * height)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  lines.slice(0, 3).forEach((text, i) => {
    const size = sizes[i] ?? sizes[2]!
    ctx.font = `${i === 2 || one ? 800 : 600} ${size}px ${PLAQUE_FONT}`
    const fit = fitText(ctx, text, width - 120)
    // Engraved: a dark cut with a light lower lip.
    ctx.fillStyle = 'rgba(255,236,190,0.55)'
    ctx.fillText(fit, width / 2, (ys[i] ?? 0) + 2)
    ctx.fillStyle = '#3a2808'
    ctx.fillText(fit, width / 2, ys[i] ?? 0)
  })

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** Shortens text with an ellipsis until it fits. */
function fitText(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let t = text
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

/** Sewer-green marble with pale veins. */
export function marbleTexture(size = 512): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const g = ctx.createLinearGradient(0, 0, size, size)
  g.addColorStop(0, '#24392f')
  g.addColorStop(0.5, '#2f4a3e')
  g.addColorStop(1, '#1c2e26')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const rand = mulberry(31)
  // Cloudy patches.
  for (let i = 0; i < 60; i++) {
    const x = rand() * size
    const y = rand() * size
    const r = 20 + rand() * 90
    const c = ctx.createRadialGradient(x, y, 0, x, y, r)
    c.addColorStop(0, rand() > 0.5 ? 'rgba(90,130,110,0.18)' : 'rgba(10,25,18,0.25)')
    c.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = c
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  // Veins: wandering lines, a few bright, most faint.
  for (let i = 0; i < 26; i++) {
    let x = rand() * size
    let y = rand() * size
    let a = rand() * Math.PI * 2
    ctx.strokeStyle = i < 5 ? 'rgba(200,225,210,0.55)' : 'rgba(170,200,185,0.18)'
    ctx.lineWidth = i < 5 ? 1.6 : 0.8 + rand()
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let s = 0; s < 40; s++) {
      a += (rand() - 0.5) * 0.7
      x += Math.cos(a) * 9
      y += Math.sin(a) * 9
      ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  return tex
}

/** A soft round shadow, dark in the middle and gone at the edge. */
export function shadowTexture(size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0, 'rgba(0,0,0,0.75)')
  g.addColorStop(0.45, 'rgba(0,0,0,0.4)')
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  return new THREE.CanvasTexture(canvas)
}

/** A small seeded random, so textures look the same every time. */
export function mulberry(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
