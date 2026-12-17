/**
 * A game's two lineups facing each other: one team's starters down the left,
 * the other's down the right, slot by slot, so each player sits across from
 * the one he's up against and the numbers meet in the middle. The slot that
 * one side is winning gets a bar on that side. Under the starters, a Bench
 * divider and each team's bench in its own column, under its starters.
 *
 * On My team, your side's starters are buttons that open the slot picker.
 * With only one team known (the other is still "Winner of …"), it's one list.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Lock } from 'lucide-react'
import type { BowlWeek } from '@core/toiletBowl/api'
import { nflverseTeam } from '@core/NFLTeams'
import { pairSlots, unavailable, type LineupInputs } from '@core/toiletBowl/bestLineup'
import { playerKickoff, slotLabel, type BowlPlayer, type Lineup } from '@core/toiletBowl/rules'
import { PlayerAvatar } from '@ui/components/Player'
import { InjuryBadge } from '../../lineup/shared'
import { matchupLine, rowValue, shown, spokenRow } from './PlayerRow'
import { pts } from './shared'
import { RowPulseFx } from './live/Pulse'

export interface FaceoffSide {
  rosterID: number
  name: string
  lineup: Lineup
  roster: readonly BowlPlayer[]
  /** Makes this side's starters buttons that open the slot picker. */
  edit?: {
    open: (slot: number) => void
    locked: (slot: number) => boolean
    ref: (slot: number, el: HTMLButtonElement | null) => void
  }
}

type Edge = 'a' | 'b' | undefined

/** "J. Taylor"; a team defence by its nickname ("Broncos"). */
export function shortName(p: BowlPlayer): string {
  const parts = p.name.split(' ')
  if (parts.length < 2) return p.name
  return p.positions.includes('DEF') ? parts[parts.length - 1]! : `${parts[0]![0]}. ${parts.slice(1).join(' ')}`
}

/** "Sun 1p", "Mon 8:15p": a kickoff in the room a phone column has. */
function shortTime(ms: number): string {
  const d = new Date(ms)
  const day = d.toLocaleString(undefined, { weekday: 'short' })
  const h = d.getHours()
  const m = d.getMinutes()
  return `${day} ${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'a' : 'p'}`
}

/** "v TEN Sun 1p", "v TEN" once he's kicked off, "Bye". */
function shortMatchup(p: BowlPlayer, data: BowlWeek, now: number): string {
  const k = playerKickoff(p, data.kickoffs)
  if (k === undefined) return p.team ? 'Bye' : 'No game'
  const opp = data.opponents?.[nflverseTeam(p.team) ?? '']
  const vs = opp ? `v ${shown(opp)}` : p.team ?? ''
  return now >= k ? vs : `${vs} ${shortTime(k)}`
}

const ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB']
const rank = (p: BowlPlayer) => {
  const i = ORDER.indexOf(p.positions[0] ?? '')
  return i < 0 ? ORDER.length : i
}

export function FaceoffBoard({ sides, slots, data, now, projections, caption }: {
  sides: FaceoffSide[]
  slots: readonly string[]
  data: BowlWeek
  now: number
  projections?: Record<string, number>
  /** For screen readers: what the table is. */
  caption: string
}) {
  const inputs = (s: FaceoffSide): LineupInputs => ({
    slots, roster: s.roster, draft: s.lineup, projections, injuries: data.injuries, points: data.points, kickoffs: data.kickoffs, now,
  })
  const [a, b] = sides
  const byID = (s: FaceoffSide) => new Map(s.roster.map((p) => [p.id, p]))
  const ids = sides.map(byID)
  const pairs = a && b ? pairSlots({ lineup: a.lineup, x: inputs(a) }, { lineup: b.lineup, x: inputs(b) }) : undefined

  /**
   * Which side a slot leans to. Only like for like: a player whose game has
   * started against one who hasn't isn't a fair fight yet, unless one side is
   * a certain zero (empty, on bye or out).
   */
  const edge = (i: number): Edge => {
    const pair = pairs?.[i]
    if (!pair || (pair.edge !== 'mine' && pair.edge !== 'theirs')) return undefined
    const state = (s: FaceoffSide, id: string | null, m: Map<string, BowlPlayer>) => {
      if (!id) return 'zero'
      const why = unavailable(m.get(id), inputs(s))
      return why === 'bye' || why === 'out' ? 'zero' : why === 'locked' ? 'live' : 'projected'
    }
    const ka = state(a!, pair.mine, ids[0]!)
    const kb = state(b!, pair.theirs, ids[1]!)
    if (ka !== kb && ka !== 'zero' && kb !== 'zero') return undefined
    return pair.edge === 'mine' ? 'a' : 'b'
  }

  // A slot changing hands: its row flashes as the bar moves across.
  const edges = a ? slots.map((_, i) => edge(i)) : []
  const edgeKey = edges.map((e) => e ?? '-').join('')
  const lastEdges = useRef<string>()
  const [flipped, setFlipped] = useState<Set<number>>(new Set())
  useEffect(() => {
    const before = lastEdges.current
    lastEdges.current = edgeKey
    if (!before || before.length !== edgeKey.length) return
    const changed = new Set([...edgeKey].flatMap((e, i) => (e !== '-' && before[i] !== '-' && before[i] !== e ? [i] : [])))
    if (!changed.size) return
    setFlipped(changed)
    const t = window.setTimeout(() => setFlipped(new Set()), 1000)
    return () => window.clearTimeout(t)
  }, [edgeKey])
  if (!a) return null

  // Each bench by position, the likeliest scorer first within it.
  const value = (p: BowlPlayer) => rowValue(p.id, p, data, now, projections).value ?? -1
  const benches = sides.map((s) => s.roster.filter((p) => !s.lineup.includes(p.id))
    .sort((p, q) => rank(p) - rank(q) || value(q) - value(p) || p.name.localeCompare(q.name)))
  const two = Boolean(b)

  return (
    <div className={`hub-fo-wrap${two ? '' : ' hub-fo-single'}`}>
      <table className="hub-fo">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          {two ? <><col /><col className="hub-fo-midcol" /><col /></> : <><col className="hub-fo-midcol" /><col /></>}
        </colgroup>
        <thead>
          <tr>
            {two ? (
              <>
                <th scope="col" className="hub-fo-team hub-fo-a">{a.name}</th>
                <td className="hub-fo-mid" aria-hidden />
                <th scope="col" className="hub-fo-team hub-fo-b">{b!.name}</th>
              </>
            ) : (
              <>
                <td className="hub-fo-mid" aria-hidden />
                <th scope="col" className="hub-fo-team hub-fo-a">{a.name}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {slots.map((slot, i) => {
            const e = edges[i]
            const left = <Starter side={a} which="a" i={i} slot={slot} m={ids[0]!} data={data} now={now} projections={projections} ahead={e === 'a'} />
            return (
              <tr key={i} className={`hub-fo-row${e ? ` hub-fo-edge-${e}` : ''}${flipped.has(i) ? ' hub-fo-flip' : ''}`}>
                {two ? (
                  <>
                    {left}
                    <th scope="row" className="hub-fo-mid"><span className="hub-fo-slot">{slotLabel(slot)}</span></th>
                    <Starter side={b!} which="b" i={i} slot={slot} m={ids[1]!} data={data} now={now} projections={projections} ahead={e === 'b'} />
                  </>
                ) : (
                  <>
                    <th scope="row" className="hub-fo-mid"><span className="hub-fo-slot">{slotLabel(slot)}</span></th>
                    {left}
                  </>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>

      {benches.some((x) => x.length > 0) && (
        <section className="hub-fo-bench" aria-label="Bench">
          <h4 className="hub-fo-bench-title"><span>Bench</span></h4>
          <p className="sr-only">Bench players don’t count toward the score.</p>
          <div className="hub-fo-bench-cols">
            {sides.map((s, i) => (
              <ul key={s.rosterID} className={`hub-fo-list hub-fo-list-${i === 0 ? 'a' : 'b'}`} aria-label={`${s.name} bench`}>
                {benches[i]!.length === 0
                  ? <li className="hub-fo-none">No bench</li>
                  : benches[i]!.map((p) => (
                    <li key={p.id}>
                      <Cell which={i === 0 ? 'a' : 'b'} id={p.id} player={p} data={data} now={now} projections={projections} bench />
                    </li>
                  ))}
              </ul>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function Starter({ side, which, i, slot, m, data, now, projections, ahead }: {
  side: FaceoffSide
  which: 'a' | 'b'
  i: number
  slot: string
  m: Map<string, BowlPlayer>
  data: BowlWeek
  now: number
  projections?: Record<string, number>
  ahead: boolean
}) {
  const id = side.lineup[i] ?? null
  const p = id ? m.get(id) : undefined
  const cell = <Cell which={which} id={id} player={p} data={data} now={now} projections={projections} ahead={ahead} settle={Boolean(side.edit)} />
  const edit = side.edit
  let body: ReactNode = cell
  if (edit && !edit.locked(i)) {
    body = (
      <button ref={(el) => edit.ref(i, el)} type="button" className="hub-fo-btn" onClick={() => edit.open(i)}
        aria-haspopup="dialog" aria-label={`${slotLabel(slot)}: ${spokenRow(id, p, data, now, projections)}${ahead ? ', ahead in this slot' : ''}. Change starter`}>
        {cell}
      </button>
    )
  }
  return <td className={`hub-fo-side hub-fo-${which}${ahead ? ' hub-fo-ahead' : ''}${edit && !edit.locked(i) ? ' hub-fo-editable' : ''}`}>{body}</td>
}

function Cell({ which, id, player, data, now, projections, ahead, bench, settle }: {
  which: 'a' | 'b'
  id: string | null
  player?: BowlPlayer
  data: BowlWeek
  now: number
  projections?: Record<string, number>
  ahead?: boolean
  bench?: boolean
  settle?: boolean
}) {
  const injury = id ? data.injuries?.[id] : undefined
  const m = player ? matchupLine(player, data, now) : undefined
  const v = rowValue(id, player, data, now, projections)
  return (
    <span className={`hub-fo-cell hub-fo-cell-${which}${bench ? ' hub-fo-benched' : ''}`} data-player={!bench && id ? id : undefined}>
      {!bench && <RowPulseFx id={id} />}
      <span className="hub-fo-face" aria-hidden>
        {id ? <PlayerAvatar sleeperID={id} name={player?.name} position={player?.positions[0]} size={30} /> : <span className="hub-row-empty-face hub-fo-empty-face" />}
      </span>
      <span className={`hub-fo-main${settle ? ' hub-settle' : ''}`} key={settle ? id ?? 'empty' : undefined}>
        <span className="hub-fo-name">
          {player ? (
            <>
              <span className="hub-fo-full">{player.name}</span>
              <span className="hub-fo-short">{shortName(player)}</span>
            </>
          ) : <span className="muted">{id ? 'Unknown player' : 'Empty'}</span>}
          {injury && <InjuryBadge label={injury.badge} />}
        </span>
        {player && m && (
          <span className="hub-fo-meta">
            {m.locked && <Lock size={10} aria-hidden />}
            {bench && <span className="hub-fo-pos">{player.positions[0]} ·</span>}
            <span className="hub-fo-full">{m.text}</span>
            <span className="hub-fo-short">{shortMatchup(player, data, now)}</span>
          </span>
        )}
      </span>
      <span className={`hub-fo-pts${v.projected ? ' hub-proj' : ''}`}>
        {v.value === undefined ? '–' : v.projected ? <><span className="sr-only">Projected </span>{v.value.toFixed(1)}</> : pts(v.value)}
        {ahead && <span className="sr-only">, ahead in this slot</span>}
      </span>
    </span>
  )
}
