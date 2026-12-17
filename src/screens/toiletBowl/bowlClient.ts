/**
 * Talks to the Toilet Bowl function and keeps the two secrets this browser
 * may hold: a manager's sign-in token and the admin token.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { BOWL_ENDPOINT, CLAIM_PARAM, type AdminAction, type BowlState } from '@core/toiletBowl/api'
import type { Lineup } from '@core/toiletBowl/rules'
import type { Moment } from '@core/toiletBowl/moments'
import type { Reaction, ReactionKind } from '@core/toiletBowl/reactions'

const TEAM_KEY = 'fcc.toiletBowl.token'
const ADMIN_KEY = 'fcc.toiletBowl.admin'

const read = (key: string) => { try { return localStorage.getItem(key) ?? undefined } catch { return undefined } }
const write = (key: string, value: string | undefined) => {
  try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key) } catch { /* private mode */ }
}

/** Moves a `?claim=` token from the address bar into storage, so the link isn't left on screen. */
export function adoptClaimFromURL(): void {
  const url = new URL(window.location.href)
  const token = url.searchParams.get(CLAIM_PARAM)
  if (!token) return
  write(TEAM_KEY, token)
  url.searchParams.delete(CLAIM_PARAM)
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
}

export const teamToken = () => read(TEAM_KEY)
export const setTeamToken = (t: string | undefined) => write(TEAM_KEY, t)
export const adminToken = () => read(ADMIN_KEY)
export const setAdminToken = (t: string | undefined) => write(ADMIN_KEY, t)

/** Thrown with the server's own sentence, ready to show. */
export class BowlError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

async function call<T>(op: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' }
  if (init.body) headers['content-type'] = 'application/json'
  const team = teamToken()
  const admin = adminToken()
  if (team) headers.authorization = `Bearer ${team}`
  if (admin) headers['x-bowl-admin'] = admin
  const base = import.meta.env.BASE_URL.replace(/\/$/, '')
  let res: Response
  try {
    // Local dev only: `?now=<epoch ms>` on the page fakes the server's clock, to see kickoff locks.
    const fake = import.meta.env.DEV ? new URLSearchParams(window.location.search).get('now') : null
    res = await fetch(`${base}${BOWL_ENDPOINT}?op=${op}${fake ? `&now=${encodeURIComponent(fake)}` : ''}`, { ...init, headers })
  } catch {
    throw new BowlError('Can’t reach the Toilet Bowl server. Check your connection and try again.', 0)
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new BowlError(body.error ?? `The server answered ${res.status}.`, res.status)
  return body
}

export const bowlAPI = {
  state: () => call<BowlState>('state'),
  /** The model's pregame projection for every rostered player that week, by Sleeper id. */
  projections: (week: number) => call<{ week: number; computedAt: number; points: Record<string, number> }>(`projections&week=${week}`),
  claim: (email: string) => call<{ ok: boolean; message: string; devLink?: string }>('claim', { method: 'POST', body: JSON.stringify({ email }) }),
  /** The manager says the roster the hub copied, these ids, is their team. */
  confirm: (ids: string[]) => call<{ ok: boolean; confirmedAt: number }>('confirm', { method: 'POST', body: JSON.stringify({ ids }) }),
  saveLineup: (week: number, lineup: Lineup) => call<{ ok: boolean }>('lineup', { method: 'PUT', body: JSON.stringify({ week, lineup }) }),
  setup: (password: string) => call<{ ok: boolean }>('setup', { method: 'POST', body: JSON.stringify({ password }) }),
  admin: (action: AdminAction) => call<{ ok: boolean; link?: string }>('admin', { method: 'POST', body: JSON.stringify(action) }),
  /** New reactions for these games and the week's new moments since `since`, without rebuilding the state. */
  live: (week: number, games: string[], since: number) =>
    call<LiveUpdate>(`live&week=${week}&games=${games.map(encodeURIComponent).join(',')}&since=${since}`),
  react: (gameID: string, kind: ReactionKind, target: number) =>
    call<{ ok: boolean; reaction: Reaction }>('react', { method: 'POST', body: JSON.stringify({ gameID, kind, target }) }),
}

export interface LiveUpdate {
  now: number
  reactionsOff?: boolean
  reactions: Record<string, Reaction[]>
  moments: Moment[]
}

const projectionCache = new Map<number, Promise<Record<string, number> | undefined>>()

/**
 * The model's pregame projection for every rostered player in `week`, by
 * Sleeper id, while that week is open (not yet stamped). After the first
 * kickoff the server keeps the last pregame numbers, so players still to play
 * keep a projection. Undefined until it arrives, or if it can't be had: the
 * hub then shows dashes as before.
 */
export function useWeekProjections(week: number | undefined, open: boolean): Record<string, number> | undefined {
  const pregame = open
  const [points, setPoints] = useState<{ week: number; points: Record<string, number> }>()
  useEffect(() => {
    if (week === undefined || !pregame) return
    let live = true
    let request = projectionCache.get(week)
    if (!request) {
      request = bowlAPI.projections(week).then((r) => r.points, () => { projectionCache.delete(week); return undefined })
      projectionCache.set(week, request)
    }
    void request.then((p) => { if (live && p) setPoints({ week, points: p }) })
    return () => { live = false }
  }, [week, pregame])
  return pregame && points && points.week === week ? points.points : undefined
}

/** How often the page refreshes: every 30 seconds while a week is being played, else every minute. */
export const LIVE_REFRESH_MS = 30_000
const REFRESH_MS = 60_000

/** The bowl's state, refreshed while the page is open and visible: faster while games are on. */
export function useBowlState() {
  const [state, setState] = useState<BowlState>()
  const [error, setError] = useState<string>()
  /** A non-failure the page should mention, such as a sign-in link that stopped working. */
  const [notice, setNotice] = useState<string>()
  const [loading, setLoading] = useState(true)
  const alive = useRef(true)
  const live = useRef(false)

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      let s: BowlState
      try {
        s = await bowlAPI.state()
      } catch (e) {
        // A dead sign-in link shouldn't hide the scoreboard: drop it and read again as a visitor.
        if (!(e instanceof BowlError && e.status === 401)) throw e
        setTeamToken(undefined)
        setNotice('Your sign-in link no longer works. Ask the commissioner for a new one.')
        s = await bowlAPI.state()
      }
      if (!alive.current) return
      setState(s)
      live.current = s.weeks.some((w) => s.weekData[w]?.inProgress)
      setError(undefined)
    } catch (e) {
      if (!alive.current) return
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    alive.current = true
    adoptClaimFromURL()
    void reload()
    let last = Date.now()
    // A 5-second tick: reload once the right interval for the moment has passed.
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - last < (live.current ? LIVE_REFRESH_MS : REFRESH_MS)) return
      last = Date.now()
      void reload()
    }, 5_000)
    // Back to a hidden tab during games: catch up straight away.
    const wake = () => {
      if (document.visibilityState === 'visible' && Date.now() - last >= LIVE_REFRESH_MS) { last = Date.now(); void reload() }
    }
    document.addEventListener('visibilitychange', wake)
    return () => { alive.current = false; window.clearInterval(id); document.removeEventListener('visibilitychange', wake) }
  }, [reload])

  return { state, error, notice, loading, reload }
}
