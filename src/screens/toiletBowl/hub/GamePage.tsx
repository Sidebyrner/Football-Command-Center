/**
 * One game, face to face: the bowl's header with both scores, each side's
 * share of the points, the moments that decide it, and every starter with
 * his points and lock state. When it's final, the result gets its moment:
 * the title for the winner, or the flush for the Toilet Bowl.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { BowlState, BowlWeek } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import { FaceoffBoard } from './FaceoffBoard'
import { useLive, type FeedItem } from './live/LiveLayer'
import { TeamPulseFx } from './live/Pulse'
import { LiveField } from './live/Field'
import { Momentum } from './live/Momentum'
import { Walkout } from './live/Walkout'
import { ReactionTray, useReactionFlights } from './live/Reactions'
import { WatchTools } from './live/WatchTools'
import { cue } from './live/sound'
import { RollingScore, ShareBar, TeamBadges } from './Scorebug'
import {
  formatKickoff, gameStatus, projectedScores, hrefFor, identity, playedFor, pts, seedLabel, statusText, transitionName, useOnce, useReducedMotion,
  type HubRoute,
} from './shared'

export function GamePage({ state, data, game, go, projected, children }: {
  state: BowlState
  data: BowlWeek
  game: BowlGame
  go: (r: HubRoute) => void
  /** The model's pregame projection by player, before kickoff. */
  projected?: Record<string, number>
  /** The signed-in manager's lineup editor, when this is their game. */
  children?: ReactNode
}) {
  const status = gameStatus(state, data, game)
  const started = status !== 'upcoming'
  const name = (r: number | undefined) => (r === undefined ? '' : state.teams[r]?.name ?? `Team ${r}`)
  const proj = started ? undefined : projectedScores(game, data, projected)
  const [a, b] = game.teams
  const lead = game.winner ?? game.leader
  const margin = a !== undefined && b !== undefined ? Math.abs((game.score[a] ?? 0) - (game.score[b] ?? 0)) : 0
  const back = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    go({ view: 'games' })
  }
  // A new page for screen readers and keyboards: start at its title.
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { title.current?.focus({ preventScroll: true }) }, [game.id])
  const verdict = !started ? projectedVerdict(game, proj, name)
    : lead === undefined ? 'Dead even'
    : game.kind === 'toilet'
      ? status === 'final' ? `${name(game.loser)} is flushed by ${pts(margin)}` : `${name(lead)} leads the series by ${pts(margin)}`
      : status === 'final' ? `${name(lead)} wins by ${pts(margin)}` : `${name(lead)} leads by ${pts(margin)}`
  const swirl = useSwirl(game, status === 'live')
  const header = useRef<HTMLElement>(null)
  useReactionFlights(game.id, header)

  return (
    <article className={`hub-game hub-${identity(game.kind)}`} aria-labelledby="hub-game-title">
      <a className="hub-back" href={hrefFor({ view: 'games' })} onClick={back}>
        <ArrowLeft size={16} aria-hidden /> All games
      </a>
      <WatchTools state={state} data={data} game={game} go={go} />

      <header className="hub-faceoff" ref={header} data-swirl={swirl} style={{ viewTransitionName: transitionName(game.id) } as CSSProperties}>
        <h2 id="hub-game-title" className="hub-faceoff-name" ref={title} tabIndex={-1}>{game.name}</h2>
        {playedFor(game) && <p className="hub-faceoff-for">{playedFor(game)}</p>}
        {game.stakes && <p className="hub-faceoff-stakes">{game.stakes}</p>}
        <div className="hub-sides">
          {game.teams.map((r, i) => (
            <div key={r} data-side={r} className={`hub-side hub-side-${i === 0 ? 'a' : 'b'}${started && lead !== undefined && lead !== r ? ' hub-trail' : ''}`}>
              <TeamPulseFx rosterID={r} />
              <span className="hub-side-seed">{seedLabel(state, r)}</span>
              <span className="hub-side-name">{name(r)}<TeamBadges state={state} rosterID={r} /></span>
              <RollingScore value={started ? game.score[r] : proj?.[r]} digits={started ? 2 : 1} from={0} className={`hub-side-score${proj ? ' hub-proj' : ''}`} />
              <span className="sr-only">{started ? `${pts(game.score[r])} points` : proj ? `Projected ${proj[r]!.toFixed(1)} points` : 'Not started'}</span>
              {game.kind === 'toilet' && started && <span className="hub-side-week">This week {pts(game.totals[r])}</span>}
            </div>
          ))}
          {game.placeholders.map((p) => <div key={p} className="hub-side hub-side-placeholder"><span className="hub-side-name">{p}</span></div>)}
          <div className="hub-faceoff-mid">
            <span className={`hub-status hub-status-${status}`}>{statusText(state, data, game)}</span>
            {proj && <span className="hub-proj-note">Projected</span>}
          </div>
        </div>
        {game.teams.length === 2 && (
          <>
            <ShareBar game={game} started={started} names={[name(a), name(b)]} projected={proj} />
            <p className="hub-verdict" aria-live="polite">{verdict ?? 'Not started yet'}</p>
          </>
        )}
      </header>

      {status === 'upcoming' && game.teams.length === 2 && <Walkout state={state} data={data} game={game} />}
      {status === 'final' && <FinalWhistle state={state} game={game} margin={margin} />}
      {status === 'live' && <LiveField state={state} data={data} game={game} />}
      {status === 'live' && <ReactionTray state={state} game={game} />}
      {started && game.teams.length === 2 && <Momentum state={state} data={data} game={game} />}

      {game.legs && game.legs.length > 0 && (
        <section className="card hub-panel" aria-labelledby="hub-series-title">
          <h3 id="hub-series-title" className="hub-h2">The series</h3>
          <Series state={state} game={game} />
        </section>
      )}

      <div className="hub-game-cols">
        <section className="card hub-panel" aria-labelledby="hub-players">
          <h3 id="hub-players" className="hub-h2">Player by player</h3>
          {game.teams.length > 0 ? (
            <>
              {game.teams.length === 2 && (
                <p className="t-meta muted hub-fo-key">
                  Each starter faces the one he’s up against. The bar marks who’s ahead in that slot{started ? '' : ', on projections'}.
                </p>
              )}
              <FaceoffBoard
                slots={state.slots} data={data} now={state.now} projections={projected}
                caption={`Starters slot by slot${started ? ', points so far' : ', projected'}`}
                sides={game.teams.map((r) => ({
                  rosterID: r, name: name(r),
                  lineup: data.lineups[r]?.lineup ?? state.slots.map(() => null),
                  roster: data.rosters[r] ?? state.rosters[r] ?? [],
                }))}
              />
            </>
          ) : <p className="t-body muted hub-empty">The teams aren’t set yet.</p>}
        </section>
        <section className="card hub-panel" aria-labelledby="hub-moments">
          <h3 id="hub-moments" className="hub-h2">Moments</h3>
          <Moments state={state} data={data} game={game} started={started} />
        </section>
      </div>
      {children}
    </article>
  )
}

/**
 * The Toilet Bowl's swirl behind the header while a leg is live: faint and
 * slow with the trailing team far off, faster as it closes in, full once the
 * flush is locked in. An escape drains it away.
 */
function useSwirl(game: BowlGame, live: boolean): string | undefined {
  const trailing = game.escape?.rosterID
  const last = useRef(trailing)
  const [drain, setDrain] = useState(false)
  useEffect(() => {
    const before = last.current
    last.current = trailing
    if (!live || before === undefined || trailing === undefined || before === trailing) return
    setDrain(true)
    const t = window.setTimeout(() => setDrain(false), 2300)
    return () => window.clearTimeout(t)
  }, [trailing, live])
  const week = useLive()
  if (game.kind !== 'toilet' || !live) return undefined
  if (drain) return 'drain'
  const e = game.escape
  if (!e) return undefined
  const flushed = week.feed(game).some((m) => m.id.includes(':flush:'))
  if (flushed) return 'flush'
  return e.behindBy <= 5 ? '3' : e.behindBy <= 10 ? '2' : e.behindBy <= 20 ? '1' : undefined
}

const SOURCE: Record<FeedItem['source'], string> = { espn: 'From ESPN’s play-by-play', hub: '', sleeper: 'From Sleeper’s points' }

function Moments({ state, data, game, started }: { state: BowlState; data: BowlWeek; game: BowlGame; started: boolean }) {
  const name = (r: number | undefined) => (r === undefined ? '' : state.teams[r]?.name ?? `Team ${r}`)
  const live = useLive().feed(game)
  // Items that arrive while the page is open slide in; the rest were already here.
  const shown = useRef<Set<string>>()
  if (!shown.current) shown.current = new Set(live.map((m) => m.id))
  useEffect(() => { for (const m of live) shown.current!.add(m.id) })
  const items: { key: string; title: string; detail?: string }[] = []
  if (game.escape && started) {
    items.push({ key: 'escape', title: `${name(game.escape.rosterID)} needs ${pts(game.escape.behindBy)} to escape`, detail: escapeWindow(game.escape.legsLeft) })
  }
  for (const x of game.achievements) items.push({ key: x.id, title: x.provisional ? `${x.label}, so far` : x.label, detail: x.detail })
  const top = topScorer(state, data, game)
  if (top) items.push({ key: 'top', title: `Top scorer: ${top.player}`, detail: `${pts(top.points)} for ${name(top.rosterID)}` })
  if (game.previous) {
    const [a, b] = game.teams
    const p = game.previous
    items.push({
      key: 'rematch',
      title: `Rematch of week ${p.week}`,
      detail: `${name(a)} ${pts(p.totals[a!])}, ${name(b)} ${pts(p.totals[b!])}.${p.winner !== undefined ? ` ${name(p.winner)} won that one.` : ''}`,
    })
  }
  return (
    <>
      {live.length > 0 && (
        <ul className="hub-moments hub-moments-live" aria-label="Plays and swings">
          {live.map((m) => (
            <li key={m.id} className={shown.current!.has(m.id) ? undefined : 'hub-moment-new'}>
              <span className="hub-moment-row">
                <i className={`hub-moment-size hub-size-${m.size}`} aria-hidden />
                <div>
                  <b>{m.title}</b>
                  {m.detail && <span>{m.detail}</span>}
                  <span className="hub-moment-source">
                    <span className="sr-only">{m.size === 'big' ? 'Big. ' : m.size === 'medium' ? 'Medium. ' : ''}</span>
                    {timeOf(m.at)}{SOURCE[m.source] ? ` · ${SOURCE[m.source]}` : ''}
                  </span>
                </div>
              </span>
            </li>
          ))}
        </ul>
      )}
      {items.length === 0 && live.length > 0 ? null : items.length === 0
        ? <p className="t-body muted hub-empty">{started ? 'Nothing yet. Achievements and big plays show here as they happen.' : `Kicks off ${data.firstKickoff ? formatKickoff(data.firstKickoff) : 'soon'}. Achievements and big plays show here as they happen.`}</p>
        : (
          <ul className="hub-moments">
            {items.map((m) => <li key={m.key}><b>{m.title}</b>{m.detail && <span>{m.detail}</span>}</li>)}
          </ul>
        )}
    </>
  )
}

/** "3:42 PM", for when a moment happened. */
function timeOf(ms: number): string {
  return ms ? new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''
}

/** How long the trailing team has, counting the leg being played now. */
function escapeWindow(legsLeft: number): string {
  if (legsLeft === 0) return 'The last leg is under way.'
  return `This leg and ${legsLeft === 1 ? 'one more' : `${legsLeft} more`} to find it.`
}

/** The Toilet Bowl's legs, each with its own result, and the running total. */
function Series({ state, game }: { state: BowlState; game: BowlGame }) {
  const name = (r: number) => state.teams[r]?.name ?? `Team ${r}`
  return (
    <table className="hub-series">
      <thead>
        <tr>
          <th scope="col">Leg</th>
          {game.teams.map((r) => <th key={r} scope="col" className="hub-num-col">{name(r)}</th>)}
        </tr>
      </thead>
      <tbody>
        {game.legs!.map((l, i) => (
          <tr key={l.week}>
            <th scope="row">
              Leg {i + 1}, week {l.week}
              <span className="hub-series-note">
                {l.winner !== undefined ? `${name(l.winner)} by ${pts(l.margin)}` : l.final ? 'Tied' : 'Live'}
                {game.teams.some((r) => state.weekData[l.week]?.overrides?.[r] !== undefined) ? ', corrected by the commissioner' : ''}
              </span>
            </th>
            {game.teams.map((r) => <td key={r} className={`hub-num-col${l.winner === r || l.leader === r ? ' hub-strong' : ''}`}>{pts(l.totals[r])}</td>)}
          </tr>
        ))}
        <tr className="hub-series-total">
          <th scope="row">Total</th>
          {game.teams.map((r) => <td key={r} className="hub-num-col">{pts(game.score[r])}</td>)}
        </tr>
      </tbody>
    </table>
  )
}

function topScorer(state: BowlState, data: BowlWeek, game: BowlGame) {
  let best: { rosterID: number; player: string; points: number } | undefined
  for (const r of game.teams) {
    const roster = data.rosters[r] ?? state.rosters[r] ?? []
    for (const id of data.lineups[r]?.lineup ?? []) {
      const p = id ? data.points[id] : undefined
      if (!id || p === undefined || p <= 0) continue
      if (!best || p > best.points) best = { rosterID: r, player: roster.find((x) => x.id === id)?.name ?? id, points: p }
    }
  }
  return best
}

/** The result's moment: the title for the winner, the flush for the Toilet Bowl. */
function FinalWhistle({ state, game, margin }: { state: BowlState; game: BowlGame; margin: number }) {
  const reduced = useReducedMotion()
  const play = useOnce(`final:${state.season}:${game.id}`, !reduced)
  const sounded = useOnce(`final-sound:${state.season}:${game.id}`, true)
  useEffect(() => { if (sounded) cue(game.kind === 'toilet' ? 'flush' : 'whistle') }, [sounded, game.kind])
  const name = (r: number | undefined) => (r === undefined ? '' : state.teams[r]?.name ?? `Team ${r}`)
  if (game.kind === 'toilet') {
    return (
      <section className={`hub-final hub-final-flush${play ? ' hub-play' : ''}`} aria-label="Final whistle">
        <div className="hub-swirl" aria-hidden />
        <p className="hub-final-word">Flushed</p>
        <p className="hub-final-line">
          {name(game.loser)} finishes {pts(margin)} short over {game.legs?.length ?? 3} weeks. {name(game.winner)} escapes the bowl.
        </p>
      </section>
    )
  }
  const word: Partial<Record<BowlGame['kind'], string>> = {
    championship: 'Champion', bronze: 'Bronze', plunger: 'Plunger Cup', semifinal: 'Through to the final', wildcard: 'Through to the semifinals', fifth: 'Fifth place',
  }
  const mark = game.kind === 'championship' ? '🏆' : game.kind === 'bronze' ? '🥉' : game.kind === 'plunger' ? '🪠' : ''
  return (
    <section className={`hub-final${play ? ' hub-play' : ''}`} aria-label="Final whistle">
      {mark && <span className="hub-final-mark" aria-hidden>{mark}</span>}
      <p className="hub-final-word">{word[game.kind] ?? 'Final'}</p>
      <p className="hub-final-line">{name(game.winner)} wins {game.name} by {pts(margin)}.</p>
    </section>
  )
}

/** Before kickoff, who the model has ahead and by how much. */
function projectedVerdict(game: BowlGame, proj: Record<number, number> | undefined, name: (r: number | undefined) => string): string {
  const [a, b] = game.teams
  if (!proj || a === undefined || b === undefined) return 'Not started yet'
  const gap = Math.abs(proj[a]! - proj[b]!)
  if (gap < 0.05) return 'Projected dead even'
  const ahead = proj[a]! > proj[b]! ? a : b
  const behind = ahead === a ? b : a
  if (game.kind !== 'toilet') return `${name(ahead)} projected to win by ${gap.toFixed(1)}`
  return game.leg && game.leg.index < game.leg.of
    ? `${name(ahead)} projected to lead the series by ${gap.toFixed(1)} after this leg`
    : `Projected to flush ${name(behind)} by ${gap.toFixed(1)}`
}
