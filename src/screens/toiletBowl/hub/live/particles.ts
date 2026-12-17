/**
 * Sparks for big plays: a small particle burst on one full-screen canvas that
 * exists only while sparks are in the air. Capped, so a burst of big plays
 * can't pile up, and nothing runs at all with reduced motion.
 */

interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; spin: number; angle: number }

const MAX_SPARKS = 140
const GRAVITY = 900 // px/s²

let canvas: HTMLCanvasElement | undefined
let ctx: CanvasRenderingContext2D | null = null
let sparks: Spark[] = []
let frame = 0
let last = 0

function ensureCanvas(): CanvasRenderingContext2D | null {
  if (canvas && ctx) return ctx
  canvas = document.createElement('canvas')
  canvas.className = 'hub-sparks'
  canvas.setAttribute('aria-hidden', 'true')
  document.body.appendChild(canvas)
  ctx = canvas.getContext('2d')
  resize()
  window.addEventListener('resize', resize)
  return ctx
}

function resize() {
  if (!canvas) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.round(window.innerWidth * dpr)
  canvas.height = Math.round(window.innerHeight * dpr)
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
}

function teardown() {
  cancelAnimationFrame(frame)
  frame = 0
  window.removeEventListener('resize', resize)
  canvas?.remove()
  canvas = undefined
  ctx = null
}

function tick(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now
  const c = ctx
  if (!c || !canvas) return
  c.clearRect(0, 0, window.innerWidth, window.innerHeight)
  sparks = sparks.filter((s) => (s.life += dt) < s.max)
  for (const s of sparks) {
    s.vy += GRAVITY * dt
    s.vx *= 0.985
    s.x += s.vx * dt
    s.y += s.vy * dt
    s.angle += s.spin * dt
    const fade = 1 - s.life / s.max
    c.globalAlpha = Math.max(0, fade)
    c.fillStyle = s.color
    c.save()
    c.translate(s.x, s.y)
    c.rotate(s.angle)
    c.fillRect(-s.size / 2, -s.size / 4, s.size, s.size / 2)
    c.restore()
  }
  c.globalAlpha = 1
  if (sparks.length) frame = requestAnimationFrame(tick)
  else teardown()
}

/** A burst of sparks from a point on screen, in these colours. */
export function burst(x: number, y: number, colors: string[], count = 48): void {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  if (document.visibilityState !== 'visible' || !colors.length) return
  if (!ensureCanvas()) return
  const room = Math.max(0, MAX_SPARKS - sparks.length)
  for (let i = 0; i < Math.min(count, room); i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1
    const v = 260 + Math.random() * 420
    sparks.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      life: 0, max: 0.9 + Math.random() * 0.7,
      size: 5 + Math.random() * 6,
      color: colors[i % colors.length]!,
      spin: (Math.random() - 0.5) * 14, angle: Math.random() * Math.PI,
    })
  }
  if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick) }
}

/** The element's colours for a burst: its bowl colour and the accent. */
export function colorsFor(el: Element | null): string[] {
  const style = el ? getComputedStyle(el) : getComputedStyle(document.documentElement)
  const c = style.getPropertyValue('--c').trim()
  const accent = style.getPropertyValue('--accent').trim()
  return [c, accent, '#ffffff'].filter(Boolean)
}
