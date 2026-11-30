/**
 * The projection sources the backtest compares, behind one interface. Every
 * source is asked the same question — points for this player in week N, in
 * one scoring — and may answer `undefined`, never a fabricated zero.
 */
import type { Position } from '@core/Position'
import { playerPosition } from '@data/playerIndex'
import { LEGACY_TUNING, projectCommandCenter, type CommandCenterInputs, type ProjectionTuning } from '@core/CommandCenterProjection'
import { scoreSleeperStats, SLEEPER_STANDARD } from '@core/SleeperStatScoring'
import { played } from '@data/insightsModels'
import { buildAsOfWeek, type AsOfWeek, type SeasonData } from './asOfWeek'

export type SourceID = 'commandCenter' | 'commandCenterTuned' | 'hybrid' | 'sleeperCalibrated' | 'sleeper' | 'espn' | 'seasonAverage' | 'lastWeek'

export const SOURCE_LABEL: Readonly<Record<SourceID, string>> = {
  commandCenter: 'Command Center (before tuning)',
  commandCenterTuned: 'Command Center (tuned)',
  hybrid: 'Command Center hybrid',
  sleeper: 'Sleeper (Rotowire)',
  sleeperCalibrated: 'Sleeper, rescored by Command Center',
  espn: 'ESPN',
  seasonAverage: 'Season average',
  lastWeek: 'Last week',
}

/** Standard full PPR in Sleeper's keys — the headline scoring. */
export const SLEEPER_PPR: Readonly<Record<string, number>> = { ...SLEEPER_STANDARD, rec: 1 }

export interface Scoring {
  id: 'ppr' | 'league'
  label: string
  settings: Readonly<Record<string, number>>
}

export interface Source {
  id: SourceID
  project(playerID: string, week: number): number | undefined
}

/**
 * ESPN's projection, already in points for one scoring: week → Sleeper id →
 * points. Built by the caller from the snapshot (ESPN keys its own players).
 */
export type ESPNPoints = ReadonlyMap<number, ReadonlyMap<string, number>>

export class Backtest {
  readonly data: SeasonData
  private readonly asOf = new Map<number, AsOfWeek>()
  private readonly inputsCache = new Map<string, CommandCenterInputs | undefined>()
  private readonly ccCache = new Map<string, number | undefined>()
  /** Per-stat actual ÷ projected ratios, learned on training weeks; see `calibrate`. */
  calibration: Readonly<Record<string, number>> = {}
  /** Which source the hybrid uses at each position; see `chooseHybrid`. */
  hybridChoice: Partial<Record<Position, SourceID>> = {}
  /** The candidate tuning `commandCenterTuned` projects with; swap it freely. */
  tuning: ProjectionTuning = LEGACY_TUNING

  /** `data` with the league's scoring swapped for `scoring`, so the Command Center projects in it. */
  constructor(data: SeasonData, readonly scoring: Scoring, readonly espn?: ESPNPoints) {
    this.data = { ...data, league: { ...data.league, scoringSettings: { ...scoring.settings } } }
  }

  week(week: number): AsOfWeek {
    let w = this.asOf.get(week)
    if (!w) { w = buildAsOfWeek(this.data, week); this.asOf.set(week, w) }
    return w
  }

  /** What he scored, `undefined` when he didn't play. */
  actual(playerID: string, week: number): number | undefined {
    const line = this.data.stats.get(week)?.get(playerID)
    return line && played(line) ? scoreSleeperStats(line.stats, this.scoring.settings).points : undefined
  }

  /** Points in each played week before `week`, ascending. */
  history(playerID: string, week: number): { week: number; points: number }[] {
    const out: { week: number; points: number }[] = []
    for (const w of [...this.data.stats.keys()].sort((a, b) => a - b)) {
      if (w >= week) break
      const p = this.actual(playerID, w)
      if (p !== undefined) out.push({ week: w, points: p })
    }
    return out
  }

  /** The projector's inputs for week N, built once — tuning only changes the formula. */
  inputs(id: string, week: number): CommandCenterInputs | undefined {
    const key = `${week}|${id}`
    if (!this.inputsCache.has(key)) this.inputsCache.set(key, this.week(week).projector.inputs(id))
    return this.inputsCache.get(key)
  }

  /** Command Center's number under any tuning. */
  commandCenter(id: string, week: number, tuning: ProjectionTuning = LEGACY_TUNING): number | undefined {
    const inputs = this.inputs(id, week)
    return inputs ? projectCommandCenter(inputs, 'xfp', tuning).weekly : undefined
  }

  /**
   * Learns how far Sleeper's projected stat counts run from what players
   * actually record, one ratio per stat the league pays for, over played
   * player-weeks in `weeks` only. Rotowire's first downs and long-play
   * buckets are the reason this exists.
   */
  calibrate(weeks: readonly number[], minimumProjected = 50): Record<string, number> {
    const projected: Record<string, number> = {}
    const actual: Record<string, number> = {}
    for (const week of weeks) {
      for (const [id, p] of this.data.projections.get(week) ?? []) {
        const line = this.data.stats.get(week)?.get(id)
        if (!line || !played(line) || !(this.sources.sleeper.project(id, week)! > 0)) continue
        for (const key of Object.keys(this.scoring.settings)) {
          if (!this.scoring.settings[key]) continue
          projected[key] = (projected[key] ?? 0) + (p.stats[key] ?? 0)
          actual[key] = (actual[key] ?? 0) + (line.stats[key] ?? 0)
        }
      }
    }
    const out: Record<string, number> = {}
    for (const key of Object.keys(projected)) {
      if (projected[key]! >= minimumProjected) out[key] = actual[key]! / projected[key]!
    }
    this.calibration = out
    return out
  }

  readonly sources: Readonly<Record<SourceID, Source>> = {
    commandCenter: {
      id: 'commandCenter',
      project: (id, week) => {
        const key = `${week}|${id}`
        if (!this.ccCache.has(key)) this.ccCache.set(key, this.commandCenter(id, week))
        return this.ccCache.get(key)
      },
    },
    commandCenterTuned: { id: 'commandCenterTuned', project: (id, week) => this.commandCenter(id, week, this.tuning) },
    hybrid: {
      id: 'hybrid',
      project: (id, week) => {
        const p = this.data.players.players[id]
        const choice = p ? this.hybridChoice[playerPosition(p)!] : undefined
        return choice ? this.sources[choice].project(id, week) : undefined
      },
    },
    sleeper: {
      id: 'sleeper',
      project: (id, week) => {
        const p = this.data.projections.get(week)?.get(id)
        return p ? scoreSleeperStats(p.stats, this.scoring.settings).points : undefined
      },
    },
    sleeperCalibrated: {
      id: 'sleeperCalibrated',
      project: (id, week) => {
        const p = this.data.projections.get(week)?.get(id)
        if (!p) return undefined
        const stats: Record<string, number> = {}
        for (const [k, v] of Object.entries(p.stats)) stats[k] = v * (this.calibration[k] ?? 1)
        return scoreSleeperStats(stats, this.scoring.settings).points
      },
    },
    espn: { id: 'espn', project: (id, week) => this.espn?.get(week)?.get(id) },
    seasonAverage: {
      id: 'seasonAverage',
      project: (id, week) => {
        const h = this.history(id, week)
        return h.length ? h.reduce((s, w) => s + w.points, 0) / h.length : undefined
      },
    },
    lastWeek: {
      id: 'lastWeek',
      project: (id, week) => this.history(id, week).at(-1)?.points,
    },
  }
}
