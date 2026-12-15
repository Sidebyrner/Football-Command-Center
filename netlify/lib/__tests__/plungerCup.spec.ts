import { beforeEach, describe, expect, it } from 'vitest'
import { clearBowlCache, handleBowl, type BowlStore } from '../toiletBowl'
import type { BowlState } from '../../../src/core/toiletBowl/api'

// The Plunger Cup end to end against a fake Sleeper: a one-slot (QB) league
// with Whack-A-Mole's bracket. Week 15: 6 beats 5, 1 beats 2. Week 16: 8
// beats 6, 3 beats 1. So 5 and 2 play Sleeper's 5th-place game in week 16
// and nothing in week 17; 6 and 1 play the 3rd-place game in week 17.

function memoryStore(): BowlStore & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {}
  return {
    data,
    async get<T>(key: string) { return (data[key] ?? null) as T | null },
    async set(key: string, value: unknown) { data[key] = value === null ? null : structuredClone(value) },
  }
}

const LEAGUE = 'cup-test'
const teams = [1, 2, 3, 4, 5, 6, 7, 8]
const qb = (r: number, n = 1) => `qb${r}${n > 1 ? `_${n}` : ''}`
const bracket = [
  { m: 1, r: 1, t1: 5, t2: 6, w: 6, l: 5 },
  { m: 2, r: 1, t1: 2, t2: 1, w: 1, l: 2 },
  { m: 3, r: 2, t1: 8, t2: 6, w: 8, l: 6 },
  { m: 4, r: 2, t1: 3, t2: 1, w: 3, l: 1 },
  { p: 5, m: 5, r: 2, t1: 5, t2: 2 },
  { p: 1, m: 6, r: 3, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { p: 3, m: 7, r: 3, t1_from: { l: 3 }, t2_from: { l: 4 } },
]

function sleeper() {
  // Team 5 picks up a second QB during week 16, before the hub takes over in week 17.
  const roster = (r: number, week: number) => (r === 5 && week >= 16 ? [qb(5), qb(5, 2)] : [qb(r)])
  const players = Object.fromEntries(teams.flatMap((r) => [qb(r), qb(r, 2)]).map((id) => [id, { full_name: id.toUpperCase(), position: 'QB', team: 'AAA' }]))
  const matchups = (week: number) => teams.map((r) => ({ roster_id: r, starters: [r === 5 && week >= 16 ? qb(5, 2) : qb(r)], players: roster(r, week), players_points: {} }))
  // Passing yards per player per week; 0.1 a yard.
  const yards: Record<number, Record<string, number>> = {
    15: Object.fromEntries(teams.map((r) => [qb(r), 100 + r])),
    16: { ...Object.fromEntries(teams.map((r) => [qb(r), 200 + r])), [qb(5, 2)]: 300 },
    17: { ...Object.fromEntries(teams.map((r) => [qb(r), 100 * r])), [qb(5, 2)]: 50 },
  }
  const routes: Record<string, unknown> = {
    [`/league/${LEAGUE}`]: { name: 'Cup', season: '2026', roster_positions: ['QB', 'BN'], scoring_settings: { pass_yd: 0.1 }, settings: { playoff_week_start: 15 } },
    [`/league/${LEAGUE}/rosters`]: teams.map((r) => ({ roster_id: r, owner_id: `u${r}`, players: roster(r, 17) })),
    [`/league/${LEAGUE}/users`]: teams.map((r) => ({ user_id: `u${r}`, display_name: `owner${r}`, metadata: { team_name: `Team ${r}` } })),
    [`/league/${LEAGUE}/losers_bracket`]: [{ r: 1, m: 1, t1: 7, t2: 4 }],
    [`/league/${LEAGUE}/winners_bracket`]: bracket,
    ['/state/nfl']: { week: 17 },
    ['/players/nfl']: players,
  }
  for (const w of [15, 16, 17]) {
    routes[`/league/${LEAGUE}/matchups/${w}`] = matchups(w)
    routes[`/stats/nfl/regular/2026/${w}`] = Object.fromEntries(Object.entries(yards[w]!).map(([id, y]) => [id, { pass_yd: y }]))
  }
  const games = (date: string) => [{ home: 'AAA', away: 'BBB', kickoff: date, time: '13:00' }]
  const schedule = { byWeek: { 15: games('2026-12-17'), 16: games('2026-12-24'), 17: games('2026-12-31') } }
  return (async (input: string | URL) => {
    const url = new URL(String(input))
    if (url.hostname === 'raw.githubusercontent.com') return Response.json(schedule)
    const path = url.pathname.replace(/^\/v1/, '')
    return path in routes ? Response.json(routes[path]) : new Response('nope', { status: 404 })
  }) as typeof fetch
}

const AFTER_WEEK17 = Date.parse('2027-01-02T12:00:00Z')
const BEFORE_WEEK17 = Date.parse('2026-12-28T12:00:00Z')
const env = { siteURL: 'https://example.test', leagueID: LEAGUE, secret: 's', adminToken: 'admin' }

function call(store: BowlStore, now: number, op: string, init: RequestInit = {}) {
  return handleBowl(new Request(`https://example.test/.netlify/functions/toilet-bowl?op=${op}`, init), { store, fetch: sleeper(), now: () => now, env })
}
const state = async (store: BowlStore, now: number) => (await call(store, now, 'state')).json() as Promise<BowlState>
const admin = (store: BowlStore, now: number, body: unknown) =>
  call(store, now, 'admin', { method: 'POST', headers: { 'x-bowl-admin': 'admin' }, body: JSON.stringify(body) })
async function linkFor(store: BowlStore, now: number, rosterID: number) {
  const { link } = await (await admin(store, now, { action: 'link', rosterID })).json() as { link: string }
  return new URL(link).searchParams.get('claim')!
}

describe('Plunger Cup', () => {
  beforeEach(clearBowlCache)

  it('mirrors Sleeper for placement games and opens the hub when Sleeper gives a team nothing', async () => {
    const s = await state(memoryStore(), AFTER_WEEK17)
    const w16 = s.weekData[16]!
    expect(w16.sewer).toEqual([2, 5])
    expect(w16.lineups[5]).toMatchObject({ source: 'sleeperGame', editable: false, sleeperGame: 'the 5th-place game' })
    expect(w16.live[5]).toBeCloseTo(30) // Sleeper's starter, the pickup: 300 yards
    const w17 = s.weekData[17]!
    expect(w17.sewer).toEqual([1, 2, 5, 6])
    expect(w17.lineups[5]!.editable).toBe(true)
    expect(w17.lineups[6]).toMatchObject({ editable: false, sleeperGame: 'the 3rd-place game' })
    // The hub's week-17 roster for team 5 is Sleeper's week-17 record, pickup included.
    expect(w17.rosters[5]!.map((p) => p.id)).toEqual([qb(5), qb(5, 2)])
  })

  it('refuses a hub lineup for a team playing in Sleeper that week', async () => {
    const store = memoryStore()
    const token = await linkFor(store, BEFORE_WEEK17, 5)
    const put = (week: number, lineup: string[]) => call(store, BEFORE_WEEK17, 'lineup', { method: 'PUT', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ week, lineup }) })
    const r16 = await put(16, [qb(5)])
    expect(r16.status).toBe(409)
    expect((await r16.json()).error).toContain('5th-place game')
    expect((await put(17, [qb(5)])).status).toBe(200)
  })

  it('crowns the cup, gives the badge and writes the Hall of Flush once stamped', async () => {
    const store = memoryStore()
    // Week 17 yards are 100 × roster ID, so team 6 wins (60). Team 5 follows its
    // Sleeper starter, the 50-yard pickup (5 points), under team 1's 10: Sewer Rat.
    let s = await state(store, AFTER_WEEK17)
    expect(s.cup.winner).toBe(6)
    expect(s.cup.sewerRat).toBe(5)
    expect(s.cup.decided).toBe(false)
    expect(s.cupHolder).toBeUndefined()

    for (const week of [15, 16, 17]) expect((await admin(store, AFTER_WEEK17, { action: 'finalize', week })).status).toBe(200)
    s = await state(store, AFTER_WEEK17)
    expect(s.cup.decided).toBe(true)
    expect(s.cupHolder).toEqual({ name: 'Team 6', owner: 'owner6' })
    expect(s.hall).toEqual([{ season: 2026, bowlLoser: { name: 'Team 4', owner: 'owner4' }, cupWinner: { name: 'Team 6', owner: 'owner6' }, sewerRat: { name: 'Team 5', owner: 'owner5' } }])

    await admin(store, AFTER_WEEK17, { action: 'unfinalize', week: 17 })
    s = await state(store, AFTER_WEEK17)
    expect(s.cupHolder).toBeUndefined()
    expect(s.hall).toEqual([])
  })

  it('hands out weekly awards', async () => {
    const s = await state(memoryStore(), AFTER_WEEK17)
    const a = s.weekData[17]!.awards!
    expect(a.top?.rosterID).toBe(7) // 70 points
    // Team 5 started the 5-point pickup with a 50-point QB on the bench.
    expect(a.dud?.playerID).toBe(qb(5, 2))
    expect(a.benchBlunder).toMatchObject({ rosterID: 5, left: 45 })
  })
})
