/**
 * Reads the committed snapshot in `backtest-data/<season>/` (written by
 * `scripts/backtest/fetch.ts`) into `SeasonData`. Node-only.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeSchedule } from '@core/Schedule'
import { decodeProjection, decodeWeekStat, type SleeperProjection, type SleeperWeekStat } from '@data/insightsModels'
import { decodeCrosswalk, sleeperIDsByESPN } from '@data/playerIdCrosswalk'
import { buildPlayerIndex } from '@data/playerIndex'
import { decodeLeague, decodeMatchup, decodeMember, decodeRoster, type SleeperMatchup } from '@data/sleeperModels'
import type { SeasonData } from './asOfWeek'

export interface ESPNRow {
  espnId: string
  sleeperId?: string
  position?: string
  team?: string
  week: number
  /** ESPN's own full-PPR projection. */
  appliedTotal?: number
  /** Raw ESPN statId → value. */
  stats: Record<string, number>
}

export interface Snapshot {
  data: SeasonData
  weeks: number[]
  /** week → ESPN rows keyed by Sleeper id (rows ESPN couldn't be joined for are dropped). */
  espn: Map<number, Map<string, ESPNRow>>
  espnUnjoined: number
  manifest: unknown
}

const pad = (w: number) => String(w).padStart(2, '0')
const readJSON = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))

export function loadSnapshot(root: string, { season = 2026, repoRoot = process.cwd(), userRosterID }: { season?: number; repoRoot?: string; userRosterID?: number } = {}): Snapshot {
  const dir = join(root, String(season))
  const at = (p: string) => join(dir, p)
  const league = decodeLeague(readJSON(at('league/league.json')))
  const rosters = (readJSON(at('league/rosters.json')) as unknown[]).map(decodeRoster)
  const members = (readJSON(at('league/users.json')) as unknown[]).map(decodeMember)
  const players = buildPlayerIndex(readJSON(at('players-nfl.json')), 0)
  const crosswalk = decodeCrosswalk(readJSON(at('player-ids.json')))

  const weeks: number[] = []
  for (let w = 1; w <= 18; w++) if (existsSync(at(`sleeper/stats-w${pad(w)}.json`))) weeks.push(w)

  const stats = new Map<number, Map<string, SleeperWeekStat>>()
  const projections = new Map<number, Map<string, SleeperProjection>>()
  const matchups = new Map<number, SleeperMatchup[]>()
  for (const w of weeks) {
    const s = new Map<string, SleeperWeekStat>()
    for (const raw of readJSON(at(`sleeper/stats-w${pad(w)}.json`)) as unknown[]) {
      const line = decodeWeekStat(raw)
      if (!s.has(line.playerID)) s.set(line.playerID, line)
    }
    stats.set(w, s)
    const pPath = at(`sleeper/projections-w${pad(w)}.json`)
    if (existsSync(pPath)) {
      const p = new Map<string, SleeperProjection>()
      for (const raw of readJSON(pPath) as unknown[]) {
        const line = decodeProjection(raw)
        if (!p.has(line.playerID)) p.set(line.playerID, line)
      }
      projections.set(w, p)
    }
    const mPath = at(`league/matchups-w${pad(w)}.json`)
    if (existsSync(mPath)) matchups.set(w, (readJSON(mPath) as unknown[]).map(decodeMatchup))
  }

  const bySleeperFromESPN = sleeperIDsByESPN(crosswalk)
  const espn = new Map<number, Map<string, ESPNRow>>()
  let espnUnjoined = 0
  for (const w of weeks) {
    const ePath = at(`espn/projections-w${pad(w)}.json`)
    if (!existsSync(ePath)) continue
    const byID = new Map<string, ESPNRow>()
    for (const row of readJSON(ePath) as ESPNRow[]) {
      const id = row.sleeperId ?? bySleeperFromESPN[row.espnId]
      if (!id) { espnUnjoined++; continue }
      if (!byID.has(id)) byID.set(id, row)
    }
    espn.set(w, byID)
  }

  // Last season's weekly file and the schedule ship with the site.
  const publicData = join(repoRoot, 'public/data')
  const weeklyJSON: Record<number, unknown> = {
    [season]: readJSON(at(`weekly-${season}.json`)),
    // A past season brings its own prior year; the site only ships the last two.
    [season - 1]: readJSON(existsSync(at(`weekly-${season - 1}.json`)) ? at(`weekly-${season - 1}.json`) : join(publicData, `weekly/${season - 1}.json`)),
  }
  const data: SeasonData = {
    season,
    league,
    members,
    players,
    // The snapshot's schedule carries the recorded closing lines; the site's copy may predate them.
    schedule: decodeSchedule(readJSON(existsSync(at(`schedule-${season}.json`)) ? at(`schedule-${season}.json`) : join(publicData, `schedule-${season}.json`))),
    crosswalk,
    weeklyJSON,
    usageJSON: existsSync(at(`usage-${season}.json`)) ? readJSON(at(`usage-${season}.json`)) : undefined,
    injuriesJSON: existsSync(at(`injuries-${season}.json`)) ? readJSON(at(`injuries-${season}.json`)) : undefined,
    stats,
    projections,
    matchups,
    userRosterID,
    rosterOwners: new Map(rosters.filter((r) => r.ownerID).map((r) => [r.rosterID, r.ownerID!] as const)),
  }
  return { data, weeks, espn, espnUnjoined, manifest: existsSync(at('manifest.json')) ? readJSON(at('manifest.json')) : undefined }
}
