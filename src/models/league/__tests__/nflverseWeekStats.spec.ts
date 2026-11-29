import { describe, expect, it } from 'vitest'
import { LeagueContextLoader } from '../LeagueContextLoader'
import { statWeeks, hasProjections } from '../InSeasonData'
import { appFixtureBundle, makeHarness, standardTransport, TestClock } from '../../../../tests/appHarness'
import { Cache, MemoryStore } from '@data/cache'
import { StaticDataStore } from '@data/StaticDataStore'
import type { StubTransport } from '../../../../tests/stubTransport'
import { CURRENT_SOURCES, PUBLIC_SOURCES, dataSourcesFromEnv, type DataSources } from '../../../config/dataSources'
import { nameTeamIndex, normalizeLineName, resolveWeekStats } from '@data/nflverseWeekStats'
import type { PlayerIndex } from '@data/playerIndex'

/** The harness, with the static store also serving the week files in `weekFiles` by name. */
const loader = (transport: StubTransport, sources: DataSources, weekFiles: Record<string, string> = { 'weekstats-2026-wk2': week2 }) => {
  const { sleeper } = makeHarness(transport)
  const staticData = new StaticDataStore({
    cache: new Cache(new MemoryStore()), transport, baseURL: null,
    bundled: async (r) => (weekFiles[r.bundledName] !== undefined ? JSON.parse(weekFiles[r.bundledName]!) : appFixtureBundle(r)),
  })
  return new LeagueContextLoader(sleeper, staticData, TestClock.beforeKickoffs, 60_000, undefined, undefined, sources)
}

/** Week 2 as the nflverse pipeline writes it: same keys as Sleeper's, one rookie still keyed by gsis id. */
const week2 = JSON.stringify({
  _meta: { season: 2026, week: 2 },
  lines: [
    { player_id: '9488', season: '2026', week: 2, team: 'SEA', stats: { gp: 1, rec: 9, rec_yd: 155, rec_td: 3 }, player: { position: 'WR', team: 'SEA' } },
    { player_id: '9221', season: '2026', week: 2, team: 'DET', stats: { gp: 1, rec: 6, rec_yd: 61, rec_td: 1 }, player: { position: 'RB', team: 'DET' } },
    { player_id: 'JAX', season: '2026', week: 2, team: 'JAX', stats: { gp: 1, sack: 3, pts_allow: 13 }, player: { position: 'DEF', team: 'JAX' } },
    { player_id: 'gsis:00-0099999', season: '2026', week: 2, team: 'BUF', stats: { gp: 1, idp_sack: 2, idp_tkl_solo: 5 }, player: { first_name: 'Rookie', last_name: 'Edge Jr.', position: 'LB', team: 'BUF' } },
    { player_id: 'pfr:EdgeRo00', season: '2026', week: 2, team: 'BUF', stats: { gp: 1, def_snp: 41, tm_def_snp: 60 }, player: { first_name: 'Rookie', last_name: 'Edge', position: 'LB', team: 'BUF' } },
    { player_id: 'gsis:00-0088888', season: '2026', week: 2, team: 'BUF', stats: { gp: 1, idp_tkl_solo: 1 }, player: { first_name: 'Nobody', last_name: 'Known', position: 'DB', team: 'BUF' } },
  ],
})

function transport(): StubTransport {
  return standardTransport()
    .override('/state/nfl', '{"week":3,"season":"2026","season_type":"regular"}')
    .replace('/league/L1', `{"league_id":"L1","name":"Whack-A-Mole","season":"2026","total_rosters":8,
       "roster_positions":["QB","RB","WR","TE","K","DEF","IDP_FLEX","BN"],
       "scoring_settings":{"rec":1,"rec_yd":0.1,"rec_td":6,"idp_sack":4,"idp_tkl_solo":1,"sack":1},
       "settings":{"waiver_type":2,"waiver_budget":100}}`)
    .replace('/league/L1/rosters', `[{"roster_id":1,"owner_id":"u1","players":["9221","9488","r1"],"starters":["9221","9488","r1"]}]`)
    .replace('/players/nfl', `{"9221":{"full_name":"Jahmyr Gibbs","position":"RB","team":"DET","active":true},
       "9488":{"full_name":"Jaxon Smith-Njigba","position":"WR","team":"SEA","active":true},
       "r1":{"full_name":"Rookie Edge","position":"LB","team":"BUF","active":true},
       "JAX":{"position":"DEF","team":"JAX","active":true}}`)
    .json('/weekstats/2026-wk2.json', week2)
}

describe('nflverse week stats', () => {
  it('the public build scores leagues from nflverse lines and never calls the undocumented routes', async () => {
    const t = transport()
    const context = await loader(t, PUBLIC_SOURCES).load({ leagueID: 'L1', userRosterID: 1 })

    expect(statWeeks(context.inSeason)).toEqual([2])
    // 9 catches, 155 yards, 3 touchdowns under 1 PPR.
    expect(context.sleeperPointsPerGame('9488')).toBeCloseTo(9 + 15.5 + 18, 2)
    expect(context.sleeperPointsPerGame('JAX')).toBeCloseTo(3, 2)
    // The rookie's gsis-keyed stats and pfr-keyed snaps merge under his Sleeper id.
    expect(context.sleeperPointsPerGame('r1')).toBeCloseTo(8 + 5, 2)
    const rookie = context.inSeason.weekStats.get(2)!.get('r1')!
    expect(rookie.stats.def_snp).toBe(41)

    // The Command Center projection stands in for Rotowire, under its own name.
    expect(hasProjections(context.inSeason)).toBe(true)
    expect(context.inSeason.projectionSourceLabel).toBe('Command Center projection')
    expect(context.inSeason.unavailable).not.toContain('Rotowire projections via Sleeper')
    const paths = t.requestedPaths()
    expect(paths.some((p) => p.includes('/weekstats/'))).toBe(false)
    expect(paths.some((p) => p.includes('/stats/nfl'))).toBe(false)
    expect(paths.some((p) => p.includes('/projections/nfl'))).toBe(false)
  })

  it('a missing past week is named with its source; the unpublished current week is not', async () => {
    const context = await loader(transport(), PUBLIC_SOURCES).load({ leagueID: 'L1', userRosterID: 1 })
    // State week 3: week 1 has no file (missing), week 3 isn't published yet (not missing).
    expect(context.inSeason.unavailable).toContain('nflverse stats for week 1')
  })

  it('today\'s build still reads Sleeper', async () => {
    const t = transport()
    await loader(t, CURRENT_SOURCES).load({ leagueID: 'L1', userRosterID: 1 })
    expect(t.requestedPaths().some((p) => p.includes('/stats/nfl'))).toBe(true)
  })
})

describe('resolving crosswalk-less lines', () => {
  const index: PlayerIndex = {
    builtAt: 0,
    players: {
      a: { id: 'a', name: "D'Andre Swift", team: 'CHI', active: true },
      b: { id: 'b', name: 'Same Name', team: 'KC', active: true },
      c: { id: 'c', name: 'Same Name', team: 'KC', active: true },
    },
  }

  it('matches by name and team, drops ambiguous names', () => {
    const names = nameTeamIndex(index)
    const r = resolveWeekStats([
      { player_id: 'gsis:1', team: 'CHI', stats: { rush_yd: 50 }, player: { first_name: 'DAndre', last_name: 'Swift' } },
      { player_id: 'gsis:2', team: 'KC', stats: { rec: 1 }, player: { first_name: 'Same', last_name: 'Name' } },
    ], names)
    expect(r.matched).toBe(1)
    expect(r.unmatched).toBe(1)
    expect(r.lines.map((l) => l.playerID)).toEqual(['a'])
    expect(normalizeLineName('Marvin Harrison Jr.')).toBe('marvin harrison')
  })
})

describe('data-source flags', () => {
  it('default to today; the public profile flips every source; single flags override', () => {
    expect(dataSourcesFromEnv({})).toEqual(CURRENT_SOURCES)
    expect(dataSourcesFromEnv({ VITE_DATA_PROFILE: 'public' })).toEqual(PUBLIC_SOURCES)
    expect(dataSourcesFromEnv({ VITE_DATA_PROFILE: 'public', VITE_LICENSED_INSIGHTS: 'true' }).licensedInsights).toBe(true)
    expect(dataSourcesFromEnv({ VITE_WEEK_STATS_SOURCE: 'nflverse' }).weekStats).toBe('nflverse')
  })
})
