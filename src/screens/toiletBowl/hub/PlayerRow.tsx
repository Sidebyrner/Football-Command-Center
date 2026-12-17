/**
 * One player in a hub lineup, the same everywhere a lineup shows (each game's
 * player-by-player list and My team): slot, face, name and injury, his team
 * against this week's opponent with the kickoff or lock, and his number —
 * live points once his game starts, the model's projection before it.
 */
import type { ReactNode } from 'react'
import { Lock } from 'lucide-react'
import type { BowlWeek } from '@core/toiletBowl/api'
import { nflverseTeam } from '@core/NFLTeams'
import { playerKickoff, slotLabel, type BowlPlayer } from '@core/toiletBowl/rules'
import { PlayerAvatar } from '@ui/components/Player'
import { InjuryBadge } from '../../lineup/shared'
import { formatKickoffTime, pts } from './shared'

/** Sleeper spells the Rams LAR; the schedule file spells them LA. Rows use Sleeper's. */
export const shown = (team: string) => (team === 'LA' ? 'LAR' : team)

/** "BUF v MIA, Sun 1:00 PM", "BUF v MIA, kicked off", "MIA, bye". */
export function matchupLine(p: BowlPlayer, data: BowlWeek, now: number): { text: string; locked: boolean; bye: boolean } {
  const team = p.team ?? 'FA'
  const k = playerKickoff(p, data.kickoffs)
  if (k === undefined) return { text: p.team ? `${team}, bye` : 'Free agent, no game', locked: false, bye: true }
  const opp = data.opponents?.[nflverseTeam(p.team) ?? '']
  const vs = opp ? `${team} v ${shown(opp)}` : team
  return now >= k ? { text: `${vs}, kicked off`, locked: true, bye: false } : { text: `${vs}, ${formatKickoffTime(k)}`, locked: false, bye: false }
}

export interface RowValue {
  /** Points, or the projection before kickoff. */
  value?: number
  projected: boolean
}

/** What a row's number is: live points once locked, else the projection. */
export function rowValue(id: string | null, p: BowlPlayer | undefined, data: BowlWeek, now: number, projections?: Record<string, number>): RowValue {
  if (!id) return { projected: false }
  const locked = p ? (playerKickoff(p, data.kickoffs) ?? Infinity) <= now : false
  if (locked) return { value: data.points[id] ?? 0, projected: false }
  const bye = p && playerKickoff(p, data.kickoffs) === undefined
  if (bye || data.injuries?.[id]?.out) return { value: 0, projected: true }
  const proj = projections?.[id]
  return proj !== undefined ? { value: proj, projected: true } : { projected: false }
}

export function PlayerRow({ slot, id, player, data, now, projections, trailing, note, compact, settle }: {
  /** The slot token, or undefined for a bench row. */
  slot?: string
  id: string | null
  player?: BowlPlayer
  data: BowlWeek
  now: number
  projections?: Record<string, number>
  /** Something after the number, such as a chevron. */
  trailing?: ReactNode
  /** A line under the matchup, such as "+4.2 over the starter". */
  note?: ReactNode
  /** Smaller, for a game's two lineups side by side. */
  compact?: boolean
  /** Plays the settle when the player in the slot changes. */
  settle?: boolean
}) {
  const injury = id ? data.injuries?.[id] : undefined
  const m = player ? matchupLine(player, data, now) : undefined
  const v = rowValue(id, player, data, now, projections)
  return (
    <span className={`hub-row${compact ? ' hub-row-compact' : ''}`}>
      {slot !== undefined && <span className="hub-row-slot">{slotLabel(slot)}</span>}
      {!compact && (
        <span className="hub-row-face" aria-hidden>
          {id ? <PlayerAvatar sleeperID={id} name={player?.name} position={player?.positions[0]} size={36} /> : <span className="hub-row-empty-face" />}
        </span>
      )}
      <span className={`hub-row-main${settle ? ' hub-settle' : ''}`} key={settle ? id ?? 'empty' : undefined}>
        <span className="hub-row-name">
          <span className="hub-row-name-text">{player?.name ?? (id ? 'Unknown player' : 'Empty')}</span>
          {player && <span className="hub-row-pos">{player.positions.join('/')}</span>}
          {injury && <InjuryBadge label={injury.badge} />}
        </span>
        <span className="hub-row-meta">
          {!id ? (compact ? 'No one started' : 'No one in this slot') : m ? <>{m.locked && <Lock size={11} aria-hidden />}{m.text}</> : null}
        </span>
        {note && <span className="hub-row-note">{note}</span>}
      </span>
      <span className={`hub-row-pts${v.projected ? ' hub-proj' : ''}`}>
        {v.value === undefined ? '–' : v.projected ? <><span className="sr-only">Projected </span>{v.value.toFixed(1)}</> : pts(v.value)}
      </span>
      {trailing}
    </span>
  )
}

/** A row for a screen reader: who, the injury, the matchup and his number. */
export function spokenRow(id: string | null, p: BowlPlayer | undefined, data: BowlWeek, now: number, projections?: Record<string, number>): string {
  if (!id || !p) return 'empty'
  const v = rowValue(id, p, data, now, projections)
  const injury = data.injuries?.[id]?.badge
  const number = v.value === undefined ? 'no projection' : v.projected ? `projected ${v.value.toFixed(1)}` : `${v.value.toFixed(2)} points`
  return `${p.name}${injury ? `, ${injury === 'Q' ? 'questionable' : injury}` : ''}, ${matchupLine(p, data, now).text}, ${number}`
}
