/**
 * WCAG contrast, for the token tests. Colours are `#rrggbb` or
 * `rgba(r, g, b, a)`; a translucent colour is laid over the background first.
 */
type RGB = [number, number, number]

function parse(color: string): { rgb: RGB; alpha: number } {
  const c = color.trim().toLowerCase()
  if (c.startsWith('#')) {
    const h = c.slice(1)
    return { rgb: [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB, alpha: 1 }
  }
  const m = c.match(/^rgba?\(([^)]+)\)$/)
  if (!m) throw new Error(`Unreadable colour: ${color}`)
  const [r = '0', g = '0', b = '0', a = '1'] = m[1]!.split(',').map((s) => s.trim())
  return { rgb: [Number(r) / 255, Number(g) / 255, Number(b) / 255], alpha: Number(a) }
}

/** `top` at `t` over `bottom`, in gamma-encoded sRGB, as CSS `color-mix(in srgb)` does. */
export function mix(top: RGB, bottom: RGB, t: number): RGB {
  return top.map((v, i) => v * t + bottom[i]! * (1 - t)) as RGB
}

/** A colour as opaque RGB, flattened onto an opaque background. */
export function flatten(color: string, background: string): RGB {
  const { rgb, alpha } = parse(color)
  return alpha >= 1 ? rgb : mix(rgb, parse(background).rgb, alpha)
}

function luminance([r, g, b]: RGB): number {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

export function contrastRGB(a: RGB, b: RGB): number {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Contrast of `foreground` on an opaque `background`. */
export function contrast(foreground: string, background: string): number {
  return contrastRGB(flatten(foreground, background), parse(background).rgb)
}
