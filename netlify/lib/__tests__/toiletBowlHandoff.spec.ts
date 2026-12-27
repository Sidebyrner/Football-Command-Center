import { beforeEach, describe, expect, it } from 'vitest'
import { clearBowlCache, handleBowl, type BowlStore } from '../toiletBowl'
import type { BowlState } from '../../../src/core/toiletBowl/api'

// The hand-off from Sleeper: after week 15 the hub scores lineups itself from
// live stat lines under the league's settings, and week 15 keeps the
// roster Sleeper recorded for it while later weeks take in pickups.

function memoryStore(): BowlStore & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {}
  return {
    data,
    async get<T>(key: string) { return (data[key] ?? null) as T | null },
    async set(key: string, value: unknown) { data[key] = structuredClone(value) },
  }
}

const LEAGUE = 'handoff-test-league'
// One-slot league so the arithmetic is obvious: a point per 10 passing yards.
const scoring = { pass_yd: 0.1 }
const players = {
  qb7: { full_name: 'Seven QB', position: 'QB', team: 'AAA' },
  qb4: { full_name: 'Four QB', position: 'QB', team: 'BBB' },
  pickup: { full_name: 'Late Pickup', position: 'QB', team: 'AAA' },
}
const games = (date: string) => [{ home: 'AAA', away: 'BBB', kickoff: date, time: '13:00' }]

function sleeper(opts: { week16Matchups: unknown[]; week16Stats: Record<string, Record<string, number>> }) {
  const routes: Record<string, unknown> = {
    [`/league/${LEAGUE}`]: { name: 'Test', season: '2026', roster_positions: ['QB', 'BN'], scoring_settings: scoring, settings: { playoff_week_start: 15 } },
    // Live roster 7 now holds a pickup made after week 15 kicked off.
    [`/league/${LEAGUE}/rosters`]: [{ roster_id: 7, owner_id: 'u7', players: ['qb7', 'pickup'] }, { roster_id: 4, owner_id: 'u4', players: ['qb4'] }],
    [`/league/${LEAGUE}/users`]: [{ user_id: 'u7', display_name: 'seven' }, { user_id: 'u4', display_name: 'four' }],
    [`/league/${LEAGUE}/losers_bracket`]: [{ r: 1, m: 1, t1: 7, t2: 4 }],
    [`/league/${LEAGUE}/winners_bracket`]: [],
    ['/state/nfl']: { week: 16 },
    ['/players/nfl']: players,
    [`/league/${LEAGUE}/matchups/15`]: [
      { roster_id: 7, starters: ['qb7'], players: ['qb7'], players_points: { qb7: 20 } },
      { roster_id: 4, starters: ['qb4'], players: ['qb4'], players_points: { qb4: 10 } },
    ],
    [`/league/${LEAGUE}/matchups/16`]: opts.week16Matchups,
    [`/league/${LEAGUE}/matchups/17`]: [],
    ['/stats/nfl/regular/2026/15']: { qb7: { pass_yd: 999 }, qb4: { pass_yd: 999 } },
    ['/stats/nfl/regular/2026/16']: opts.week16Stats,
  }
  const schedule = { byWeek: { 15: games('2026-12-17'), 16: games('2026-12-24'), 17: games('2026-12-31') } }
  return (async (input: string | URL) => {
    const url = new URL(String(input))
    if (url.hostname === 'raw.githubusercontent.com') return Response.json(schedule)
    const path = url.pathname.replace(/^\/v1/, '')
    return path in routes ? Response.json(routes[path]) : new Response('not found', { status: 404 })
  }) as typeof fetch
}

const AFTER_WEEK16_KICKOFF = Date.parse('2026-12-24T20:00:00Z')

async function state(store: BowlStore, fetcher: typeof fetch): Promise<BowlState> {
  const res = await handleBowl(new Request('https://example.test/.netlify/functions/toilet-bowl?op=state'), {
    store, fetch: fetcher, now: () => AFTER_WEEK16_KICKOFF,
    env: { siteURL: 'https://example.test', leagueID: LEAGUE, secret: 's', adminToken: 'a' },
  })
  expect(res.status).toBe(200)
  return res.json() as Promise<BowlState>
}

describe('Toilet Bowl hand-off from Sleeper', () => {
  beforeEach(clearBowlCache)

  it('scores hub weeks from stat lines even when Sleeper has dropped the matchup', async () => {
    const s = await state(memoryStore(), sleeper({ week16Matchups: [], week16Stats: { qb7: { pass_yd: 250 }, qb4: { pass_yd: 180 } } }))
    const w16 = s.weekData[16]!
    expect(w16.live[7]).toBeCloseTo(25)
    expect(w16.live[4]).toBeCloseTo(18)
  })

  it('prefers its own scoring over a stale Sleeper number in hub weeks, but keeps Sleeper’s for week 15', async () => {
    const s = await state(memoryStore(), sleeper({
      week16Matchups: [{ roster_id: 7, starters: ['qb7'], players_points: { qb7: 0 } }, { roster_id: 4, starters: ['qb4'], players_points: { qb4: 0 } }],
      week16Stats: { qb7: { pass_yd: 250 }, qb4: { pass_yd: 180 } },
    }))
    expect(s.weekData[16]!.live[7]).toBeCloseTo(25)
    expect(s.weekData[15]!.live[7]).toBe(20)
  })

  it('falls back to Sleeper’s number when a player has no stat line', async () => {
    const s = await state(memoryStore(), sleeper({
      week16Matchups: [{ roster_id: 7, starters: ['qb7'], players_points: { qb7: 7.5 } }],
      week16Stats: {},
    }))
    expect(s.weekData[16]!.live[7]).toBe(7.5)
  })

  it('shows week 15 with the roster Sleeper recorded for it, and later weeks with the pickup', async () => {
    const store = memoryStore()
    const s = await state(store, sleeper({ week16Matchups: [], week16Stats: {} }))
    expect(s.weekData[15]!.rosters[7]!.map((p) => p.id)).toEqual(['qb7'])
    expect(s.weekData[16]!.rosters[7]!.map((p) => p.id)).toEqual(['qb7', 'pickup'])
    expect(s.rosters[7]!.map((p) => p.id)).toEqual(['qb7', 'pickup'])
  })
})
