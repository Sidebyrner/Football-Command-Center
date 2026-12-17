/**
 * A game as a broadcast scorebug: the bowl's colour down the side, both
 * teams with their seeds, condensed scores that roll when they change, and
 * a bar showing each side's share of the points. The whole bug opens the game.
 */
import type { CSSProperties, MouseEvent } from 'react'
import type { BowlState, BowlWeek } from '@core/toiletBowl/api'
import { sameTeam } from '@core/toiletBowl/cup'
import type { BowlGame } from '@core/toiletBowl/games'
import { TeamPulseFx } from './live/Pulse'
import { gameStatus, hrefFor, identity, projectedScores, pts, statusText, transitionName, useBump, useRollingNumber, type HubRoute } from './shared'

const BADGES = [
  { key: 'champion', mark: '🏆', label: 'Reigning champion' },
  { key: 'bronze', mark: '🥉', label: 'Bronze Bowl holder' },
  { key: 'plungerCup', mark: '🪠', label: 'Plunger Cup holder' },
] as const

/** Badges next to a team's name, until each title is won again. */
export function TeamBadges({ state, rosterID }: { state: BowlState; rosterID: number }) {
  const team = state.teams[rosterID]
  if (!team) return null
  const held = BADGES.filter((b) => { const h = state.badges[b.key]; return h && sameTeam(h, team) })
  return held.length ? <>{held.map((b) => <span key={b.key} className="bowl-badge" role="img" aria-label={b.label} title={b.label}>{b.mark}</span>)}</> : null
}

export function RollingScore({ value, className, from, digits = 2 }: { value: number | undefined; className?: string; from?: number; digits?: number }) {
  const shown = useRollingNumber(value ?? 0, { from })
  const bump = useBump(value)
  return (
    <span className={`hub-num${bump ? ' hub-bump' : ''}${className ? ` ${className}` : ''}`} aria-hidden>
      {value === undefined ? '–' : shown.toFixed(digits)}
    </span>
  )
}

/** Each side's share of the points so far; before kickoff, of the projected points. */
export function ShareBar({ game, started, names, projected }: { game: BowlGame; started: boolean; names: [string, string]; projected?: Record<number, number> }) {
  const [a, b] = game.teams
  const from = started ? game.score : projected ?? {}
  const sa = a !== undefined ? from[a] ?? 0 : 0
  const sb = b !== undefined ? from[b] ?? 0 : 0
  const has = (started || projected !== undefined) && sa + sb > 0
  const share = has ? sa / (sa + sb) : 0.5
  const pct = Math.round(share * 100)
  const label = !has ? 'Share of the points: no points yet'
    : `${started ? 'Share of the points' : 'Projected share of the points'}: ${names[0]} ${pct}%, ${names[1]} ${100 - pct}%`
  return (
    <div className={`hub-share${!started && has ? ' hub-share-proj' : ''}`} role="img" aria-label={label}>
      <i style={{ transform: `scaleX(${share})` }} />
    </div>
  )
}

export function Scorebug({ state, data, game, go, projected, yours }: { state: BowlState; data: BowlWeek; game: BowlGame; go: (r: HubRoute) => void; projected?: Record<string, number>; /** The signed-in manager plays in it. */ yours?: boolean }) {
  const status = gameStatus(state, data, game)
  const started = status !== 'upcoming'
  const proj = started ? undefined : projectedScores(game, data, projected)
  const name = (r: number) => state.teams[r]?.name ?? `Team ${r}`
  const route: HubRoute = { view: 'game', id: game.id }
  const open = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    go(route)
  }
  const [a, b] = game.teams
  const spoken = game.teams.length === 2 && started
    ? `${name(a!)} ${pts(game.score[a!])}, ${name(b!)} ${pts(game.score[b!])}. ${status === 'final' ? 'Final.' : 'Live.'}`
    : proj
      ? `${name(a!)} projected ${proj[a!]!.toFixed(1)}, ${name(b!)} projected ${proj[b!]!.toFixed(1)}. ${statusText(state, data, game)}.`
      : `${[...game.teams.map(name), ...game.placeholders].join(' v ')}. ${statusText(state, data, game)}.`
  return (
    <a
      className={`hub-bug hub-${identity(game.kind)} hub-${status}${yours ? ' hub-yours' : ''}`}
      href={hrefFor(route)}
      onClick={open}
      data-game={game.id}
      style={{ viewTransitionName: transitionName(game.id) } as CSSProperties}
      aria-label={`${game.name}${yours ? ', your game' : ''}. ${spoken} Open the game.`}
    >
      <span className="hub-bug-tab" aria-hidden />
      <span className="hub-bug-body">
        <span className="hub-bug-head">
          <span className="hub-bowl-name">{game.name}{yours && <span className="hub-yours-mark">Your game</span>}</span>
          <span className={`hub-status hub-status-${status}`}>{statusText(state, data, game)}</span>
        </span>
        {game.teams.map((r) => {
          const lead = game.winner === r || (game.winner === undefined && game.leader === r)
          const out = game.loser === r || (started && game.leader !== undefined && game.leader !== r)
          return (
            <span key={r} className={`hub-bug-row${out ? ' hub-trail' : ''}${lead ? ' hub-lead' : ''}`}>
              <TeamPulseFx rosterID={r} />
              <span className="hub-seed">{state.seeds[r] ?? ''}</span>
              <span className="hub-team">{name(r)}<TeamBadges state={state} rosterID={r} /></span>
              {game.kind === 'toilet' && game.loser === r && <span className="hub-tag hub-tag-flushed">Flushed</span>}
              {game.winner === r && game.kind !== 'toilet' && <span className="hub-tag">Won</span>}
              <RollingScore value={started ? game.score[r] : proj?.[r]} digits={started ? 2 : 1} className={`hub-bug-score${proj ? ' hub-proj' : ''}`} />
            </span>
          )
        })}
        {game.placeholders.map((p) => (
          <span key={p} className="hub-bug-row hub-placeholder"><span className="hub-seed" /><span className="hub-team">{p}</span></span>
        ))}
        {game.teams.length === 2 && <ShareBar game={game} started={started} names={[name(a!), name(b!)]} projected={proj} />}
        <span className="hub-bug-foot">
          {proj && <span className="hub-proj-note">Projected</span>}
          <span>{game.where === 'hub' ? 'Lineups set here' : 'Played in Sleeper'}</span>
          {game.escape && started && <span>{name(game.escape.rosterID)} needs {pts(game.escape.behindBy)} to escape</span>}
          {game.previous && <span>Rematch of week {game.previous.week}</span>}
          {game.achievements.map((x) => <span key={x.id} className="hub-chip">{x.label}{x.provisional ? ' so far' : ''}</span>)}
        </span>
      </span>
    </a>
  )
}
