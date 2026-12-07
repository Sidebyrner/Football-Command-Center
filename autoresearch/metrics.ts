/**
 * LOCKED. Scoring math for the grader and the holdout scorer.
 *
 * A record is one eligible player-week: what he scored and what a model said.
 * `pred === null` means no projection: it counts against coverage and is left
 * out of every error metric. Nothing is ever filled in as 0.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActualsFile, ViewFile } from './build_views'
import type { PregameView, ScoringInfo, SkillPosition } from './view'

export interface GradeRecord {
  season: number
  week: number
  id: string
  position: SkillPosition
  actual: number
  /** Points in his most recent game before this week (any skill player who played), for the after-a-big-game slice. */
  previous?: number
  pred: number | null
}

export type Model = (view: PregameView, scoring: ScoringInfo) => number | null

export interface Split {
  views: PregameView[]
  actual: Map<string, { actual: number; previous?: number }>
}

const key = (season: number, week: number, id: string) => `${season}|${week}|${id}`

/** Loads views + actuals for the given season-weeks from one cache directory. */
export function loadSplit(dir: string, files: { views: string; actuals: string }[]): Split {
  const views: PregameView[] = []
  const actual = new Map<string, { actual: number; previous?: number }>()
  const lastPoints = new Map<string, { season: number; week: number; points: number }>()
  const loaded = files.map((f) => ({ v: JSON.parse(readFileSync(join(dir, f.views), 'utf8')) as ViewFile, a: JSON.parse(readFileSync(join(dir, f.actuals), 'utf8')) as ActualsFile }))
  loaded.sort((x, y) => x.a.season - y.a.season || x.a.week - y.a.week)
  for (const { v, a } of loaded) {
    for (const [id, p] of Object.entries(a.players)) {
      if (!p.eligible) continue
      const prev = lastPoints.get(id)
      actual.set(key(a.season, a.week, id), { actual: p.points, previous: prev && prev.season === a.season ? prev.points : undefined })
    }
    for (const [id, p] of Object.entries(a.players)) lastPoints.set(id, { season: a.season, week: a.week, points: p.points })
    views.push(...v.views)
  }
  return { views, actual }
}

export function predict(split: Split, model: Model, scoring: ScoringInfo): GradeRecord[] {
  const out: GradeRecord[] = []
  for (const v of split.views) {
    const a = split.actual.get(key(v.season, v.week, v.id))
    if (!a) continue
    let pred = model(v, scoring)
    if (pred !== null && !Number.isFinite(pred)) pred = null
    out.push({ season: v.season, week: v.week, id: v.id, position: v.position, actual: a.actual, previous: a.previous, pred })
  }
  return out
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : Number.NaN)

function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b)
  if (!s.length) return Number.NaN
  const i = (s.length - 1) * q
  const lo = Math.floor(i)
  return s[lo]! + (s[Math.ceil(i)]! - s[lo]!) * (i - lo)
}

function ranks(xs: number[]): number[] {
  const idx = xs.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0])
  const r = new Array<number>(xs.length)
  for (let i = 0; i < idx.length;) {
    let j = i
    while (j + 1 < idx.length && idx[j + 1]![0] === idx[i]![0]) j++
    for (let k = i; k <= j; k++) r[idx[k]![1]] = (i + j) / 2
    i = j + 1
  }
  return r
}

function spearman(a: number[], b: number[]): number {
  if (a.length < 3) return Number.NaN
  const ra = ranks(a)
  const rb = ranks(b)
  const ma = mean(ra)
  const mb = mean(rb)
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i]! - ma) * (rb[i]! - mb)
    da += (ra[i]! - ma) ** 2
    db += (rb[i]! - mb) ** 2
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : Number.NaN
}

export const POSITIONS: SkillPosition[] = ['QB', 'RB', 'WR', 'TE']

export interface Metrics {
  eligible: number
  covered: number
  coverage: number
  mae: number
  bias: number
  byPosition: Record<SkillPosition, { n: number; mae: number }>
  bySeason: Record<string, { n: number; mae: number }>
  /** Mean within-position-week Spearman rank correlation (projected vs actual). */
  spearman: number
  /** The week after a game in the top 10% of his position's eligible weeks that season. */
  afterBigGame: { n: number; mae: number; bias: number }
}

/** The top-10% line per season and position, from eligible player-weeks. */
function bigGameLines(records: GradeRecord[]): Map<string, number> {
  const by = new Map<string, number[]>()
  for (const r of records) {
    const k = `${r.season}|${r.position}`
    if (!by.has(k)) by.set(k, [])
    by.get(k)!.push(r.actual)
  }
  return new Map([...by].map(([k, xs]) => [k, quantile(xs, 0.9)]))
}

export function metrics(records: GradeRecord[]): Metrics {
  const covered = records.filter((r) => r.pred !== null)
  const err = (r: GradeRecord) => Math.abs(r.pred! - r.actual)
  const byPosition = Object.fromEntries(POSITIONS.map((p) => {
    const xs = covered.filter((r) => r.position === p)
    return [p, { n: xs.length, mae: mean(xs.map(err)) }]
  })) as Metrics['byPosition']
  const seasons = [...new Set(records.map((r) => r.season))].sort()
  const bySeason = Object.fromEntries(seasons.map((s) => {
    const xs = covered.filter((r) => r.season === s)
    return [String(s), { n: xs.length, mae: mean(xs.map(err)) }]
  }))
  const groups = new Map<string, GradeRecord[]>()
  for (const r of covered) {
    const k = `${r.season}|${r.week}|${r.position}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(r)
  }
  const rhos = [...groups.values()].map((g) => spearman(g.map((r) => r.pred!), g.map((r) => r.actual))).filter(Number.isFinite)
  const lines = bigGameLines(records)
  const after = covered.filter((r) => r.previous !== undefined && r.previous >= lines.get(`${r.season}|${r.position}`)!)
  return {
    eligible: records.length,
    covered: covered.length,
    coverage: records.length ? covered.length / records.length : Number.NaN,
    mae: mean(covered.map(err)),
    bias: mean(covered.map((r) => r.pred! - r.actual)),
    byPosition,
    bySeason,
    spearman: mean(rhos),
    afterBigGame: { n: after.length, mae: mean(after.map(err)), bias: mean(after.map((r) => r.pred! - r.actual)) },
  }
}

/** Deterministic PRNG so the bootstrap gives the same answer every run. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Paired week-block bootstrap: resample whole weeks with replacement and
 * count how often the candidate's MAE beats the incumbent's, on player-weeks
 * both project. Weeks are the unit because errors within a week are correlated.
 */
export function bootstrapWinRate(candidate: GradeRecord[], incumbent: GradeRecord[], resamples = 1000, seed = 20261207): number {
  const inc = new Map(incumbent.map((r) => [`${r.season}|${r.week}|${r.id}`, r]))
  const byWeek = new Map<string, { c: number; i: number; n: number }>()
  for (const r of candidate) {
    const o = inc.get(`${r.season}|${r.week}|${r.id}`)
    if (r.pred === null || !o || o.pred === null) continue
    const k = `${r.season}|${r.week}`
    const b = byWeek.get(k) ?? { c: 0, i: 0, n: 0 }
    b.c += Math.abs(r.pred - r.actual)
    b.i += Math.abs(o.pred - o.actual)
    b.n++
    byWeek.set(k, b)
  }
  const weeks = [...byWeek.values()]
  if (!weeks.length) return 0
  const rand = mulberry32(seed)
  let wins = 0
  for (let s = 0; s < resamples; s++) {
    let c = 0
    let i = 0
    for (let k = 0; k < weeks.length; k++) {
      const w = weeks[Math.floor(rand() * weeks.length)]!
      c += w.c
      i += w.i
    }
    if (c < i) wins++
  }
  return wins / resamples
}

/** Cache files for the given seasons (views + actuals pairs), sorted. */
export function splitFiles(dir: string, kind: 'views' | 'holdout', seasons: number[], weeks?: number[]): { views: string; actuals: string }[] {
  const names = readdirSync(join(dir, kind)).sort()
  const out: { views: string; actuals: string }[] = []
  for (const n of names) {
    const m = kind === 'views' ? /^(\d{4})-(\d{2})\.json$/.exec(n) : /^(\d{4})-(\d{2})\.views\.json$/.exec(n)
    if (!m) continue
    const season = Number(m[1])
    const week = Number(m[2])
    if (!seasons.includes(season) || (weeks && !weeks.includes(week))) continue
    out.push(kind === 'views'
      ? { views: `views/${n}`, actuals: `actuals/${n}` }
      : { views: `holdout/${n}`, actuals: `holdout/${n.replace('.views.', '.actuals.')}` })
  }
  return out
}
