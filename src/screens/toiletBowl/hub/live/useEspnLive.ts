/**
 * ESPN's live plays for the players being watched, read straight from the
 * browser while their NFL games are on. The scoreboard is read every 15
 * seconds; a game's plays only when its last play changed. Any failure or a
 * payload that isn't shaped right marks ESPN unavailable, and the hub falls
 * back to Sleeper's points until a later read works.
 *
 * Local dev only: `?espn=off` turns it off; `?espn=fixture` replays recorded
 * plays (from real games) onto the watched players, one every few seconds, to
 * see the animations. Never in a build.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ESPN_SCOREBOARD, espnPlaysURL, parsePlays, parseScoreboard, type EspnPlay, type NflGame } from '@core/toiletBowl/live/espn'
import { classifyPlay, type PlayHit, type WatchedPlayer } from '@core/toiletBowl/live/plays'

export type EspnStatus = 'idle' | 'ok' | 'unavailable'

export interface EspnLive {
  status: EspnStatus
  /** Every NFL game on the scoreboard. */
  games: NflGame[]
  /** Every hit on a watched player this session, oldest first. */
  hits: PlayHit[]
  /** The hits from the latest read only: these are the ones to animate. */
  fresh: PlayHit[]
}

const POLL_MS = 15_000
/** Incremental reads: a page of this many plays around the last one known. */
const PAGE = 25

interface EventTrack { count: number; lastPlayID?: string; history: boolean }

async function getJSON(url: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal, headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`ESPN answered ${res.status}`)
  return res.json()
}

/** Plays from `known` on (and the whole game the first time), oldest first. */
async function readPlays(game: NflGame, track: EventTrack, signal: AbortSignal): Promise<EspnPlay[] | undefined> {
  if (!track.history) {
    const page = parsePlays(await getJSON(espnPlaysURL(game.eventID, 1, 400), signal), game)
    if (!page) return undefined
    track.count = page.count
    track.history = true
    return page.plays
  }
  const out: EspnPlay[] = []
  let p = Math.floor(track.count / PAGE) + 1
  for (;;) {
    const page = parsePlays(await getJSON(espnPlaysURL(game.eventID, p, PAGE), signal), game)
    if (!page) return undefined
    out.push(...page.plays)
    track.count = Math.max(track.count, page.count)
    if (p >= page.pageCount || p >= Math.floor(track.count / PAGE) + 2) break
    p++
  }
  return out
}

const devMode = (): string | null => (import.meta.env.DEV ? new URLSearchParams(window.location.search).get('espn') : null)

export function useEspnLive({ enabled, watched, scoring }: {
  /** A week is being played. */
  enabled: boolean
  /** The starters whose plays matter. */
  watched: WatchedPlayer[]
  scoring: Record<string, number>
}): EspnLive {
  const [live, setLive] = useState<EspnLive>({ status: 'idle', games: [], hits: [], fresh: [] })
  const watchedRef = useRef(watched)
  watchedRef.current = watched
  const scoringRef = useRef(scoring)
  scoringRef.current = scoring
  // The NFL teams being watched, as a stable key, so the loop restarts only when they change.
  const teamsKey = useMemo(() => [...new Set(watched.map((w) => w.team).filter(Boolean))].sort().join(','), [watched])

  useEffect(() => {
    const mode = devMode()
    if (!enabled || !teamsKey || mode === 'off') {
      setLive((l) => (l.status === 'idle' && !l.hits.length ? l : { status: mode === 'off' && enabled ? 'unavailable' : 'idle', games: [], hits: [], fresh: [] }))
      return
    }
    if (mode === 'fixture') return replayFixtures(watchedRef, scoringRef, setLive)

    const teams = new Set(teamsKey.split(','))
    const tracks = new Map<string, EventTrack>()
    const seen = new Set<string>()
    let hits: PlayHit[] = []
    const ctrl = new AbortController()
    let timer: number | undefined
    let stopped = false

    const tick = async () => {
      if (stopped) return
      if (document.visibilityState !== 'visible') { timer = window.setTimeout(tick, POLL_MS); return }
      try {
        const games = parseScoreboard(await getJSON(ESPN_SCOREBOARD, ctrl.signal))
        if (!games) throw new Error('The scoreboard changed shape')
        const fresh: PlayHit[] = []
        const ours = games.filter((g) => g.state !== 'pre' && (teams.has(g.home) || teams.has(g.away)))
        for (const g of ours) {
          let track = tracks.get(g.eventID)
          const first = !track
          if (!track) { track = { count: 0, history: false }; tracks.set(g.eventID, track) }
          // A finished game is read once, for its history; a live one when its last play changed.
          if (!first && (g.state === 'post' || (g.situation?.lastPlayID && g.situation.lastPlayID === track.lastPlayID))) continue
          const plays = await readPlays(g, track, ctrl.signal)
          if (!plays) throw new Error('The plays feed changed shape')
          track.lastPlayID = g.situation?.lastPlayID
          for (const play of plays) {
            for (const h of classifyPlay(play, watchedRef.current, scoringRef.current)) {
              if (seen.has(h.key)) continue
              seen.add(h.key)
              hits.push(h)
              if (!first) fresh.push(h)
            }
          }
        }
        hits = hits.sort((x, y) => (x.at ?? 0) - (y.at ?? 0) || x.sequence - y.sequence)
        if (!stopped) setLive({ status: 'ok', games, hits: [...hits], fresh })
      } catch (e) {
        if (stopped || (e instanceof DOMException && e.name === 'AbortError')) return
        setLive((l) => ({ ...l, status: 'unavailable', fresh: [] }))
      }
      if (!stopped) timer = window.setTimeout(tick, POLL_MS)
    }
    void tick()
    const wake = () => { if (document.visibilityState === 'visible') { window.clearTimeout(timer); void tick() } }
    document.addEventListener('visibilitychange', wake)
    return () => {
      stopped = true
      ctrl.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [enabled, teamsKey])

  return live
}

/**
 * Dev only: recorded plays from real games, dealt onto the watched players by
 * role (passes to QBs, catches to receivers...), one every few seconds.
 */
function replayFixtures(
  watchedRef: { current: WatchedPlayer[] },
  scoringRef: { current: Record<string, number> },
  setLive: (l: EspnLive) => void,
): () => void {
  let stopped = false
  let timer: number | undefined
  void (async () => {
    const [sb, ...raw] = await Promise.all([
      import('@core/toiletBowl/live/__fixtures__/scoreboard-final.json'),
      import('@core/toiletBowl/live/__fixtures__/plays-401873115.json'),
      import('@core/toiletBowl/live/__fixtures__/plays-401873113.json'),
      import('@core/toiletBowl/live/__fixtures__/plays-401873109.json'),
    ])
    const games = parseScoreboard(sb.default)!.map((g) => ({ ...g, state: 'in' as const }))
    const plays = raw.flatMap((r, i) => parsePlays(r.default, games.find((g) => g.eventID === ['401873115', '401873113', '401873109'][i])!)!.plays)
    // Give each watched player the ESPN id of someone who did his job in these plays.
    const watched = watchedRef.current
    const byRole = (roles: string[]) => [...new Set(plays.flatMap((p) => p.participants.filter((x) => roles.includes(x.role)).map((x) => x.espnID)))]
    const pools: Record<string, string[]> = {
      QB: byRole(['passer']), RB: byRole(['rusher']), WR: byRole(['receiver']), TE: byRole(['receiver']),
      K: byRole(['kicker', 'patScorer']), DL: byRole(['sackedBy', 'tackler']), LB: byRole(['tackler', 'recoverer']), DB: byRole(['returner', 'tackler']),
    }
    const teams = [...new Set(plays.flatMap((p) => [p.offense, p.defense]).filter((t): t is string => Boolean(t)))]
    const used: Record<string, number> = {}
    const mapped = watched.map((w, i) => {
      if (w.isDefense) return { ...w, team: teams[i % teams.length] }
      const pos = w.positions?.[0] ?? 'WR'
      const pool = pools[pos] ?? pools.WR!
      const n = used[pos] = (used[pos] ?? -1) + 1
      return { ...w, espnID: pool[n % pool.length] }
    })
    const hits: PlayHit[] = []
    let i = 0
    const step = () => {
      if (stopped) return
      const fresh: PlayHit[] = []
      // Skip plays that touch no one, so every step shows something.
      while (i < plays.length * 4 && !fresh.length) {
        const play = plays[i % plays.length]!
        const lap = Math.floor(i / plays.length)
        fresh.push(...classifyPlay({ ...play, id: `${play.id}-${lap}`, at: Date.now() }, mapped, scoringRef.current))
        i++
      }
      hits.push(...fresh)
      setLive({ status: 'ok', games, hits: [...hits], fresh })
      timer = window.setTimeout(step, 6000)
    }
    timer = window.setTimeout(step, 2500)
  })()
  return () => { stopped = true; window.clearTimeout(timer) }
}
