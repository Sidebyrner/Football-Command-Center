/**
 * The playoff hub's shared pieces: where you are (a hash route, so the page
 * keeps its sign-in query and works without the app router), how games read,
 * and the motion helpers every view uses.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { BowlState, BowlWeek } from '@core/toiletBowl/api'
import type { BowlGame, GameKind } from '@core/toiletBowl/games'

// MARK: - Route

export type HubRoute = { view: 'games' } | { view: 'standings' } | { view: 'team' } | { view: 'game'; id: string }
  /** TV mode: the live games one after another, or `pin`ned to one. */
  | { view: 'tv'; pin?: string }

function parseHash(hash: string): HubRoute {
  const h = hash.replace(/^#/, '')
  if (h === 'standings') return { view: 'standings' }
  if (h === 'team') return { view: 'team' }
  if (h === 'tv') return { view: 'tv' }
  const tv = /^tv=(.+)$/.exec(h)
  if (tv) return { view: 'tv', pin: decodeURIComponent(tv[1]!) }
  const m = /^game=(.+)$/.exec(h)
  return m ? { view: 'game', id: decodeURIComponent(m[1]!) } : { view: 'games' }
}

const hashFor = (r: HubRoute) => (r.view === 'game' ? `#game=${encodeURIComponent(r.id)}`
  : r.view === 'tv' ? (r.pin ? `#tv=${encodeURIComponent(r.pin)}` : '#tv')
  : r.view === 'standings' ? '#standings' : r.view === 'team' ? '#team' : '')

/** The hub's view, kept in the URL hash so Back and shared links work. */
export function useHubRoute(): [HubRoute, (next: HubRoute) => void] {
  const [route, setRoute] = useState(() => parseHash(window.location.hash))
  useEffect(() => {
    const onPop = () => withViewTransition(() => setRoute(parseHash(window.location.hash)))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const go = useCallback((next: HubRoute) => {
    const url = window.location.pathname + window.location.search + hashFor(next)
    withViewTransition(() => {
      window.history.pushState(window.history.state, '', url)
      setRoute(next)
    })
    if (next.view !== 'games') window.scrollTo({ top: 0 })
  }, [])
  return [route, go]
}

/**
 * The app's light or dark theme, which lives on its shell (`.fcc[data-theme]`).
 * For layers drawn outside the shell: TV mode and the pop-out window.
 */
export function useShellTheme(): string | undefined {
  const [theme, setTheme] = useState(() => document.querySelector('.fcc')?.getAttribute('data-theme') ?? undefined)
  useEffect(() => {
    const shell = document.querySelector('.fcc')
    if (!shell) return
    const mo = new MutationObserver(() => setTheme(shell.getAttribute('data-theme') ?? undefined))
    mo.observe(shell, { attributes: true, attributeFilter: ['data-theme'] })
    return () => mo.disconnect()
  }, [])
  return theme
}

/** Href for a route, so links still open in a new tab. */
export const hrefFor = (r: HubRoute) => window.location.pathname + window.location.search + hashFor(r)

/**
 * Morph between views where the browser can (the scorebug grows into the
 * game page). Reduced motion and older browsers just swap.
 */
export function withViewTransition(update: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
  if (!doc.startViewTransition || prefersReducedMotion()) return update()
  doc.startViewTransition(() => flushSync(update))
}

/** A valid CSS ident for a game's shared element. */
export const transitionName = (gameID: string) => `bowl-game-${gameID.replace(/[^a-zA-Z0-9-]/g, '-')}`

// MARK: - The league clock

/**
 * The server's clock, kept running: `state.now` plus the time since that state
 * arrived, re-read every `everyMs`. Locks follow this, never the device's own
 * clock (which can be wrong, or faked in dev with `?now=`).
 */
export function useHubNow(serverNow: number, everyMs = 15_000): number {
  const arrived = useRef({ server: serverNow, at: performance.now() })
  if (arrived.current.server !== serverNow) arrived.current = { server: serverNow, at: performance.now() }
  const [, tick] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => tick((t) => t + 1), everyMs)
    return () => window.clearInterval(id)
  }, [everyMs])
  return arrived.current.server + (performance.now() - arrived.current.at)
}

// MARK: - Motion

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion)
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!mq) return
    const on = () => setReduced(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return reduced
}

/**
 * A score that rolls to its new value instead of jumping. The value is a
 * pure function of time since the change (no per-frame accumulation), so a
 * dropped frame never leaves it off. `from` sets where the first roll starts.
 */
export function useRollingNumber(value: number, { from, duration = 700 }: { from?: number; duration?: number } = {}): number {
  const reduced = useReducedMotion()
  const [shown, setShown] = useState(from ?? value)
  const start = useRef(from ?? value)
  const shownRef = useRef(shown)
  shownRef.current = shown
  useEffect(() => {
    if (reduced || shownRef.current === value) {
      setShown(value)
      return
    }
    start.current = shownRef.current
    const t0 = performance.now()
    let raf = 0
    const ease = (x: number) => 1 - Math.pow(1 - x, 3)
    const frame = (now: number) => {
      const p = Math.min(1, (now - t0) / duration)
      setShown(start.current + (value - start.current) * ease(p))
      if (p < 1) raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [value, reduced, duration])
  return shown
}

/** True for a moment after `value` goes up, to flash the number that changed. */
export function useBump(value: number | undefined): boolean {
  const [bump, setBump] = useState(false)
  const last = useRef(value)
  useEffect(() => {
    const prev = last.current
    last.current = value
    if (prev === undefined || value === undefined || value <= prev) return
    setBump(true)
    const t = setTimeout(() => setBump(false), 1400)
    return () => clearTimeout(t)
  }, [value])
  return bump
}

/** Once per browser session per key: final-whistle moments play the first time you see them. */
export function useOnce(key: string, when: boolean): boolean {
  const [play] = useState(() => {
    if (!when) return false
    try {
      const k = `bowl-once:${key}`
      if (sessionStorage.getItem(k)) return false
      sessionStorage.setItem(k, '1')
      return true
    } catch {
      return true
    }
  })
  return play
}

/** The display faces load only when the hub opens. */
export function useHubFonts() {
  useEffect(() => {
    const id = 'bowl-hub-fonts'
    if (document.getElementById(id)) return
    const link = document.createElement('link')
    link.id = id
    link.rel = 'stylesheet'
    link.href = 'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@125,900&family=Saira+Extra+Condensed:wght@600;800&display=swap'
    document.head.appendChild(link)
  }, [])
}

// MARK: - How games read

export type GameStatus = 'upcoming' | 'live' | 'final'

export const weekStarted = (state: BowlState, d: BowlWeek) =>
  Boolean(d.stampedAt) || (d.firstKickoff !== undefined && state.now >= d.firstKickoff)

export function gameStatus(state: BowlState, d: BowlWeek, g: BowlGame): GameStatus {
  if (g.decided) return 'final'
  return weekStarted(state, d) ? 'live' : 'upcoming'
}

/** Each bowl's material: prestige at the top, plumbing at the bottom. */
export function identity(kind: GameKind): 'gold' | 'bronze' | 'rubber' | 'sewer' | 'slate' {
  switch (kind) {
    case 'championship': return 'gold'
    case 'bronze': return 'bronze'
    case 'plunger': return 'rubber'
    case 'toilet': return 'sewer'
    default: return 'slate'
  }
}

/** What a bowl is played for, in a line. */
export function playedFor(g: BowlGame): string | undefined {
  switch (g.kind) {
    case 'championship': return 'For the title and the 🏆'
    case 'bronze': return 'For third place and the 🥉'
    case 'plunger': return 'For the 🪠 Plunger Cup, held until next season’s Plunger Bowl'
    case 'toilet': return 'Three weeks added up. Lowest total gets flushed.'
    case 'semifinal': return 'Winner goes to the final'
    case 'wildcard': return 'Winner goes to the semifinals'
    case 'fifth': return 'For fifth place'
    default: return undefined
  }
}

export function formatKickoff(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/**
 * Each side's projected score before kickoff: what it has banked (the Toilet
 * Bowl's earlier legs) plus the model's projection for the starters in its
 * lineup now. Undefined when there's nothing to project from, or when an
 * earlier Toilet Bowl leg is still to be played: one week isn't the series.
 */
export function projectedScores(game: BowlGame, data: BowlWeek, points: Record<string, number> | undefined): Record<number, number> | undefined {
  if (!points || game.teams.length !== 2) return undefined
  if (game.leg && (game.legs ?? []).filter((l) => l.week < game.week && l.final).length < game.leg.index - 1) return undefined
  const out: Record<number, number> = {}
  for (const r of game.teams) {
    const lineup = data.lineups[r]?.lineup
    if (!lineup?.some(Boolean)) return undefined
    const week = lineup.reduce((n, id) => n + (id ? points[id] ?? 0 : 0), 0)
    out[r] = Math.round(((game.score[r] ?? 0) - (game.totals[r] ?? 0) + week) * 10) / 10
  }
  return out
}

/** A kickoff inside a week the reader is already looking at: "Sun 8:20 PM". */
export function formatKickoffTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

export function statusText(state: BowlState, d: BowlWeek, g: BowlGame): string {
  const s = gameStatus(state, d, g)
  if (s === 'final') return 'Final'
  if (s === 'upcoming') return d.firstKickoff ? `Kicks off ${formatKickoff(d.firstKickoff)}` : `Week ${d.week}`
  if (g.leg) return `Live, leg ${g.leg.index} of ${g.leg.of}`
  return 'Live'
}

export const pts = (v: number | undefined, digits = 2) => (v === undefined ? '–' : v.toFixed(digits))

/** Seed for display, e.g. "No. 3". */
export const seedLabel = (state: BowlState, r: number) => (state.seeds[r] ? `No. ${state.seeds[r]}` : '')
