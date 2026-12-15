/**
 * Cup standings: the whole playoff as one map. Winners run right toward the
 * title; a loss drops a team down a dashed pipe into its bowl. The Toilet
 * Bowl runs along the bottom, one leg under each week.
 */
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import type { BowlState } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import { layout, type Link } from './bracket'
import { TeamBadges } from './Scorebug'
import { gameStatus, hrefFor, identity, pts, type HubRoute } from './shared'


const weekTitle = (state: BowlState, w: number) => {
  const last = state.weeks[state.weeks.length - 1]
  if (w === last) return `Week ${w}, Bowl Week`
  const kinds = new Set(state.weekData[w]?.games.map((g) => g.kind))
  return kinds.has('wildcard') ? `Week ${w}, wild cards` : kinds.has('semifinal') ? `Week ${w}, semifinals` : `Week ${w}`
}

export function Standings({ state, go }: { state: BowlState; go: (r: HubRoute) => void }) {
  const { columns, links } = layout(state)
  const map = useRef<HTMLDivElement>(null)
  const [paths, setPaths] = useState<{ d: string; kind: Link['kind'] }[]>([])

  // Pipes follow the cards: measured after layout and on every resize.
  useLayoutEffect(() => {
    const el = map.current
    if (!el) return
    const draw = () => {
      const m = el.getBoundingClientRect()
      const box = (key: string) => el.querySelector<HTMLElement>(`[data-node="${CSS.escape(key)}"]`)?.getBoundingClientRect()
      setPaths(links.flatMap((l) => {
        const a = box(l.from), b = box(l.to)
        if (!a || !b || a.right > b.left) return []
        const x1 = a.right - m.left, y1 = a.top - m.top + a.height / 2
        const x2 = b.left - m.left, y2 = b.top - m.top + b.height / 2
        const mx = (x1 + x2) / 2 + (l.kind === 'winner' ? 0 : 8)
        return [{ d: `M${x1} ${y1} H${mx} V${y2} H${x2}`, kind: l.kind }]
      }))
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(el)
    return () => ro.disconnect()
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps

  const toilet = state.weeks.map((w) => state.weekData[w]!.games.find((g) => g.kind === 'toilet'))
  const finalToilet = [...toilet].reverse().find(Boolean)

  return (
    <section className="hub-standings" aria-labelledby="hub-standings-title">
      <h2 id="hub-standings-title" className="sr-only">Cup standings</h2>
      <p className="hub-lede">Winners run right to the title. Every loss drops a team into its bowl.</p>
      <div className="hub-map" ref={map} style={{ ['--cols' as string]: columns.length }}>
        <svg className="hub-pipes" aria-hidden>
          {paths.map((p, i) => <path key={i} d={p.d} className={`hub-pipe hub-pipe-${p.kind}`} />)}
        </svg>
        {columns.map((col, i) => (
          <div key={state.weeks[i]} className="hub-col">
            <h3 className="hub-col-title">{weekTitle(state, state.weeks[i]!)}</h3>
            {col.map((n) => n.game
              ? <MapGame key={n.key} state={state} game={n.game} go={go} />
              : <div key={n.key} className="hub-node hub-node-bye" data-node={n.key}>{state.seeds[n.bye!] ?? ''} {state.teams[n.bye!]?.name}, bye</div>)}
          </div>
        ))}
        {finalToilet && (
          <div className="hub-toilet-track" aria-label="The Toilet Bowl series">
            {toilet.map((g, i) => {
              const leg = finalToilet.legs?.find((l) => l.week === state.weeks[i])
              return g ? (
                <MapGame key={g.id} state={state} game={g} go={go} legOnly={leg ? { totals: leg.totals, winner: leg.winner ?? leg.leader, final: leg.final } : null} />
              ) : <div key={i} className="hub-node hub-node-void">Doesn’t count this year</div>
            })}
          </div>
        )}
      </div>
      <Places state={state} />
    </section>
  )
}

/**
 * Where everyone finishes: Sleeper's placements (the final, the 3rd- and
 * 5th-place games) and the Toilet Bowl for 7th and 8th. Places fill in as
 * games are decided.
 */
function Places({ state }: { state: BowlState }) {
  const all = state.weeks.flatMap((w) => state.weekData[w]!.games)
  const pair = (kind: BowlGame['kind'], label: string, first: number) => {
    const g = [...all].reverse().find((x) => x.kind === kind)
    const won = g?.winner !== undefined && g.loser !== undefined
    return [
      { place: first, rosterID: won ? g!.winner : undefined, pending: label },
      { place: first + 1, rosterID: won ? g!.loser : undefined, pending: label },
    ]
  }
  const rows = [
    ...pair('championship', `the ${state.leagueName} Bowl`, 1),
    ...pair('bronze', 'the Bronze Bowl', 3),
    ...pair('fifth', 'the 5th-place game', 5),
    ...pair('toilet', 'the Toilet Bowl', 7),
  ]
  const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`
  return (
    <section className="card hub-places" aria-labelledby="hub-places-title">
      <h3 id="hub-places-title" className="hub-h2">Where everyone finishes</h3>
      <ol className="hub-places-list">
        {rows.map((r) => (
          <li key={r.place} className={r.rosterID === undefined ? 'hub-places-pending' : undefined}>
            <span className="hub-places-n">{ordinal(r.place)}</span>
            {r.rosterID !== undefined
              ? <span className="hub-places-team">{state.teams[r.rosterID]?.name}<TeamBadges state={state} rosterID={r.rosterID} />{r.place === 8 ? <span className="hub-tag hub-tag-flushed">Flushed</span> : null}</span>
              : <span>Decided in {r.pending}</span>}
          </li>
        ))}
      </ol>
    </section>
  )
}

function MapGame({ state, game, go, legOnly }: {
  state: BowlState
  game: BowlGame
  go: (r: HubRoute) => void
  /** In the Toilet Bowl track: show that week's leg, not the running total. */
  legOnly?: { totals: Record<number, number>; winner?: number; final: boolean } | null
}) {
  const d = state.weekData[game.week]!
  const status = legOnly?.final ? 'final' : gameStatus(state, d, game)
  const started = status !== 'upcoming'
  const route: HubRoute = { view: 'game', id: game.id }
  const open = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    go(route)
  }
  const score = legOnly ? legOnly.totals : game.score
  const ahead = legOnly ? legOnly.winner : game.winner ?? game.leader
  const label = game.kind === 'toilet' ? `Toilet Bowl, leg ${game.leg?.index ?? ''}` : game.name
  return (
    <a className={`hub-node hub-${identity(game.kind)}${game.kind !== 'toilet' && ['championship', 'bronze', 'plunger'].includes(game.kind) ? ' hub-node-bowl' : ''}`}
      data-node={game.id} href={hrefFor(route)} onClick={open}
      aria-label={`${label}. ${[...game.teams.map((r) => `${state.teams[r]?.name ?? `Team ${r}`}${started ? ` ${pts(score[r])}` : ''}`), ...game.placeholders].join(', ')}. ${status === 'final' ? 'Final.' : status === 'live' ? 'Live.' : 'Not started.'}${game.kind === 'toilet' && game.loser !== undefined ? ` ${state.teams[game.loser]?.name} flushed.` : ''}`}>
      <span className="hub-node-label">{label}{status === 'live' ? <span className="hub-live-dot" aria-label="live" /> : null}</span>
      {game.teams.map((r) => (
        <span key={r} className={`hub-node-row${started && ahead !== undefined && ahead !== r ? ' hub-trail' : ''}`}>
          <span>{state.seeds[r] ?? ''} {state.teams[r]?.name}<TeamBadges state={state} rosterID={r} /></span>
          <span className="hub-node-score">{started ? pts(score[r]) : ''}</span>
        </span>
      ))}
      {game.placeholders.map((p) => <span key={p} className="hub-node-row hub-placeholder"><span>{p}</span></span>)}
      {game.kind === 'toilet' && game.loser !== undefined && <span className="hub-node-note">{state.teams[game.loser]?.name} flushed</span>}
    </a>
  )
}
