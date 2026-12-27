/**
 * Free agents ranked by what they add to *your* best legal lineup — a port of
 * FCApp `LineupUpgrades.swift` (`LineupUpgrade`, `LineupUpgradeFinder`).
 *
 * Never by raw points, which can't be compared across positions or scoring
 * systems. The one rule, in any league: your best lineup with him (and without
 * the player you'd drop) minus your best lineup today. `optimizeLineup` reads
 * the league's own slots, so FLEX, Superflex, 2QB, IDP and no-kicker leagues
 * all come out right with no special cases, and every value is already in the
 * league's own scoring.
 */
import { optimizeLineup, type LineupProposal } from '@core/LineupOptimizer'
import type { Position } from '@core/Position'
import type { SlotTemplate } from '@core/RosterSlots'
import { roundAwayFromZero } from '@core/rounding'

export interface LineupUpgrade {
  playerID: string
  position: Position
  /** Points per game your best lineup gains, net of the drop. */
  gain: number
  /** The starter he'd push out of your lineup, when one leaves it. */
  replacesID?: string
  /** Who you'd drop to make room; `undefined` with an open roster spot. */
  dropID?: string
}

/**
 * Gains under the larger of half a point and a tenth of your average
 * starter's points are noise. Per starter, not per lineup, so a league with
 * more slots doesn't get a higher bar just for having more of them.
 */
export const MINIMUM_GAIN = 0.5
export const MINIMUM_SHARE = 0.1
/**
 * No position — and no one starter being replaced — may take more than this
 * many spots, so the list covers different needs instead of eight ways to fill
 * the same slot.
 */
export const PER_POSITION = 3
/** Candidates valued per position before the lineup is re-run for each. */
export const POOL_PER_POSITION = 25

export const upgradeThreshold = (lineupTotal: number, starters: number) => Math.max(MINIMUM_GAIN, (MINIMUM_SHARE * lineupTotal) / Math.max(starters, 1))

export interface FindUpgradesInput {
  currentStarterIDs: readonly string[]
  /** Everyone on your roster except IR slots. */
  rosterIDs: readonly string[]
  /** Who you could drop — your bench, minus IR-eligible players. */
  dropIDs: readonly string[]
  /** A free roster spot means the add costs nobody. */
  hasOpenSpot: boolean
  candidateIDs: readonly string[]
  template: SlotTemplate
  positions: (id: string) => Position | undefined
  /** The basis; `undefined` means he can't be valued or can't play. */
  valueOf: (id: string) => number | undefined
  name: (id: string) => string
  /** Higher first after gain — the planner passes short weeks covered. */
  tieBreak?: (id: string) => number
  limit?: number
}

export function findLineupUpgrades(input: FindUpgradesInput): LineupUpgrade[] {
  const { currentStarterIDs, rosterIDs, dropIDs, hasOpenSpot, candidateIDs, template, positions, valueOf, name } = input
  const tieBreak = input.tieBreak ?? (() => 0)
  const limit = input.limit ?? 10
  const best = (ids: readonly string[]): LineupProposal =>
    optimizeLineup({ currentStarterIDs, playerIDs: ids, template, positions, valueOf })

  const today = best(rosterIDs)
  const before = today.proposedTotal ?? 0
  const bar = upgradeThreshold(before, template.starters.length)
  const startingToday = new Set(today.proposedIDs.filter((x): x is string => !!x))

  // The drop that costs least: the weakest bench player on the same basis,
  // an unvalued one first (he adds nothing now), then by name.
  const weaker = (a: string, b: string): boolean => {
    const x = valueOf(a), y = valueOf(b)
    if (x !== undefined && y !== undefined) return x !== y ? x < y : name(a) < name(b)
    if (x === undefined && y !== undefined) return true
    if (x !== undefined && y === undefined) return false
    return name(a) < name(b)
  }
  let drop: string | undefined
  if (!hasOpenSpot) {
    for (const id of dropIDs) if (drop === undefined || weaker(id, drop)) drop = id
    if (drop === undefined) return [] // nobody to drop: no add is possible
  }

  // Only positions a starting slot accepts, best few per position.
  const startable = new Set(template.starters.flatMap((s) => [...s.eligible]))
  const pool = new Map<Position, [string, number][]>()
  for (const id of candidateIDs) {
    const position = positions(id), value = valueOf(id)
    if (!position || !startable.has(position) || value === undefined) continue
    if (!pool.has(position)) pool.set(position, [])
    pool.get(position)!.push([id, value])
  }
  const candidates = [...pool.values()].flatMap((list) => [...list].sort((a, b) => b[1] - a[1]).slice(0, POOL_PER_POSITION).map(([id]) => id))

  const kept = rosterIDs.filter((id) => id !== drop)
  const out: LineupUpgrade[] = []
  for (const id of candidates) {
    const after = best([...kept, id])
    const gain = roundAwayFromZero(((after.proposedTotal ?? 0) - before) * 10) / 10
    const position = positions(id)
    if (gain < bar || !position) continue
    const startingAfter = new Set(after.proposedIDs.filter((x): x is string => !!x))
    let pushedOut: string | undefined
    for (const s of startingToday) {
      if (startingAfter.has(s) || s === drop) continue
      if (pushedOut === undefined || (valueOf(s) ?? 0) < (valueOf(pushedOut) ?? 0)) pushedOut = s
    }
    out.push({ playerID: id, position, gain, replacesID: pushedOut, dropID: drop })
  }

  const perPosition = new Map<Position, number>()
  const perReplaced = new Map<string, number>()
  return out
    .sort((a, b) => {
      if (a.gain !== b.gain) return b.gain - a.gain
      const ta = tieBreak(a.playerID), tb = tieBreak(b.playerID)
      if (ta !== tb) return tb - ta
      return name(a.playerID) < name(b.playerID) ? -1 : name(a.playerID) > name(b.playerID) ? 1 : 0
    })
    .filter((u) => {
      const n = perPosition.get(u.position) ?? 0
      const r = u.replacesID !== undefined ? perReplaced.get(u.replacesID) ?? 0 : 0
      if (n >= PER_POSITION || r >= PER_POSITION) return false
      perPosition.set(u.position, n + 1)
      if (u.replacesID !== undefined) perReplaced.set(u.replacesID, r + 1)
      return true
    })
    .slice(0, limit)
}
