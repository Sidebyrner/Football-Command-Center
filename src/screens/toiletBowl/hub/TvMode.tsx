/**
 * TV mode, for a screen across the room: full screen, kept awake, and
 * cycling through the live bowls every 20 seconds (or pinned to one). Each
 * gets big scores, its live field, the momentum line, the latest moments and
 * the reactions people send from their phones.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Maximize, Minimize, Pin, PinOff, X } from 'lucide-react'
import type { BowlState } from '@core/toiletBowl/api'
import { useLive } from './live/LiveLayer'
import { LiveField } from './live/Field'
import { Momentum } from './live/Momentum'
import { useReactionFlights } from './live/Reactions'
import { SoundToggle } from './live/WatchTools'
import { RollingScore, ShareBar, TeamBadges } from './Scorebug'
import { formatKickoff, gameStatus, identity, pts, seedLabel, statusText, useShellTheme, type HubRoute } from './shared'
import './live/watch.css'

/** Seconds each game stays up before the next. */
export const TV_CYCLE_S = 20

const fullscreenSupported = () => typeof document !== 'undefined' && Boolean(document.documentElement.requestFullscreen)

/** Open TV mode from a tap: full screen has to be asked for in the tap itself. */
export function enterTv(go: (r: HubRoute) => void, pin?: string) {
  if (fullscreenSupported() && !document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => {})
  go({ view: 'tv', pin })
}

/** Keeps the screen on while TV mode is open, where the browser allows it. */
function useWakeLock(): boolean {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void>; addEventListener(t: 'release', f: () => void): void }> } }
    if (!nav.wakeLock) return
    let lock: Awaited<ReturnType<NonNullable<typeof nav.wakeLock>['request']>> | undefined
    let stopped = false
    const get = async () => {
      if (document.visibilityState !== 'visible' || stopped) return
      try {
        lock = await nav.wakeLock!.request('screen')
        setHeld(true)
        lock.addEventListener('release', () => setHeld(false))
      } catch { setHeld(false) }
    }
    void get()
    // The browser lets go when the tab is hidden; take it again on return.
    const onVis = () => { if (document.visibilityState === 'visible') void get() }
    document.addEventListener('visibilitychange', onVis)
    return () => { stopped = true; document.removeEventListener('visibilitychange', onVis); void lock?.release().catch(() => {}) }
  }, [])
  return held
}

function useFullscreen(): boolean {
  const [on, setOn] = useState(() => Boolean(document.fullscreenElement))
  useEffect(() => {
    const f = () => setOn(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', f)
    return () => document.removeEventListener('fullscreenchange', f)
  }, [])
  return on
}

export function TvMode({ state, week, pin, exit }: { state: BowlState; week: number; pin?: string; exit: () => void }) {
  const data = state.weekData[week]!
  const games = data.games.filter((g) => g.teams.length === 2)
  const live = games.filter((g) => gameStatus(state, data, g) === 'live')
  const cycle = live.length ? live : games
  const [index, setIndex] = useState(0)
  const [pinned, setPinned] = useState<string | undefined>(pin)
  const game = (pinned ? games.find((g) => g.id === pinned) : undefined) ?? cycle[index % Math.max(cycle.length, 1)]
  const awake = useWakeLock()
  const fullscreen = useFullscreen()
  const { feed } = useLive()
  const sides = useRef<HTMLDivElement>(null)

  const step = useCallback((by: number) => {
    if (!cycle.length) return
    setPinned(undefined)
    setIndex((i) => {
      const at = game ? Math.max(0, cycle.findIndex((g) => g.id === game.id)) : i
      return (at + by + cycle.length) % cycle.length
    })
  }, [cycle, game])
  const togglePin = useCallback(() => {
    if (!pinned) { setPinned(game?.id); return }
    // Carry on from the game that was pinned.
    const at = cycle.findIndex((g) => g.id === pinned)
    if (at >= 0) setIndex(at)
    setPinned(undefined)
  }, [pinned, game, cycle])

  // The pin lives in the address too, so a TV can be left on one game after a reload.
  useEffect(() => {
    const url = `${window.location.pathname}${window.location.search}${pinned ? `#tv=${encodeURIComponent(pinned)}` : '#tv'}`
    window.history.replaceState(window.history.state, '', url)
  }, [pinned])

  // The cycle. It waits while pinned or with one game.
  const rolling = !pinned && cycle.length > 1
  useEffect(() => {
    if (!rolling) return
    const t = window.setInterval(() => setIndex((i) => (i + 1) % cycle.length), TV_CYCLE_S * 1000)
    return () => window.clearInterval(t)
  }, [rolling, cycle.length, index])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest?.('input, textarea, select')) return
      if (e.key === 'ArrowRight') step(1)
      else if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'p' || e.key === 'P') togglePin()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, togglePin])

  // TV mode covers the app: nothing behind it scrolls or takes focus, and focus starts at the game's name.
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const app = document.getElementById('root')
    app?.setAttribute('inert', '')
    heading.current?.focus({ preventScroll: true })
    return () => { document.body.style.overflow = before; app?.removeAttribute('inert') }
  }, [])

  const leave = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    exit()
  }

  useReactionFlights(game?.id, sides)

  if (!game) {
    return (
      <Screen>
        <div className="hub-tv hub-tv-empty">
          <p className="t-body">No games are set for week {week} yet.</p>
          <button type="button" className="button" onClick={leave}>Back to the hub</button>
        </div>
      </Screen>
    )
  }

  const status = gameStatus(state, data, game)
  const started = status !== 'upcoming'
  const name = (r: number) => state.teams[r]?.name ?? `Team ${r}`
  const [a, b] = game.teams as [number, number]
  const lead = game.winner ?? game.leader
  const margin = Math.abs((game.score[a] ?? 0) - (game.score[b] ?? 0))
  const items = feed(game).slice(0, 5)

  return (
    <Screen>
    <div className={`hub-tv hub-${identity(game.kind)}`}>
      <header className="hub-tv-bar">
        <div className="hub-tv-title">
          <span className="hub-tv-kicker">{week === state.weeks[state.weeks.length - 1] ? 'Bowl Week' : `Week ${week}`}{cycle.length > 1 ? ` · Game ${Math.max(1, cycle.findIndex((g) => g.id === game.id) + 1)} of ${cycle.length}` : ''}</span>
          <h2 className="hub-tv-name" ref={heading} tabIndex={-1}>{game.name}</h2>
        </div>
        <div className="hub-tv-tools">
          {cycle.length > 1 && (
            <>
              <button type="button" className="hub-tool" onClick={() => step(-1)} aria-label="Previous game"><ChevronLeft size={18} aria-hidden /></button>
              <button type="button" className="hub-tool" onClick={togglePin} aria-pressed={Boolean(pinned)}>
                {pinned ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />}
                {pinned ? 'Unpin' : 'Stay on this game'}
              </button>
              <button type="button" className="hub-tool" onClick={() => step(1)} aria-label="Next game"><ChevronRight size={18} aria-hidden /></button>
            </>
          )}
          <SoundToggle />
          {fullscreenSupported() && (
            <button type="button" className="hub-tool" onClick={() => void (fullscreen ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}>
              {fullscreen ? <Minimize size={16} aria-hidden /> : <Maximize size={16} aria-hidden />}
              {fullscreen ? 'Leave full screen' : 'Full screen'}
            </button>
          )}
          <button type="button" className="hub-tool" onClick={leave}><X size={16} aria-hidden /> Exit TV</button>
        </div>
      </header>

      <div className="hub-tv-board" ref={sides}>
        {game.teams.map((r, i) => (
          <div key={r} data-side={r} className={`hub-tv-side hub-tv-side-${i === 0 ? 'a' : 'b'}${started && lead !== undefined && lead !== r ? ' hub-trail' : ''}`}>
            <span className="hub-tv-seed">{seedLabel(state, r)}</span>
            <span className="hub-tv-team">{name(r)}<TeamBadges state={state} rosterID={r} /></span>
            <RollingScore value={started ? game.score[r] : undefined} digits={2} from={0} className="hub-tv-score" />
          </div>
        ))}
        <div className="hub-tv-mid">
          <span className={`hub-status hub-status-${status}`}>{statusText(state, data, game)}</span>
          {started && <span className="hub-tv-margin">{lead === undefined ? 'Dead even' : `${name(lead)} by ${pts(margin)}`}</span>}
          {!started && data.firstKickoff && <span className="hub-tv-margin">{formatKickoff(data.firstKickoff)}</span>}
        </div>
        <div className="hub-tv-share"><ShareBar game={game} started={started} names={[name(a), name(b)]} /></div>
      </div>

      <div className="hub-tv-body">
        <div className="hub-tv-main">
          {status === 'live'
            ? <LiveField state={state} data={data} game={game} />
            : <p className="t-body hub-tv-wait">{status === 'final' ? `Final. ${name(game.winner ?? a)} wins.` : 'The field opens at kickoff.'}</p>}
        </div>
        <div className="hub-tv-aside">
          {started && <Momentum state={state} data={data} game={game} />}
          <section className="card hub-panel hub-tv-moments" aria-labelledby="hub-tv-moments-title">
            <h3 id="hub-tv-moments-title" className="hub-h2">Latest</h3>
            {items.length === 0
              ? <p className="t-meta muted">Big plays and swings show up here.</p>
              : (
                <ol>
                  {items.map((m) => (
                    <li key={m.id} className={`hub-tv-moment hub-tv-moment-${m.size}`}>
                      <span className="hub-tv-moment-title">{m.title}</span>
                      {m.detail && <span className="t-meta muted">{m.detail}</span>}
                    </li>
                  ))}
                </ol>
              )}
          </section>
        </div>
      </div>

      <footer className="hub-tv-foot">
        {rolling && <span key={`${game.id}:${index}`} className="hub-tv-progress" style={{ '--tv-cycle': `${TV_CYCLE_S}s` } as CSSProperties} aria-hidden />}
        <span className="t-meta">
          {pinned ? 'Staying on this game.' : rolling ? `Next game in ${TV_CYCLE_S} seconds. Arrow keys switch, P stays.` : ''}
          {awake ? ' Screen stays on.' : ''}
        </span>
      </footer>
      <p className="sr-only" aria-live="polite">{`Showing ${game.name}`}</p>
    </div>
    </Screen>
  )
}

/** The full-screen layer, outside the app (which is made inert behind it), in the app's theme. */
function Screen({ children }: { children: ReactNode }) {
  const theme = useShellTheme()
  return createPortal(
    <div className="fcc hub-tv-theme" data-theme={theme}>
      <div className="bowl hub-tv-root" role="dialog" aria-modal="true" aria-label="TV mode">{children}</div>
    </div>,
    document.body,
  )
}
