import { beforeEach, describe, expect, it } from 'vitest'
import { clearBowlCache, handleBowl, type BowlStore } from '../toiletBowl'
import type { BowlState } from '../../../src/core/toiletBowl/api'

// Moments end to end against a fake Sleeper: Bowl Week (17) being played, with
// two refreshes in between which the final's lead changes hands.

function memoryStore(): BowlStore & { data: Record<string, unknown>; writes: string[] } {
  const data: Record<string, unknown> = {}
  const writes: string[] = []
  return {
    data,
    writes,
    async get<T>(key: string) { return (data[key] ?? null) as T | null },
    async set(key: string, value: unknown) { writes.push(key); data[key] = value === null ? null : structuredClone(value) },
  }
}

const LEAGUE = 'live-test'
const teams = [1, 2, 3, 4, 5, 6, 7, 8]
const wins: Record<number, number> = { 8: 11, 3: 10, 1: 9, 5: 8, 6: 7, 2: 5, 4: 4, 7: 3 }
const qb = (r: number) => `qb${r}`
const bracket = [
  { m: 1, r: 1, t1: 5, t2: 6, w: 6, l: 5 },
  { m: 2, r: 1, t1: 2, t2: 1, w: 1, l: 2 },
  { m: 3, r: 2, t1: 8, t2: 6, t2_from: { w: 1 }, w: 8, l: 6 },
  { m: 4, r: 2, t1: 3, t2: 1, t2_from: { w: 2 }, w: 3, l: 1 },
  { p: 5, m: 5, r: 2, t1: 5, t2: 2, t1_from: { l: 1 }, t2_from: { l: 2 }, w: 5, l: 2 },
  { p: 1, m: 6, r: 3, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { p: 3, m: 7, r: 3, t1_from: { l: 3 }, t2_from: { l: 4 } },
]

/** Week 17 passing yards, changed between refreshes; 0.1 a yard. */
let week17: Record<string, number> = {}

function sleeper() {
  const players = Object.fromEntries(teams.map((r) => [qb(r), { full_name: `QB ${r}`, position: 'QB', team: 'AAA', espn_id: 9000 + r }]))
  const routes: Record<string, unknown> = {
    [`/league/${LEAGUE}`]: { name: 'Cup', season: '2026', roster_positions: ['QB', 'BN'], scoring_settings: { pass_yd: 0.1 }, settings: { playoff_week_start: 15 } },
    [`/league/${LEAGUE}/rosters`]: teams.map((r) => ({ roster_id: r, owner_id: `u${r}`, players: [qb(r)], settings: { wins: wins[r], losses: 14 - wins[r]!, ties: 0, fpts: 2000 + r } })),
    [`/league/${LEAGUE}/users`]: teams.map((r) => ({ user_id: `u${r}`, display_name: `owner${r}`, metadata: { team_name: `Team ${r}` } })),
    [`/league/${LEAGUE}/losers_bracket`]: [{ r: 1, m: 1, t1: 7, t2: 4 }],
    [`/league/${LEAGUE}/winners_bracket`]: bracket,
    ['/state/nfl']: { week: 17 },
    ['/players/nfl']: players,
  }
  const yards: Record<number, Record<string, number>> = {
    15: Object.fromEntries(teams.map((r) => [qb(r), 100 + r])),
    16: Object.fromEntries(teams.map((r) => [qb(r), 200 + r])),
    17: week17,
  }
  for (const w of [15, 16, 17]) {
    routes[`/league/${LEAGUE}/matchups/${w}`] = teams.map((r) => ({ roster_id: r, starters: [qb(r)], players: [qb(r)], players_points: {} }))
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

// Week 17 kicks off at 1pm ET on Dec 31 (18:00Z).
const LIVE = Date.parse('2026-12-31T19:00:00Z')
const env = { siteURL: 'https://example.test', leagueID: LEAGUE, secret: 's', adminToken: 'admin' }
const state = async (store: BowlStore, now: number) =>
  (await handleBowl(new Request('https://example.test/.netlify/functions/toilet-bowl?op=state'), { store, fetch: sleeper(), now: () => now, env })).json() as Promise<BowlState>

describe('live moments', () => {
  beforeEach(() => { clearBowlCache(); week17 = {} })

  it('records a lead change between two refreshes, once, and keeps it after', async () => {
    const store = memoryStore()
    // The final is 8 v 3: 8 leads 80 to 30.
    week17 = { [qb(8)]: 800, [qb(3)]: 300 }
    const first = await state(store, LIVE)
    expect(first.weekData[17]!.inProgress).toBe(true)
    expect(first.weekData[17]!.moments).toBeUndefined()
    expect(store.data['live-17']).toBeTruthy()

    // 3 goes ahead, 95 to 80, and passes 20 points... and 30... and 40... at QB.
    clearBowlCache()
    week17 = { [qb(8)]: 800, [qb(3)]: 950 }
    const second = await state(store, LIVE + 60_000)
    const moments = second.weekData[17]!.moments!
    expect(moments.find((m) => m.kind === 'lead')).toMatchObject({ gameID: '17-championship-6', rosterID: 3, title: 'Team 3 take the lead', detail: '95.0 – 80.0 over Team 8' })
    expect(moments.find((m) => m.kind === 'milestone' && m.playerID === qb(3))).toMatchObject({ title: 'QB 3 reaches 40' })
    // The momentum line gains a point for the new score, in the game's team order.
    const game = second.weekData[17]!.games.find((g) => g.id === '17-championship-6')!
    const line = second.weekData[17]!.momentum!['17-championship-6']!
    expect(line.at(-1)).toEqual([LIVE + 60_000, ...game.teams.map((r) => game.score[r])])

    // Nothing changed: no new moments, and nothing written.
    clearBowlCache()
    store.writes.length = 0
    const third = await state(store, LIVE + 120_000)
    expect(third.weekData[17]!.moments).toEqual(moments)
    expect(store.writes).not.toContain('live-17')

    // After the week's games: the moments stay, nothing more is looked for.
    clearBowlCache()
    const later = await state(store, Date.parse('2027-01-02T12:00:00Z'))
    expect(later.weekData[17]!.inProgress).toBeUndefined()
    expect(later.weekData[17]!.moments).toEqual(moments)
    expect(later.weekData[17]!.momentum!['17-championship-6']).toEqual(line)
  })

  it('sends the league’s scoring and each player’s ESPN id', async () => {
    const s = await state(memoryStore(), LIVE)
    expect(s.scoring).toEqual({ pass_yd: 0.1 })
    expect(s.espnIDs[qb(3)]).toBe('9003')
  })
})

describe('reactions', () => {
  beforeEach(() => { clearBowlCache(); week17 = {} })

  const call = (store: BowlStore, now: number, op: string, init: RequestInit = {}) =>
    handleBowl(new Request(`https://example.test/.netlify/functions/toilet-bowl?op=${op}`, init), { store, fetch: sleeper(), now: () => now, env })
  const admin = (store: BowlStore, now: number, action: unknown) =>
    call(store, now, 'admin', { method: 'POST', headers: { 'x-bowl-admin': 'admin' }, body: JSON.stringify(action) })
  const tokenFor = async (store: BowlStore, rosterID: number) => {
    const { link } = await (await admin(store, LIVE, { action: 'link', rosterID })).json() as { link: string }
    return new URL(link).searchParams.get('claim')!
  }
  const react = (store: BowlStore, now: number, token: string | undefined, body: unknown) =>
    call(store, now, 'react', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) })

  it('saves a preset reaction from a signed-in team and hands it out through the light live read', async () => {
    const store = memoryStore()
    const token = await tokenFor(store, 3)
    expect((await react(store, LIVE, undefined, { gameID: '17-championship-6', kind: 'plunger', target: 8 })).status).toBe(401)
    expect((await react(store, LIVE, token, { gameID: '17-championship-6', kind: 'free text', target: 8 })).status).toBe(400)
    expect((await react(store, LIVE, token, { gameID: '99-nope', kind: 'fire', target: 8 })).status).toBe(400)

    const ok = await react(store, LIVE, token, { gameID: '17-championship-6', kind: 'plunger', target: 8 })
    expect(ok.status).toBe(200)
    // Too soon after the last.
    const again = await react(store, LIVE + 1000, token, { gameID: '17-championship-6', kind: 'fire', target: 8 })
    expect(again.status).toBe(429)

    const live = await (await call(store, LIVE + 2000, `live&week=17&games=17-championship-6,17-toilet&since=${LIVE - 1}`)).json() as { reactions: Record<string, { rosterID: number; kind: string; target: number }[]> }
    expect(live.reactions['17-championship-6']).toEqual([expect.objectContaining({ rosterID: 3, kind: 'plunger', target: 8 })])
    expect(live.reactions['17-toilet']).toBeUndefined()
    // Only what's newer than `since`.
    const later = await (await call(store, LIVE + 2000, `live&week=17&games=17-championship-6&since=${LIVE}`)).json() as { reactions: Record<string, unknown[]> }
    expect(later.reactions).toEqual({})
  })

  it('stops when the commissioner turns reactions off', async () => {
    const store = memoryStore()
    const token = await tokenFor(store, 3)
    await admin(store, LIVE, { action: 'setReactions', on: false })
    expect((await react(store, LIVE, token, { gameID: '17-championship-6', kind: 'fire', target: 8 })).status).toBe(403)
    const live = await (await call(store, LIVE, 'live&week=17&games=17-championship-6&since=0')).json() as { reactionsOff?: boolean }
    expect(live.reactionsOff).toBe(true)
    await admin(store, LIVE, { action: 'setReactions', on: true })
    expect((await react(store, LIVE, token, { gameID: '17-championship-6', kind: 'fire', target: 8 })).status).toBe(200)
  })
})
