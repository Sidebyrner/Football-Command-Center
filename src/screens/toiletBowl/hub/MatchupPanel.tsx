/**
 * Beside My team: what the draft means against whoever you're up against.
 * A head-to-head game pairs both lineups slot by slot; the Toilet Bowl adds
 * the escape line over the series; a Sewer Line team with no game sees where
 * it sits against the week's lowest score. Every number is the draft's, so it
 * moves as the lineup does. No win probabilities: the app has no model for one.
 */
import type { BowlState, BowlWeek } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import { escapeLine, expectedPoints, pairSlots, projectedTotal, type LineupInputs } from '@core/toiletBowl/bestLineup'
import { slotLabel, type BowlPlayer, type Lineup } from '@core/toiletBowl/rules'
import { ShareBar } from './Scorebug'
import { hrefFor, projectedScores, pts, weekStarted, type HubRoute } from './shared'

export function MatchupPanel({ state, data, rosterID, draft, game, projections, now, go }: {
  state: BowlState
  data: BowlWeek
  rosterID: number
  draft: Lineup
  game?: BowlGame
  projections?: Record<string, number>
  now: number
  go: (r: HubRoute) => void
}) {
  const name = (r: number) => state.teams[r]?.name ?? `Team ${r}`
  const inputs = (r: number, lineup: Lineup): LineupInputs => ({
    slots: state.slots, roster: data.rosters[r] ?? state.rosters[r] ?? [], draft: lineup,
    projections, injuries: data.injuries, points: data.points, kickoffs: data.kickoffs, now,
  })
  const label = projections ? 'projected' : 'so far'

  const them = game && game.teams.length === 2 ? game.teams.find((r) => r !== rosterID) : undefined
  if (game && them !== undefined) {
    const theirs = data.lineups[them]?.lineup ?? state.slots.map(() => null)
    const mine = inputs(rosterID, draft)
    const other = inputs(them, theirs)
    const yours = projectedTotal(draft, mine).total
    const their = projectedTotal(theirs, other).total
    // The share bar and series projection, fed from the draft rather than the saved lineup.
    const expected: Record<string, number> = {}
    for (const [x, lineup] of [[mine, draft], [other, theirs]] as const) {
      for (const id of lineup) {
        const v = id ? expectedPoints(x.roster.find((p) => p.id === id), x) : undefined
        if (id && v !== undefined) expected[id] = v
      }
    }
    const withDraft: BowlWeek = { ...data, lineups: { ...data.lineups, [rosterID]: { ...data.lineups[rosterID]!, lineup: draft } } }
    const series = projectedScores(game, withDraft, expected)
    const pairs = pairSlots({ lineup: draft, x: mine }, { lineup: theirs, x: other })
    const byID = new Map([...mine.roster, ...other.roster].map((p) => [p.id, p]))
    const wins = pairs.filter((p) => p.edge === 'mine').length
    const losses = pairs.filter((p) => p.edge === 'theirs').length
    const open = (e: React.MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
      e.preventDefault()
      go({ view: 'game', id: game.id })
    }
    return (
      <aside className="card hub-panel hub-matchup" aria-labelledby="hub-matchup-title">
        <h3 id="hub-matchup-title" className="hub-h2">Against {name(them)}</h3>
        <p className="hub-matchup-game"><a href={hrefFor({ view: 'game', id: game.id })} onClick={open}>{game.name}</a>, week {data.week}</p>
        <div className="hub-matchup-totals">
          <div><span className="hub-matchup-who">You</span><span className={`hub-matchup-num${projections ? ' hub-proj' : ''}`}>{yours.toFixed(1)}</span></div>
          <div><span className="hub-matchup-who">{name(them)}</span><span className={`hub-matchup-num${projections ? ' hub-proj' : ''}`}>{their.toFixed(1)}</span></div>
        </div>
        <p className="t-meta muted hub-matchup-basis">This week, {label}: live points for players who’ve kicked off{projections ? ', projections for the rest' : ''}.</p>
        <ShareBar game={{ ...game, teams: [rosterID, them] }} started={false} names={['You', name(them)]}
          projected={{ [rosterID]: yours, [them]: their }} />
        {game.kind === 'toilet' && <Escape game={game} rosterID={rosterID} them={them} yours={yours} theirs={their} series={series} />}
        <p className="t-body hub-matchup-edge">You have the edge in {wins} of {pairs.length} slots{losses ? `; ${name(them)} in ${losses}` : ''}.</p>
        <table className="hub-pairs">
          <caption className="sr-only">Slot by slot, {label}</caption>
          <thead><tr><th scope="col">Slot</th><th scope="col">You</th><th scope="col" className="hub-num-col"><abbr title={label === 'projected' ? 'Projected' : 'Points so far'}>{label === 'projected' ? 'Proj' : 'Pts'}</abbr></th><th scope="col" className="hub-num-col"><abbr title={label === 'projected' ? 'Projected' : 'Points so far'}>{label === 'projected' ? 'Proj' : 'Pts'}</abbr></th><th scope="col">{name(them)}</th></tr></thead>
          <tbody>
            {pairs.map((p) => (
              <tr key={p.slot} className={`hub-pair hub-pair-${p.edge}`}>
                <th scope="row">{slotLabel(state.slots[p.slot]!)}</th>
                <td className="hub-pair-name">{p.mine ? <Short p={byID.get(p.mine)} id={p.mine} /> : <span className="muted">Empty</span>}</td>
                <td className="hub-num-col hub-pair-mine">{p.myValue === undefined ? '–' : p.myValue.toFixed(1)}</td>
                <td className="hub-num-col hub-pair-theirs">{p.theirValue === undefined ? '–' : p.theirValue.toFixed(1)}</td>
                <td className="hub-pair-name">{p.theirs ? <Short p={byID.get(p.theirs)} id={p.theirs} /> : <span className="muted">Empty</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </aside>
    )
  }

  if (data.sewer.includes(rosterID)) {
    const started = weekStarted(state, data)
    const rows = data.sewer.map((r) => {
      const lineup = r === rosterID ? draft : data.lineups[r]?.lineup ?? []
      return { r, live: data.live[r] ?? 0, projected: projectedTotal(lineup, inputs(r, lineup)).total }
    })
    const key = (row: { live: number; projected: number }) => (started ? row.live : row.projected)
    rows.sort((a, b) => key(a) - key(b))
    const lowest = rows[0]
    const place = rows.findIndex((row) => row.r === rosterID)
    const me = rows[place]!
    return (
      <aside className="card hub-panel hub-matchup" aria-labelledby="hub-matchup-title">
        <h3 id="hub-matchup-title" className="hub-h2">The Sewer Line race</h3>
        <p className="t-body">
          No opponent this week: the lowest Sewer Line score gets called out.{' '}
          {rows.length < 2 ? 'You’re the only team in it so far.'
            : started
              ? lowest!.r === rosterID
                ? `You’re lowest so far with ${pts(me.live)}. Your lineup projects ${me.projected.toFixed(1)} by the end of the week.`
                : `Lowest so far: ${name(lowest!.r)} with ${pts(lowest!.live)}. You have ${pts(me.live)}, ${(me.live - lowest!.live).toFixed(1)} clear, and project ${me.projected.toFixed(1)}.`
              : `Projected, you’d finish ${ordinal(place + 1)} lowest of ${rows.length}.`}
        </p>
        <ol className="hub-race">
          {rows.map((row) => (
            <li key={row.r} className={row.r === rosterID ? 'hub-race-you' : undefined}>
              <span>{name(row.r)}{row.r === rosterID && <span className="muted"> · you</span>}</span>
              <span className="hub-num-col">{started ? pts(row.live) : '–'}</span>
              <span className="hub-num-col hub-proj">{row.projected.toFixed(1)}</span>
            </li>
          ))}
        </ol>
        <p className="t-meta muted">Left: points so far. Right: {projections ? 'projected for the week' : 'points so far'}.</p>
      </aside>
    )
  }

  return (
    <aside className="card hub-panel hub-matchup" aria-labelledby="hub-matchup-title">
      <h3 id="hub-matchup-title" className="hub-h2">No game this week</h3>
      <p className="t-body hub-empty">You don’t have an opponent in week {data.week}. Your lineup still counts toward the week’s awards.</p>
    </aside>
  )
}

function Escape({ game, rosterID, them, yours, theirs, series }: {
  game: BowlGame; rosterID: number; them: number; yours: number; theirs: number
  series?: Record<number, number>
}) {
  // The series score counts this week's points so far; escapeLine swaps them for the projected week.
  const line = escapeLine({ score: game.score, totals: game.totals, you: rosterID, them, yours, theirs })
  const after = series ? (series[them] ?? 0) - (series[rosterID] ?? 0) : line.trailAfter
  const legsLeft = game.leg ? game.leg.of - game.leg.index : 0
  const where = Math.abs(line.trailBy) < 0.005 ? 'The series is level'
    : line.trailBy > 0 ? `You trail by ${pts(line.trailBy)} over the series` : `You lead by ${pts(-line.trailBy)} over the series`
  const then = Math.abs(after) < 0.05 ? 'that would leave the series dead even'
    : after > 0 ? `that would leave you ${after.toFixed(1)} short${legsLeft ? ` with ${legsLeft === 1 ? 'one leg' : `${legsLeft} legs`} to go` : ', and flushed'}`
    : `that would put you ${(-after).toFixed(1)} ahead${legsLeft ? ' after this leg' : ', and out of the bowl'}`
  return (
    <p className={`t-body hub-escape${after > 0.05 ? ' hub-escape-down' : ''}`}>
      <b>{where}</b>; your lineup projects {yours.toFixed(1)} against their {theirs.toFixed(1)} this week, and {then}.
    </p>
  )
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`

/** "J. Daniels" for a table cell; a team defence by its nickname ("Buccaneers"). */
function short(p: BowlPlayer | undefined, id: string): string {
  if (!p) return id
  const parts = p.name.split(' ')
  if (parts.length < 2) return p.name
  return p.positions.includes('DEF') ? parts[parts.length - 1]! : `${parts[0]![0]}. ${parts.slice(1).join(' ')}`
}

/** The first initial drops on a narrow panel, so the surname keeps its room. */
function Short({ p, id }: { p: BowlPlayer | undefined; id: string }) {
  const s = short(p, id)
  const m = /^(\S\. )(.+)$/.exec(s)
  return m ? <><span className="hub-pair-init">{m[1]}</span>{m[2]}</> : <>{s}</>
}
