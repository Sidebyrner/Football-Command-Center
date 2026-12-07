/**
 * LOCKED. Shared by the lookahead test and the grader's startup check:
 * corrupt every number from `week` onward, rebuild the views, and confirm the
 * model's projections for `week` don't move.
 */
import type { SeasonData } from '../src/backtest/asOfWeek'
import { Backtest } from '../src/backtest/sources'
import { actualsForWeek, HALF_PPR, nflverseSeasonData, viewsForWeek } from './build_views'
import type { PregameView, ScoringInfo } from './view'

function corruptRows(json: any, week: number): any {
  const w = json.fields.indexOf('week')
  const players = Object.fromEntries(Object.entries(json.players as Record<string, unknown[][]>).map(([id, rows]) => [id,
    rows.map((r) => ((r[w] as number) >= week ? r.map((v, i) => (i !== w && typeof v === 'number' ? v * 7 + 3 : v)) : r))]))
  return { ...json, players }
}

/** Every number at or after `week` scaled (×7 + 3), so any leak changes the answer. */
export function corrupt(data: SeasonData, week: number): SeasonData {
  const stats = new Map([...data.stats].map(([w, byID]) => [w, w < week ? byID : new Map([...byID].map(([id, line]) => [id, {
    ...line, stats: Object.fromEntries(Object.entries(line.stats).map(([k, v]) => [k, k === 'gp' ? v : v * 7 + 3])),
  }]))]))
  return {
    ...data,
    stats,
    weeklyJSON: { ...data.weeklyJSON, [data.season]: corruptRows(data.weeklyJSON[data.season], week) },
    usageJSON: data.usageJSON ? corruptRows(data.usageJSON, week) : undefined,
  }
}

const SCORING = { id: 'ppr' as const, label: 'Half PPR', settings: HALF_PPR }

/** Returns a description of the first leak found, or undefined when clean. */
export function leakCheck(project: (v: PregameView, s: ScoringInfo) => number | null, season = 2024, weeks = [3, 10]): string | undefined {
  const info = { id: 'half', pointsPerReception: 0.5 }
  const clean = new Backtest(nflverseSeasonData(season, HALF_PPR), SCORING)
  for (const week of weeks) {
    const dirty = new Backtest(corrupt(clean.data, week), SCORING)
    const ids = Object.entries(actualsForWeek(clean, week)).filter(([, a]) => a.eligible).map(([id]) => id)
    const a = viewsForWeek(clean, week, ids)
    const b = viewsForWeek(dirty, week, ids)
    if (JSON.stringify(a) !== JSON.stringify(b)) return `views for ${season} wk ${week} changed when later weeks were corrupted`
    for (let i = 0; i < a.length; i++) {
      if (project(a[i]!, info) !== project(b[i]!, info)) return `projection for ${a[i]!.id} ${season} wk ${week} reads later weeks`
    }
  }
  return undefined
}
