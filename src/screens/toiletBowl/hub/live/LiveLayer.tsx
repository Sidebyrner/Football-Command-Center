/**
 * The hub's live layer: while a week is being played, every play and point
 * swing reaches the screen. One queue of events feeds every surface:
 *
 * - ESPN's real plays for the starters being watched (the game open, or your
 *   own), each sized by what it's worth under the league's scoring;
 * - Sleeper's point changes between refreshes, sized the same way, for
 *   anyone ESPN didn't cover;
 * - the server's moments: lead changes, the Toilet Bowl's escape and flush,
 *   milestones.
 *
 * Small plays glow a row; medium ones flash it and bump the score; big ones
 * get the broadcast banner and sparks. At most three loud ones per refresh,
 * biggest first, and one polite announcement for screen readers.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { BowlState } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import type { Moment } from '@core/toiletBowl/moments'
import { SIZE_RANK, sleeperBursts, type PlayHit, type PlaySize, type WatchedPlayer } from '@core/toiletBowl/live/plays'
import { useEspnLive, type EspnLive } from './useEspnLive'
import { burst, colorsFor } from './particles'
import { identity } from '../shared'
import './live.css'

/** `at`: when it fired, so a view opened later doesn't replay it. */
export interface RowPulse { key: number; at: number; size: PlaySize; delta: number; approx: boolean; line?: string }
export interface TeamPulse { key: number; at: number; kind: 'score' | 'lead'; size: PlaySize }

/** How long a pulse is news: after this a remounted row doesn't play it again. */
export const PULSE_FRESH_MS = 2500

export interface FeedItem {
  id: string
  at: number
  size: PlaySize
  title: string
  detail?: string
  /** ESPN's play-by-play, or the hub's own reading of the scores. */
  source: 'espn' | 'hub' | 'sleeper'
}

interface Banner { id: string; kicker: string; title: string; detail?: string; size: PlaySize; tone: string }

interface LiveValue {
  /** The week being played, if one is. */
  week?: number
  espn: EspnLive
  rows: Record<string, RowPulse>
  teams: Record<number, TeamPulse>
  feed: (game: BowlGame) => FeedItem[]
}

const idle: EspnLive = { status: 'idle', games: [], hits: [], fresh: [] }
const LiveContext = createContext<LiveValue>({ espn: idle, rows: {}, teams: {}, feed: () => [] })

export const useLive = () => useContext(LiveContext)
export const useRowPulse = (id: string | null | undefined) => {
  const { rows } = useLive()
  return id ? rows[id] : undefined
}
export const useTeamPulse = (rosterID: number | undefined) => {
  const { teams } = useLive()
  return rosterID === undefined ? undefined : teams[rosterID]
}

interface LiveEvent {
  id: string
  size: PlaySize
  kind: 'play' | 'burst' | Moment['kind']
  title: string
  detail?: string
  rosterID?: number
  playerID?: string
  delta?: number
  approx?: boolean
  gameID?: string
}

/** Loud events (banners, sparks) per refresh. */
const LOUD_PER_BATCH = 3
/** Row pulses per refresh. */
const ROWS_PER_BATCH = 8
const BANNER_MS = 4200

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}`

const KICKER: Record<LiveEvent['kind'], string> = {
  play: 'Big play', burst: 'Big swing', lead: 'Lead change', escape: 'Escape', closing: 'Closing in',
  flush: 'Flush incoming', milestone: 'Milestone', projection: 'Beat the projection',
}

function seenKey(season: number, week: number) { return `fcc.bowl.moments.${season}.${week}` }
function readSeen(key: string): Set<string> | undefined {
  try { const v = sessionStorage.getItem(key); return v ? new Set(JSON.parse(v) as string[]) : undefined } catch { return undefined }
}
function writeSeen(key: string, ids: Set<string>) {
  try { sessionStorage.setItem(key, JSON.stringify([...ids].slice(-200))) } catch { /* private mode */ }
}

export function LiveLayer({ state, focus, children }: {
  state: BowlState
  /** The teams whose NFL plays are read from ESPN: the game open, or your own. */
  focus: readonly number[]
  children: ReactNode
}) {
  const week = state.weeks.find((w) => state.weekData[w]?.inProgress)
  const data = week !== undefined ? state.weekData[week] : undefined

  // Every starter in the week's games; ESPN reads only the focused teams'.
  const everyone = useMemo<WatchedPlayer[]>(() => {
    if (!data) return []
    const out: WatchedPlayer[] = []
    for (const g of data.games) {
      for (const r of g.teams) {
        const byID = new Map((data.rosters[r] ?? state.rosters[r] ?? []).map((p) => [p.id, p]))
        for (const id of data.lineups[r]?.lineup ?? []) {
          if (!id || out.some((w) => w.id === id && w.rosterID === r)) continue
          const p = byID.get(id)
          out.push({ id, rosterID: r, espnID: state.espnIDs?.[id], team: p?.team, isDefense: Boolean(p?.positions.includes('DEF')), positions: p?.positions })
        }
      }
    }
    return out
  }, [data, state.rosters, state.espnIDs])
  const focusKey = [...focus].sort().join(',')
  const watched = useMemo(() => everyone.filter((w) => focus.includes(w.rosterID)), [everyone, focusKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const espn = useEspnLive({ enabled: week !== undefined, watched, scoring: state.scoring ?? {} })

  const [rows, setRows] = useState<Record<string, RowPulse>>({})
  const [teams, setTeams] = useState<Record<number, TeamPulse>>({})
  const [banners, setBanners] = useState<Banner[]>([])
  const [announce, setAnnounce] = useState('')
  const counter = useRef(0)
  const bigBursts = useRef<(FeedItem & { rosterID: number })[]>([])

  const playerName = useCallback((id: string) => {
    if (!data) return id
    for (const list of Object.values(data.rosters)) {
      const p = list.find((x) => x.id === id)
      if (p) return p.name
    }
    return id
  }, [data])
  const teamName = useCallback((r: number) => state.teams[r]?.name ?? `Team ${r}`, [state.teams])
  const toneFor = useCallback((rosterID?: number, gameID?: string) => {
    const g = data?.games.find((x) => (gameID ? x.id === gameID : rosterID !== undefined && x.teams.includes(rosterID)))
    return g ? identity(g.kind) : 'slate'
  }, [data])

  const emit = useCallback((events: LiveEvent[]) => {
    if (!events.length) return
    const sorted = [...events].sort((a, b) => SIZE_RANK[b.size] - SIZE_RANK[a.size] || Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0))
    setRows((prev) => {
      const next = { ...prev }
      for (const e of sorted.filter((x) => x.playerID).slice(0, ROWS_PER_BATCH)) {
        next[e.playerID!] = { key: ++counter.current, at: Date.now(), size: e.size, delta: e.delta ?? 0, approx: Boolean(e.approx), line: e.kind === 'play' ? e.title : undefined }
      }
      return next
    })
    setTeams((prev) => {
      const next = { ...prev }
      for (const e of sorted) {
        if (e.rosterID === undefined) continue
        if (e.kind === 'lead' || e.kind === 'escape') next[e.rosterID] = { key: ++counter.current, at: Date.now(), kind: 'lead', size: 'big' }
        else if ((e.kind === 'play' || e.kind === 'burst') && e.size !== 'small' && (e.delta ?? 0) > 0) {
          if (next[e.rosterID]?.kind !== 'lead' || next[e.rosterID]!.key < counter.current - 20) next[e.rosterID] = { key: ++counter.current, at: Date.now(), kind: 'score', size: e.size }
        }
      }
      return next
    })
    const loud = sorted.filter((e) => e.size === 'big').slice(0, LOUD_PER_BATCH)
    if (loud.length) {
      setBanners((q) => [...q, ...loud.map((e) => ({
        id: `${e.id}#${++counter.current}`, kicker: KICKER[e.kind], title: e.title, detail: e.detail, size: e.size, tone: toneFor(e.rosterID, e.gameID),
      }))].slice(-4))
      // Sparks from each loud play's row, where it's on screen.
      for (const e of loud) {
        if (!e.playerID) continue
        const el = document.querySelector(`[data-player="${CSS.escape(e.playerID)}"]`)
        const r = el?.getBoundingClientRect()
        if (r && r.bottom > 0 && r.top < window.innerHeight) burst(r.left + r.width / 2, r.top + r.height / 2, colorsFor(el!.closest('[class*="hub-gold"], [class*="hub-bronze"], [class*="hub-rubber"], [class*="hub-sewer"], [class*="hub-slate"]')), 36)
      }
    }
    const top = sorted[0]!
    setAnnounce(`${top.title}${top.detail ? `. ${top.detail}` : ''}`)
  }, [toneFor])

  // ESPN's new plays.
  const lastFresh = useRef<PlayHit[]>()
  useEffect(() => {
    if (espn.fresh === lastFresh.current || !espn.fresh.length) return
    lastFresh.current = espn.fresh
    emit(espn.fresh.map((h) => ({
      id: h.key, kind: 'play', size: h.size, rosterID: h.rosterID, playerID: h.playerID, delta: h.estimate, approx: true,
      title: `${playerName(h.playerID)}: ${h.line}`, detail: `≈ ${signed(h.estimate)} for ${teamName(h.rosterID)}`,
    })))
  }, [espn.fresh, emit, playerName, teamName])

  // Each refresh: Sleeper's point changes and the server's new moments.
  const prev = useRef<{ week: number; points: Record<string, number>; at: number }>()
  useEffect(() => {
    if (!data || week === undefined) { prev.current = undefined; return }
    const before = prev.current
    prev.current = { week, points: data.points, at: state.now }
    const events: LiveEvent[] = []

    if (before && before.week === week && before.points !== data.points) {
      // Players ESPN already showed since the last refresh are skipped here.
      const covered = new Set(espn.status === 'ok' ? espn.hits.filter((h) => (h.at ?? Date.now()) >= before.at - 60_000).map((h) => h.playerID) : [])
      for (const b of sleeperBursts(before.points, data.points, everyone)) {
        if (covered.has(b.playerID)) continue
        const e: LiveEvent = {
          id: `burst:${b.playerID}:${state.now}`, kind: 'burst', size: b.size, rosterID: b.rosterID, playerID: b.playerID, delta: b.delta,
          title: `${playerName(b.playerID)} ${signed(b.delta)}`, detail: `For ${teamName(b.rosterID)}`,
        }
        events.push(e)
        if (b.size === 'big') bigBursts.current = [{ id: e.id, at: state.now, size: b.size, title: e.title, detail: e.detail, source: 'sleeper' as const, rosterID: b.rosterID }, ...bigBursts.current].slice(0, 30)
      }
    }

    const key = seenKey(state.season, week)
    const seen = readSeen(key)
    const moments = data.moments ?? []
    if (!seen) {
      // First look at this week in this tab: what's already happened isn't news.
      writeSeen(key, new Set(moments.map((m) => m.id)))
    } else {
      const fresh = moments.filter((m) => !seen.has(m.id))
      for (const m of fresh) {
        seen.add(m.id)
        events.push({ id: m.id, kind: m.kind, size: m.size, title: m.title, detail: m.detail, rosterID: m.rosterID, playerID: m.playerID, gameID: m.gameID })
      }
      if (fresh.length) writeSeen(key, seen)
    }
    emit(events)
    // Only a new state should run this, not a new ESPN read.
  }, [data, week]) // eslint-disable-line react-hooks/exhaustive-deps

  const feed = useCallback((game: BowlGame): FeedItem[] => {
    const items: FeedItem[] = []
    for (const h of espn.hits) {
      if (!game.teams.includes(h.rosterID) || h.size === 'small') continue
      items.push({ id: h.key, at: h.at ?? 0, size: h.size, title: `${playerName(h.playerID)}: ${h.line}`, detail: `≈ ${signed(h.estimate)} for ${teamName(h.rosterID)}`, source: 'espn' })
    }
    for (const m of state.weekData[game.week]?.moments ?? []) {
      if (m.gameID === game.id) items.push({ id: m.id, at: m.at, size: m.size, title: m.title, detail: m.detail, source: 'hub' })
    }
    if (espn.status !== 'ok') for (const b of bigBursts.current) if (game.teams.includes(b.rosterID)) items.push(b)
    return items.sort((a, b) => b.at - a.at).slice(0, 30)
  }, [espn.hits, espn.status, playerName, teamName, state.weekData])

  const value = useMemo(() => ({ week, espn, rows, teams, feed }), [week, espn, rows, teams, feed])
  return (
    <LiveContext.Provider value={value}>
      {children}
      <BannerStage banners={banners} done={(id) => setBanners((q) => q.filter((b) => b.id !== id))} />
      <p className="sr-only" aria-live="polite" aria-atomic="true">{announce}</p>
    </LiveContext.Provider>
  )
}

/** The broadcast lower-third: one banner at a time, each for a few seconds. */
/** A headline split into words (kept whole when it wraps) of letters, each with its place in the reveal. */
function words(text: string): { start: number; letters: string[] }[] {
  let at = 0
  return text.split(' ').map((w, i, all) => {
    const letters = [...w, ...(i < all.length - 1 ? [' '] : [])]
    const out = { start: at, letters }
    at += letters.length
    return out
  })
}

function BannerStage({ banners, done }: { banners: Banner[]; done: (id: string) => void }) {
  const current = banners[0]
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!current) return
    const t = window.setTimeout(() => done(current.id), BANNER_MS)
    const el = ref.current
    if (el) {
      const r = el.getBoundingClientRect()
      burst(r.left + Math.min(r.width, 340) / 2, r.top, colorsFor(el), 56)
    }
    return () => window.clearTimeout(t)
  }, [current, done])
  if (!current) return null
  return (
    <div className="bowl hub-banner-stage" aria-hidden>
      <div ref={ref} key={current.id} className={`hub-banner hub-${current.tone} hub-banner-${current.size}`}>
        <span className="hub-banner-kicker">{current.kicker}</span>
        <span className="hub-banner-title">
          {words(current.title).map((w, wi) => (
            <span key={wi} className="hub-banner-word">
              {w.letters.map((ch, i) => <span key={i} style={{ ['--i' as string]: w.start + i }}>{ch}</span>)}
            </span>
          ))}
        </span>
        {current.detail && <span className="hub-banner-detail">{current.detail}</span>}
      </div>
    </div>
  )
}
