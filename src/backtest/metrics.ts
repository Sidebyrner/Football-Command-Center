/**
 * Accuracy metrics for the season backtest. Pure functions over
 * (projected, actual) pairs; every caller scores all sources on one pool.
 */

export interface Pair { projected: number; actual: number }

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : NaN)

export const mae = (pairs: readonly Pair[]) => mean(pairs.map((p) => Math.abs(p.projected - p.actual)))
export const rmse = (pairs: readonly Pair[]) => Math.sqrt(mean(pairs.map((p) => (p.projected - p.actual) ** 2)))
/** Positive = the source projects too high on average. */
export const bias = (pairs: readonly Pair[]) => mean(pairs.map((p) => p.projected - p.actual))

/** Average ranks (1-based), ties share the mean of the ranks they span. */
export function ranks(values: readonly number[]): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0])
  const out = new Array<number>(values.length)
  for (let i = 0; i < order.length;) {
    let j = i
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++
    const r = (i + j) / 2 + 1
    for (let k = i; k <= j; k++) out[order[k]![1]] = r
    i = j + 1
  }
  return out
}

function pearson(a: readonly number[], b: readonly number[]): number {
  const ma = mean(a), mb = mean(b)
  let num = 0, da = 0, db = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i]! - ma, y = b[i]! - mb
    num += x * y; da += x * x; db += y * y
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : NaN
}

/** Spearman rank correlation; NaN under 3 pairs or with no spread. */
export function spearman(pairs: readonly Pair[]): number {
  if (pairs.length < 3) return NaN
  return pearson(ranks(pairs.map((p) => p.projected)), ranks(pairs.map((p) => p.actual)))
}

/**
 * Of the players a source ranked in its top `n`, the share who finished in the
 * actual top `n` — "was my projected RB1–24 actually an RB1–24".
 */
export function topNHitRate(pairs: readonly Pair[], n: number): number {
  if (pairs.length < n) return NaN
  const byProjected = pairs.map((p, i) => [p.projected, i] as const).sort((a, b) => b[0] - a[0]).slice(0, n).map(([, i]) => i)
  const actualTop = new Set(pairs.map((p, i) => [p.actual, i] as const).sort((a, b) => b[0] - a[0]).slice(0, n).map(([, i]) => i))
  return byProjected.filter((i) => actualTop.has(i)).length / n
}

/** A seeded PRNG so bootstrap intervals reproduce run to run. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface Interval { estimate: number; low: number; high: number }

/**
 * Block bootstrap over clusters (weeks): resample whole weeks with
 * replacement, so correlated player-weeks inside a week aren't treated as
 * independent. `stat` gets the concatenated items of the drawn clusters.
 */
export function bootstrap<T>(
  clusters: readonly (readonly T[])[], stat: (items: T[]) => number,
  { draws = 2000, seed = 2026, level = 0.95 } = {},
): Interval {
  const estimate = stat(clusters.flat())
  if (clusters.length < 2) return { estimate, low: NaN, high: NaN }
  const rand = mulberry32(seed)
  const values: number[] = []
  for (let d = 0; d < draws; d++) {
    const items: T[] = []
    for (let c = 0; c < clusters.length; c++) items.push(...clusters[Math.floor(rand() * clusters.length)]!)
    const v = stat(items)
    if (Number.isFinite(v)) values.push(v)
  }
  values.sort((a, b) => a - b)
  const q = (p: number) => values[Math.min(values.length - 1, Math.max(0, Math.floor(p * values.length)))]!
  return { estimate, low: q((1 - level) / 2), high: q(1 - (1 - level) / 2) }
}

export interface SignTest { wins: number; losses: number; ties: number; pValue: number }

/** Two-sided exact sign test; ties are dropped. */
export function signTest(wins: number, losses: number, ties = 0): SignTest {
  const n = wins + losses
  if (n === 0) return { wins, losses, ties, pValue: 1 }
  const k = Math.min(wins, losses)
  // log-space binomial to stay finite for large n
  const logC = (n: number, r: number) => lgamma(n + 1) - lgamma(r + 1) - lgamma(n - r + 1)
  let tail = 0
  for (let i = 0; i <= k; i++) tail += Math.exp(logC(n, i) - n * Math.LN2)
  return { wins, losses, ties, pValue: Math.min(1, 2 * tail) }
}

/** Lanczos log-gamma. */
function lgamma(x: number): number {
  const g = 7
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x)
  x -= 1
  let a = c[0]!
  const t = x + g + 0.5
  for (let i = 1; i < g + 2; i++) a += c[i]! / (x + i)
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a)
}
