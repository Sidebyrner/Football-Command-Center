import { beforeEach, describe, expect, it } from 'vitest'
import { clearBowlCache, handleBowl, type BowlStore } from '../toiletBowl'
import type { BowlState } from '../../../src/core/toiletBowl/api'

// The hub's copy of each team: it follows Sleeper until the team's roster
// locks, stands in when Sleeper sends nothing, and a manager confirms it on
// first sign-in. A failed Sleeper read never gets locked in.

function memoryStore(): BowlStore & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {}
  return {
    data,
    async get<T>(key: string) { return (data[key] ?? null) as T | null },
    async set(key: string, value: unknown) { data[key] = value === null ? null : structuredClone(value) },
  }
}

const LEAGUE = 'copy-test'
const players = Object.fromEntries(['qb7', 'qb4', 'pickup', 'late'].map((id) => [id, { full_name: id.toUpperCase(), position: 'QB', team: 'AAA' }]))

/** A fake Sleeper whose answers the test can change between calls. */
function sleeper() {
  const live: Record<number, string[]> = { 7: ['qb7'], 4: ['qb4'] }
  const week15: Record<number, string[]> = { 7: ['qb7'], 4: ['qb4'] }
  const failing = new Set<string>()
  const routes = (): Record<string, unknown> => ({
    [`/league/${LEAGUE}`]: { name: 'Copy', season: '2026', roster_positions: ['QB', 'BN'], scoring_settings: { pass_yd: 0.1 }, settings: { playoff_week_start: 15 } },
    [`/league/${LEAGUE}/rosters`]: [7, 4].map((r) => ({ roster_id: r, owner_id: `u${r}`, players: live[r] })),
    [`/league/${LEAGUE}/users`]: [7, 4].map((r) => ({ user_id: `u${r}`, display_name: `owner${r}` })),
    [`/league/${LEAGUE}/losers_bracket`]: [{ r: 1, m: 1, t1: 7, t2: 4 }],
    [`/league/${LEAGUE}/winners_bracket`]: [],
    ['/state/nfl']: { week: 15 },
    ['/players/nfl']: players,
    [`/league/${LEAGUE}/matchups/15`]: [7, 4].filter((r) => week15[r]).map((r) => ({ roster_id: r, starters: [week15[r]![0]], players: week15[r] })),
    [`/league/${LEAGUE}/matchups/16`]: [],
    [`/league/${LEAGUE}/matchups/17`]: [],
  })
  const games = (date: string) => [{ home: 'AAA', away: 'BBB', kickoff: date, time: '13:00' }]
  const schedule = { byWeek: { 15: games('2026-12-17'), 16: games('2026-12-24'), 17: games('2026-12-31') } }
  const fetch = (async (input: string | URL) => {
    const url = new URL(String(input))
    if (url.hostname === 'raw.githubusercontent.com') return Response.json(schedule)
    const path = url.pathname.replace(/^\/v1/, '')
    if (failing.has(path) || failing.has('*')) return new Response('down', { status: 500 })
    const r = routes()
    return path in r ? Response.json(r[path]) : new Response('nope', { status: 404 })
  }) as typeof globalThis.fetch
  return { live, week15, failing, fetch }
}

const BEFORE_KICKOFF = Date.parse('2026-12-17T12:00:00Z')
const AFTER_KICKOFF = Date.parse('2026-12-18T12:00:00Z')
const env = { siteURL: 'https://example.test', leagueID: LEAGUE, secret: 's', adminToken: 'admin' }

function api(store: BowlStore, s: ReturnType<typeof sleeper>) {
  const call = (now: number, op: string, init: RequestInit = {}) =>
    handleBowl(new Request(`https://example.test/.netlify/functions/toilet-bowl?op=${op}`, init), { store, fetch: s.fetch, now: () => now, env })
  const token = async (now: number, rosterID: number) => {
    const res = await call(now, 'admin', { method: 'POST', headers: { 'x-bowl-admin': 'admin' }, body: JSON.stringify({ action: 'link', rosterID }) })
    return new URL(((await res.json()) as { link: string }).link).searchParams.get('claim')!
  }
  return {
    call,
    state: async (now: number, auth?: string) => {
      const res = await call(now, 'state', auth ? { headers: { authorization: `Bearer ${auth}` } } : {})
      expect(res.status).toBe(200)
      return res.json() as Promise<BowlState>
    },
    confirm: (now: number, auth: string | undefined, ids: string[]) =>
      call(now, 'confirm', { method: 'POST', headers: auth ? { authorization: `Bearer ${auth}` } : {}, body: JSON.stringify({ ids }) }),
    token,
  }
}

const ids = (xs: { id: string }[] | undefined) => (xs ?? []).map((p) => p.id)

describe('the hub’s copy of each team', () => {
  beforeEach(clearBowlCache)

  it('needs a sign-in to confirm', async () => {
    const res = await api(memoryStore(), sleeper()).confirm(BEFORE_KICKOFF, undefined, ['qb7'])
    expect(res.status).toBe(401)
  })

  it('follows Sleeper before the lock, and confirms only what the manager saw', async () => {
    const store = memoryStore()
    const s = sleeper()
    const a = api(store, s)
    const t7 = await a.token(BEFORE_KICKOFF, 7)
    let st = await a.state(BEFORE_KICKOFF, t7)
    expect(ids(st.yourCopy?.players)).toEqual(['qb7'])
    expect(st.yourCopy).toMatchObject({ hubRun: true, locksAt: Date.parse('2026-12-17T18:00:00Z') })
    expect(st.yourCopy?.confirmedAt).toBeUndefined()

    // A pickup in Sleeper before kickoff flows into the copy.
    s.live[7] = ['qb7', 'pickup']
    clearBowlCache()
    st = await a.state(BEFORE_KICKOFF + 1000, t7)
    expect(ids(st.yourCopy?.players)).toEqual(['qb7', 'pickup'])

    // Confirming what's no longer the roster is refused, with the new one to look at.
    const stale = await a.confirm(BEFORE_KICKOFF + 2000, t7, ['qb7'])
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: 'changed' })

    const ok = await a.confirm(BEFORE_KICKOFF + 3000, t7, ['pickup', 'qb7'])
    expect(ok.status).toBe(200)
    st = await a.state(BEFORE_KICKOFF + 4000, t7)
    expect(st.yourCopy?.confirmedAt).toBe(BEFORE_KICKOFF + 3000)

    // The commissioner sees who has confirmed.
    const admin = await (await a.call(BEFORE_KICKOFF + 5000, 'state', { headers: { 'x-bowl-admin': 'admin' } })).json() as BowlState
    expect(admin.admin?.copies?.[7]).toMatchObject({ confirmedAt: BEFORE_KICKOFF + 3000, count: 2 })
    expect(admin.admin?.copies?.[4]?.confirmedAt).toBeUndefined()
  })

  it('locks the copy at the freeze, as Sleeper recorded the week, and then ignores Sleeper', async () => {
    const store = memoryStore()
    const s = sleeper()
    const a = api(store, s)
    const t7 = await a.token(BEFORE_KICKOFF, 7)
    s.live[7] = ['qb7', 'pickup']
    await a.state(BEFORE_KICKOFF, t7)
    // The pickup came after kickoff: Sleeper's week-15 record doesn't have him.
    clearBowlCache()
    let st = await a.state(AFTER_KICKOFF, t7)
    expect(ids(st.rosters[7])).toEqual(['qb7'])
    expect(ids(st.yourCopy?.players)).toEqual(['qb7'])
    expect(st.yourCopy?.lockedAt).toBe(AFTER_KICKOFF)

    // Later Sleeper changes, even an empty roster, don't move the locked team.
    s.live[7] = []
    clearBowlCache()
    st = await a.state(AFTER_KICKOFF + 1000, t7)
    expect(ids(st.yourCopy?.players)).toEqual(['qb7'])
    expect(ids(st.rosters[7])).toEqual(['qb7'])
  })

  it('stands in when Sleeper sends an empty roster at the freeze', async () => {
    const store = memoryStore()
    const s = sleeper()
    const a = api(store, s)
    await a.state(BEFORE_KICKOFF)
    s.live[7] = []
    delete s.week15[7]
    clearBowlCache()
    const st = await a.state(AFTER_KICKOFF)
    expect(ids(st.rosters[7])).toEqual(['qb7'])
    expect(ids((store.data.rosters as { rosters: Record<number, { id: string }[]> }).rosters[7])).toEqual(['qb7'])
  })

  it('freezes nothing when Sleeper’s week record doesn’t come', async () => {
    const store = memoryStore()
    const s = sleeper()
    const a = api(store, s)
    s.failing.add(`/league/${LEAGUE}/matchups/15`)
    let st = await a.state(AFTER_KICKOFF)
    expect(st.frozenAt).toBeUndefined()
    expect(store.data.rosters).toBeUndefined()

    s.failing.clear()
    clearBowlCache()
    st = await a.state(AFTER_KICKOFF + 1000)
    expect(st.frozenAt).toBe(AFTER_KICKOFF + 1000)
  })

  it('keeps serving the hub from the last league Sleeper sent when Sleeper is down', async () => {
    const store = memoryStore()
    const s = sleeper()
    const a = api(store, s)
    const t7 = await a.token(BEFORE_KICKOFF, 7)
    await a.state(BEFORE_KICKOFF, t7)

    s.failing.add('*')
    clearBowlCache()
    const st = await a.state(BEFORE_KICKOFF + 60_000, t7)
    expect(st.sleeperDown?.since).toBe(BEFORE_KICKOFF)
    expect(st.teams[7]?.name).toBe('owner7')
    expect(ids(st.rosters[7])).toEqual(['qb7'])
    expect(ids(st.yourCopy?.players)).toEqual(['qb7'])
    // And nothing is frozen from a league Sleeper didn't send.
    const after = await a.state(AFTER_KICKOFF, t7)
    expect(after.frozenAt).toBeUndefined()
  })

  it('still fails plainly when Sleeper is down and nothing was ever saved', async () => {
    const s = sleeper()
    s.failing.add('*')
    const res = await api(memoryStore(), s).call(BEFORE_KICKOFF, 'state')
    expect(res.status).toBe(502)
  })
})
