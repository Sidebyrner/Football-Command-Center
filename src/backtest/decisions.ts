/**
 * Decisions, not error bars: would a manager using each source have started
 * the right player, set a better lineup, won more matchups, picked up the
 * better free agent? Every source plays by the same rules — the same rosters,
 * the same pregame availability (Sleeper's projection > 0) and the same
 * opponent scores.
 */
import type { Position } from '@core/Position'
import { optimizeLineup } from '@core/LineupOptimizer'
import { parseSlots, type Slot, type SlotTemplate } from '@core/RosterSlots'
import { playerPosition } from '@data/playerIndex'
import type { SleeperMatchup } from '@data/sleeperModels'
import { pregameActive, SKILL_POSITIONS, type PlayerWeek } from './evaluate'
import { signTest, type SignTest } from './metrics'
import type { Backtest, SourceID } from './sources'

const IDP: ReadonlySet<Position> = new Set(['LB', 'DL', 'DB'])
const isIDPSlot = (s: Slot) => [...s.eligible].every((p) => IDP.has(p))

// MARK: - Start/sit close calls

export interface CloseCallResult {
  source: SourceID
  calls: number
  right: number
  rate: number
}

/**
 * Same-position pairs from the pool whose consensus (mean of every source)
 * is within `margin` points — the coin-flip decisions a manager agonises over.
 * Each source "starts" whichever it projects higher.
 */
export function closeCalls(pws: readonly PlayerWeek[], sources: SourceID[], margin = 3): { pairs: number; results: CloseCallResult[]; versus: Partial<Record<SourceID, SignTest>> } {
  const groups = new Map<string, PlayerWeek[]>()
  for (const p of pws) { const k = `${p.week}|${p.position}`; const a = groups.get(k) ?? []; a.push(p); groups.set(k, a) }
  const right: Record<string, number> = {}
  const calls: Record<string, number> = {}
  const head: Record<string, [number, number]> = {}
  let pairs = 0
  const consensus = (p: PlayerWeek) => sources.reduce((s, id) => s + p.projected[id]!, 0) / sources.length
  for (const g of groups.values()) {
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const a = g[i]!, b = g[j]!
      if (a.actual === b.actual || Math.abs(consensus(a) - consensus(b)) > margin) continue
      pairs++
      const aBetter = a.actual > b.actual
      const correct: Partial<Record<SourceID, boolean>> = {}
      for (const s of sources) {
        const pa = a.projected[s]!, pb = b.projected[s]!
        if (pa === pb) continue
        calls[s] = (calls[s] ?? 0) + 1
        const ok = (pa > pb) === aBetter
        correct[s] = ok
        if (ok) right[s] = (right[s] ?? 0) + 1
      }
      for (const s of sources) {
        if (s === 'commandCenter' || correct.commandCenter === undefined || correct[s] === undefined || correct.commandCenter === correct[s]) continue
        const h = (head[s] ??= [0, 0])
        if (correct.commandCenter) h[0]++; else h[1]++
      }
    }
  }
  return {
    pairs,
    results: sources.map((s) => ({ source: s, calls: calls[s] ?? 0, right: right[s] ?? 0, rate: (right[s] ?? 0) / Math.max(1, calls[s] ?? 0) })),
    versus: Object.fromEntries(Object.entries(head).map(([s, [w, l]]) => [s, signTest(w, l)])),
  }
}

// MARK: - Lineup simulation

export interface TeamWeek {
  week: number
  rosterID: number
  opponentRosterID?: number
  opponentScore?: number
  /** Points the lineup the manager actually set scored, recomputed from stat lines. */
  setLineup: number
  /** Sleeper's own number for the same lineup, as a check on the recompute. */
  sleeperReported?: number
  /** Perfect hindsight: the best legal lineup by actual points. */
  hindsight: number
  bySource: Partial<Record<SourceID, number>>
}

export interface LineupSummary {
  source: SourceID | 'setLineup' | 'hindsight'
  pointsPerWeek: number
  /** Points per week against the lineup actually set. */
  gainPerWeek: number
  wins: number
  games: number
}

/** The slots a source chooses for; IDP slots stay as the manager set them, the same for every source. */
function chosenTemplate(template: SlotTemplate): { choose: SlotTemplate; fixedIdx: number[] } {
  const fixedIdx = template.starters.map((s, i) => (isIDPSlot(s) ? i : -1)).filter((i) => i >= 0)
  return { choose: { ...template, starters: template.starters.filter((s) => !isIDPSlot(s)) }, fixedIdx }
}

export function simulateLineups(bt: Backtest, weeks: number[], sources: SourceID[]): TeamWeek[] {
  const template = parseSlots(bt.data.league.rosterPositions)
  const { choose, fixedIdx } = chosenTemplate(template)
  const positionOf = (id: string) => { const p = bt.data.players.players[id]; return p ? playerPosition(p) : undefined }
  const out: TeamWeek[] = []
  for (const week of weeks) {
    const ms = bt.data.matchups.get(week) ?? []
    const byMatchup = new Map<number, SleeperMatchup[]>()
    for (const m of ms) if (m.matchupID !== undefined) { const a = byMatchup.get(m.matchupID) ?? []; a.push(m); byMatchup.set(m.matchupID, a) }
    for (const m of ms) {
      // Sleeper's own per-player points for this roster: exact in league
      // scoring, IDP included. Only used when scoring is the league's.
      const official = bt.scoring.id === 'league' ? m.playersPoints : undefined
      const points = (id: string | undefined, w: number) =>
        !id || id === '0' ? 0 : official?.[id] ?? bt.actual(id, w) ?? 0
      const starters = m.starters ?? []
      const fixed = fixedIdx.reduce((s, i) => s + points(starters[i], week), 0)
      const choosable = starters.filter((_, i) => !fixedIdx.includes(i))
      const roster = (m.players ?? []).filter((id) => { const p = positionOf(id); return p !== undefined && !IDP.has(p) })
      const setLineup = fixed + choosable.reduce((s, id) => s + points(id, week), 0)
      const lineupWith = (valueOf: (id: string) => number | undefined) => {
        const proposal = optimizeLineup({ currentStarterIDs: choosable, playerIDs: roster, template: choose, positions: positionOf, valueOf })
        return fixed + proposal.proposedIDs.reduce((s, id) => s + points(id, week), 0)
      }
      const hindsight = lineupWith((id) => points(id, week))
      const bySource: Partial<Record<SourceID, number>> = {}
      for (const s of sources) {
        bySource[s] = lineupWith((id) => (pregameActive(bt, id, week) ? bt.sources[s].project(id, week) : undefined))
      }
      const opponent = m.matchupID !== undefined ? byMatchup.get(m.matchupID)?.find((o) => o.rosterID !== m.rosterID) : undefined
      out.push({
        week, rosterID: m.rosterID, opponentRosterID: opponent?.rosterID,
        opponentScore: opponent?.points, setLineup, sleeperReported: m.points, hindsight, bySource,
      })
    }
  }
  return out
}

export function summariseLineups(rows: readonly TeamWeek[], sources: SourceID[]): LineupSummary[] {
  const games = rows.filter((r) => r.opponentScore !== undefined)
  const sum = (f: (r: TeamWeek) => number) => rows.reduce((s, r) => s + f(r), 0)
  const weeks = Math.max(1, rows.length)
  const set = sum((r) => r.setLineup)
  const row = (source: LineupSummary['source'], f: (r: TeamWeek) => number): LineupSummary => ({
    source,
    pointsPerWeek: sum(f) / weeks,
    gainPerWeek: (sum(f) - set) / weeks,
    // Counterfactual: this lineup against the opponent's real score.
    wins: games.filter((r) => f(r) > r.opponentScore!).length,
    games: games.length,
  })
  return [
    row('setLineup', (r) => r.setLineup),
    ...sources.map((s) => row(s, (r) => r.bySource[s]!)),
    row('hindsight', (r) => r.hindsight),
  ]
}

// MARK: - Waivers

export interface WaiverResult {
  source: SourceID
  picks: number
  /** Mean actual points of the source's top free agent at each position, that week. */
  thisWeek: number
  /** Mean over that week and the two after (0 for a week he didn't play). */
  nextThree: number
}

/**
 * Each week and skill position, every source names its best free agent — a
 * player on no roster in the league that week whom Sleeper had active.
 */
export function waiverPicks(bt: Backtest, weeks: number[], sources: SourceID[], positions = SKILL_POSITIONS): { results: WaiverResult[]; picks: { week: number; position: Position; source: SourceID; id: string; thisWeek: number }[] } {
  const picks: { week: number; position: Position; source: SourceID; id: string; thisWeek: number; nextThree: number }[] = []
  for (const week of weeks) {
    const rostered = new Set((bt.data.matchups.get(week) ?? []).flatMap((m) => m.players ?? []))
    const pool = [...(bt.data.projections.get(week)?.keys() ?? [])].filter((id) => !rostered.has(id) && pregameActive(bt, id, week))
    for (const position of positions) {
      const atPos = pool.filter((id) => { const p = bt.data.players.players[id]; return p && playerPosition(p) === position })
      for (const s of sources) {
        let best: string | undefined
        let bestV = -Infinity
        for (const id of atPos) {
          const v = bt.sources[s].project(id, week)
          if (v !== undefined && (v > bestV || (v === bestV && best !== undefined && id < best))) { best = id; bestV = v }
        }
        if (!best) continue
        const span = [week, week + 1, week + 2].filter((w) => bt.data.stats.has(w))
        const nextThree = span.reduce((acc, w) => acc + (bt.actual(best!, w) ?? 0), 0) / span.length
        picks.push({ week, position, source: s, id: best, thisWeek: bt.actual(best, week) ?? 0, nextThree })
      }
    }
  }
  const results = sources.map((s) => {
    const mine = picks.filter((p) => p.source === s)
    const avg = (f: (p: (typeof mine)[number]) => number) => mine.reduce((a, p) => a + f(p), 0) / Math.max(1, mine.length)
    return { source: s, picks: mine.length, thisWeek: avg((p) => p.thisWeek), nextThree: avg((p) => p.nextThree) }
  })
  return { results, picks }
}
