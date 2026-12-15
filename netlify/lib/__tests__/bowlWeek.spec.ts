import { beforeEach, describe, expect, it } from 'vitest'
import { clearBowlCache, handleBowl, type BowlStore } from '../toiletBowl'
import type { BowlState } from '../../../src/core/toiletBowl/api'
import { layout } from '../../../src/screens/toiletBowl/hub/bracket'

// Bowl Week end to end against a fake Sleeper: a one-slot (QB) league with
// Whack-A-Mole's bracket and seeds (8, 3, 1, 5, 6, 2, 4, 7). Week 15: 6 beats
// 5, 1 beats 2, byes for 8 and 3. Week 16: 8 beats 6, 3 beats 1; 5 and 2 play
// Sleeper's 5th-place game. Week 17, Bowl Week: the final (8 v 3), the Bronze
// Bowl (6 v 1), the Plunger Bowl (5 v 2, in the hub) and the Toilet Bowl.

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
// Regular-season wins giving the real seeds: 8, 3, 1, 5, 6, 2, 4, 7.
const wins: Record<number, number> = { 8: 11, 3: 10, 1: 9, 5: 8, 6: 7, 2: 5, 4: 4, 7: 3 }
const qb = (r: number, n = 1) => `qb${r}${n > 1 ? `_${n}` : ''}`
const bracket = [
  { m: 1, r: 1, t1: 5, t2: 6, w: 6, l: 5 },
  { m: 2, r: 1, t1: 2, t2: 1, w: 1, l: 2 },
  { m: 3, r: 2, t1: 8, t2: 6, t2_from: { w: 1 }, w: 8, l: 6 },
  { m: 4, r: 2, t1: 3, t2: 1, t2_from: { w: 2 }, w: 3, l: 1 },
  { p: 5, m: 5, r: 2, t1: 5, t2: 2, t1_from: { l: 1 }, t2_from: { l: 2 } },
  { p: 1, m: 6, r: 3, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { p: 3, m: 7, r: 3, t1_from: { l: 3 }, t2_from: { l: 4 } },
]

function sleeper() {
  // Team 5 picks up a second QB during week 16, before the hub takes over in week 17.
  const roster = (r: number, week: number) => (r === 5 && week >= 16 ? [qb(5), qb(5, 2)] : [qb(r)])
  const players = Object.fromEntries(teams.flatMap((r) => [qb(r), qb(r, 2)]).map((id) => [id, { full_name: id.toUpperCase(), position: 'QB', team: 'AAA', injury_status: id === qb(7) ? 'Out' : id === qb(4) ? 'Questionable' : null }]))
  const matchups = (week: number) => teams.map((r) => ({ roster_id: r, starters: [r === 5 && week >= 16 ? qb(5, 2) : qb(r)], players: roster(r, week), players_points: {} }))
  // Passing yards per player per week; 0.1 a yard.
  const yards: Record<number, Record<string, number>> = {
    15: Object.fromEntries(teams.map((r) => [qb(r), 100 + r])),
    16: { ...Object.fromEntries(teams.map((r) => [qb(r), 200 + r])), [qb(5, 2)]: 300 },
    17: { ...Object.fromEntries(teams.map((r) => [qb(r), 100 * r])), [qb(5, 2)]: 50 },
  }
  const routes: Record<string, unknown> = {
    [`/league/${LEAGUE}`]: { name: 'Cup', season: '2026', roster_positions: ['QB', 'BN'], scoring_settings: { pass_yd: 0.1 }, settings: { playoff_week_start: 15 } },
    [`/league/${LEAGUE}/rosters`]: teams.map((r) => ({ roster_id: r, owner_id: `u${r}`, players: roster(r, 17), settings: { wins: wins[r], losses: 14 - wins[r]!, ties: 0, fpts: 2000 + r } })),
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

describe('Bowl Week', () => {
  beforeEach(clearBowlCache)

  it('lists every game each week, with byes and placeholders', async () => {
    const s = await state(memoryStore(), BEFORE_WEEK17)
    const kinds = (w: number) => s.weekData[w]!.games.map((g) => `${g.kind}:${g.teams.join('v')}`)
    expect(kinds(15)).toEqual(['wildcard:5v6', 'wildcard:2v1', 'toilet:7v4'])
    expect(s.weekData[15]!.byes).toEqual([3, 8])
    expect(kinds(16)).toEqual(['semifinal:8v6', 'semifinal:3v1', 'fifth:5v2', 'toilet:7v4'])
    expect(kinds(17)).toEqual(['championship:8v3', 'bronze:6v1', 'plunger:5v2', 'toilet:7v4'])
    expect(s.weekData[17]!.byes).toEqual([])
    const final = s.weekData[17]!.games[0]!
    expect(final.name).toBe('The Cup Bowl')
    expect(final.where).toBe('sleeper')
    expect(s.weekData[17]!.games[2]!.where).toBe('hub')
    const feeds = (w: number, i: number) => s.weekData[w]!.games[i]!.feeds
    expect(feeds(17, 0)).toEqual([{ gameID: '16-semifinal-3', result: 'winner' }, { gameID: '16-semifinal-4', result: 'winner' }])
    expect(feeds(17, 1)).toEqual([{ gameID: '16-semifinal-3', result: 'loser' }, { gameID: '16-semifinal-4', result: 'loser' }])
    expect(feeds(17, 2)).toEqual([{ gameID: '16-fifth-5', result: 'both' }])
    expect(s.seeds).toMatchObject({ 8: 1, 3: 2, 1: 3, 5: 4, 6: 5, 2: 6 })
  })

  it('lays out the cup standings map with each feeder beside what it feeds', async () => {
    const s = await state(memoryStore(), BEFORE_WEEK17)
    const { columns, links } = layout(s)
    expect(columns.map((c) => c.map((n) => n.key))).toEqual([
      ['15-wildcard-1', 'bye-15-8', '15-wildcard-2', 'bye-15-3'],
      ['16-semifinal-3', '16-semifinal-4', '16-fifth-5'],
      ['17-championship-6', '17-bronze-7', '17-plunger'],
    ])
    // The Toilet Bowl runs on its own track, not in the bracket's columns.
    expect(columns.flat().some((n) => n.game?.kind === 'toilet')).toBe(false)
    expect(links).toEqual(expect.arrayContaining([
      { from: '15-wildcard-1', to: '16-semifinal-3', kind: 'winner' },
      { from: '15-wildcard-1', to: '16-fifth-5', kind: 'loser' },
      { from: 'bye-15-8', to: '16-semifinal-3', kind: 'winner' },
      { from: 'bye-15-3', to: '16-semifinal-4', kind: 'winner' },
      { from: '16-semifinal-3', to: '17-championship-6', kind: 'winner' },
      { from: '16-semifinal-4', to: '17-bronze-7', kind: 'loser' },
      { from: '16-fifth-5', to: '17-plunger', kind: 'both' },
    ]))
  })

  it('mirrors Sleeper for every bracket game and opens the hub only for the Plunger Bowl and the Toilet Bowl', async () => {
    const s = await state(memoryStore(), AFTER_WEEK17)
    const w16 = s.weekData[16]!
    expect(w16.lineups[5]).toMatchObject({ source: 'sleeperGame', editable: false, sleeperGame: 'the 5th-place game' })
    expect(w16.lineups[8]).toMatchObject({ source: 'sleeperGame', editable: false, sleeperGame: 'a semifinal' })
    expect(w16.live[5]).toBeCloseTo(30) // the pickup, 300 yards
    const w17 = s.weekData[17]!
    expect(w17.lineups[5]!.editable).toBe(true)
    expect(w17.lineups[6]).toMatchObject({ editable: false, sleeperGame: 'the 3rd-place game' })
    expect(w17.lineups[8]).toMatchObject({ editable: false, sleeperGame: 'the final' })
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

  it('shows the Plunger Bowl as a rematch and the Toilet Bowl’s escape line', async () => {
    const s = await state(memoryStore(), BEFORE_WEEK17)
    const games = s.weekData[17]!.games
    const plunger = games.find((g) => g.kind === 'plunger')!
    expect(plunger.previous).toEqual({ week: 16, totals: { 5: 30, 2: 20.2 }, winner: 5 })
    const toilet = games.find((g) => g.kind === 'toilet')!
    expect(toilet.leg).toEqual({ of: 3, index: 3 })
    expect(toilet.escape).toEqual({ rosterID: 4, behindBy: 0.6, legsLeft: 1 })
    // Each leg on its own: live leaders until a week is stamped; week 17 hasn't kicked off.
    expect(toilet.legs).toEqual([
      { week: 15, totals: { 7: 10.7, 4: 10.4 }, margin: 0.3, final: false, leader: 7 },
      { week: 16, totals: { 7: 20.7, 4: 20.4 }, margin: 0.3, final: false, leader: 7 },
    ])
  })

  it('earns achievements live and locks them in when stamped', async () => {
    const store = memoryStore()
    let s = await state(store, AFTER_WEEK17)
    // Week 17 yards are 100 × roster ID. Bronze: No. 5 seed 6 (60) over No. 3 seed 1 (10).
    const bronze = () => s.weekData[17]!.games.find((g) => g.kind === 'bronze')!
    expect(bronze().achievements.map((a) => [a.id, a.provisional])).toEqual([['upset', true], ['blowout', true]])
    for (const week of [15, 16, 17]) await admin(store, AFTER_WEEK17, { action: 'finalize', week })
    s = await state(store, AFTER_WEEK17)
    expect(bronze().achievements.every((a) => !a.provisional)).toBe(true)
    expect(bronze().winner).toBe(6)
  })

  it('crowns every title, hands out badges and writes the Hall of Flush', async () => {
    const store = memoryStore()
    let s = await state(store, AFTER_WEEK17)
    expect(s.hall).toEqual([])
    expect(s.badges).toEqual({})

    for (const week of [15, 16, 17]) expect((await admin(store, AFTER_WEEK17, { action: 'finalize', week })).status).toBe(200)
    s = await state(store, AFTER_WEEK17)
    const t = (r: number) => ({ name: `Team ${r}`, owner: `owner${r}` })
    // Final 8 (80) v 3 (30); Bronze 6 v 1; Plunger 2 (20) v 5's 5-point pickup; Toilet 7 escapes, 4 flushed.
    // Sewer Rat: the lowest score in the league in Bowl Week, team 5's 5.
    expect(s.hall).toEqual([{ season: 2026, champion: t(8), bronze: t(6), plungerCup: t(2), flushed: t(4), sewerRat: t(5) }])
    expect(s.badges).toEqual({ champion: t(8), bronze: t(6), plungerCup: t(2) })
    const legs = s.weekData[17]!.games.find((g) => g.kind === 'toilet')!.legs!
    expect(legs.map((l) => [l.week, l.final, l.winner])).toEqual([[15, true, 7], [16, true, 7], [17, true, 7]])
    expect(s.weekData[17]!.awards).toMatchObject({ mvp: { rosterID: 8, playerID: qb(8), points: 80 }, sewerRat: { rosterID: 5, total: 5 } })

    await admin(store, AFTER_WEEK17, { action: 'unfinalize', week: 17 })
    s = await state(store, AFTER_WEEK17)
    expect(s.hall).toEqual([])
    expect(s.badges).toEqual({})
  })

  it('shows the commissioner’s stakes on each game', async () => {
    const store = memoryStore()
    await admin(store, AFTER_WEEK17, { action: 'setStakes', kind: 'plunger', text: 'Loser buys the first round' })
    await admin(store, AFTER_WEEK17, { action: 'setPunishment', punishment: 'Wears the jersey to the draft' })
    const s = await state(store, AFTER_WEEK17)
    const g = (k: string) => s.weekData[17]!.games.find((x) => x.kind === k)!
    expect(g('plunger').stakes).toBe('Loser buys the first round')
    expect(g('toilet').stakes).toBe('Wears the jersey to the draft')
    expect(g('bronze').stakes).toBeUndefined()
  })

  it('sends each team’s opponent, and injuries for hub-run players while the week can change', async () => {
    const before = await state(memoryStore(), BEFORE_WEEK17)
    expect(before.weekData[17]!.opponents).toEqual({ AAA: 'BBB', BBB: 'AAA' })
    // Week 17's hub teams: the Toilet Bowl (7 v 4) and the Plunger Bowl (5 v 2).
    expect(before.weekData[17]!.injuries).toEqual({ [qb(7)]: { badge: 'Out', out: true }, [qb(4)]: { badge: 'Q', out: false } })
    // Week 15 is Sleeper's, and long over.
    expect(before.weekData[15]!.injuries).toBeUndefined()
    clearBowlCache()
    const after = await state(memoryStore(), AFTER_WEEK17)
    expect(after.weekData[17]!.injuries).toBeUndefined()
  })
})
