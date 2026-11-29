/**
 * Weekly stat lines built from nflverse (scripts/preprocess-nflverse.mjs →
 * `weekstats/{season}-wk{n}.json` on the data branch), in the same shape and
 * stat keys as Sleeper's stats route — so `decodeWeekStat` and every model
 * downstream read them unchanged.
 *
 * Players the ID crosswalk doesn't know yet (mostly rookies) arrive keyed
 * `gsis:…` or `pfr:…` with their name, team and position. They are matched to
 * Sleeper's player list here by normalized name and team; an unmatched line is
 * dropped. scripts/lib/resolveGsisLines.mjs is the same logic for the validator.
 */
import { decodeWeekStat, type SleeperWeekStat } from './insightsModels'
import type { PlayerIndex } from './playerIndex'
import { isObject } from './decode'

const SUFFIX = /\b(jr|sr|ii|iii|iv|v)\b/g

export const isUnresolvedID = (id: unknown) => /^(gsis|pfr):/.test(String(id))

export function normalizeLineName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[.'’-]/g, '')
    .replace(SUFFIX, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** `name|team` → Sleeper id, for pairs that are unique in the index. */
export function nameTeamIndex(index: PlayerIndex): Map<string, string> {
  const out = new Map<string, string>()
  const dupes = new Set<string>()
  for (const p of Object.values(index.players)) {
    if (!p.team) continue
    const key = `${normalizeLineName(p.name)}|${p.team}`
    if (out.has(key)) dupes.add(key)
    else out.set(key, p.id)
  }
  for (const k of dupes) out.delete(k)
  return out
}

type RawLine = Record<string, unknown> & { player_id?: unknown; stats?: Record<string, number>; player?: Record<string, unknown>; team?: unknown }

/** The `lines` array of a weekstats file. */
export function weekStatsLines(json: unknown): RawLine[] {
  if (!isObject(json) || !Array.isArray(json.lines)) throw new Error('expected a weekstats file with lines')
  return json.lines.filter(isObject) as RawLine[]
}

export interface ResolvedWeekStats {
  lines: SleeperWeekStat[]
  /** Unresolved lines matched to a Sleeper id by name and team. */
  matched: number
  /** Unresolved lines with no unique name-and-team match, left out. */
  unmatched: number
}

/**
 * Resolves `gsis:`/`pfr:` ids against the player list, merges a rookie's
 * stats line with his snaps-only line, and decodes everything.
 */
export function resolveWeekStats(raw: readonly RawLine[], names: Map<string, string>, index?: PlayerIndex): ResolvedWeekStats {
  const byID = new Map<string, RawLine>()
  let matched = 0
  let unmatched = 0
  for (const original of raw) {
    let id = String(original.player_id ?? '')
    if (isUnresolvedID(id)) {
      const p = original.player ?? {}
      const name = normalizeLineName(`${String(p.first_name ?? '')} ${String(p.last_name ?? '')}`)
      const found = names.get(`${name}|${String(original.team ?? '')}`)
      if (!found) { unmatched++; continue }
      matched++
      id = found
    }
    // Sleeper's own position label, as its lines carry it: the models group by it (DvP, streams).
    const known = index?.players[id]
    const player = known?.positionCode ? { ...(original.player ?? {}), position: known.positionCode } : original.player
    const line: RawLine = { ...original, player_id: id, player, stats: { ...(original.stats ?? {}) } }
    const prev = byID.get(id)
    if (!prev) { byID.set(id, line); continue }
    for (const [k, v] of Object.entries(line.stats ?? {})) if (prev.stats![k] === undefined) prev.stats![k] = v
  }
  return { lines: [...byID.values()].map(decodeWeekStat), matched, unmatched }
}
