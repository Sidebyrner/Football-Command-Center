/**
 * The matchup's margin through the week, broadcast style: above the line the
 * first team is ahead, below it the second. Drawn from the server's snapshots,
 * a step each time a score changed. Real margins only: there's no win
 * probability for a fantasy game. Big moments are marked on the line.
 */
import { useMemo, useState } from 'react'
import type { BowlState, BowlWeek } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import type { Moment } from '@core/toiletBowl/moments'
import './field.css'

const W = 600
const H = 150
const PAD = 6

export interface MomentumPoint { at: number; margin: number }

/** The margin (first team minus second) at each stored point. */
export function marginLine(series: number[][] | undefined): MomentumPoint[] {
  return (series ?? []).flatMap((p) => (p.length >= 3 ? [{ at: p[0]!, margin: p[1]! - p[2]! }] : []))
}

/** The margin as it stood at `at`. */
export function marginAt(line: MomentumPoint[], at: number): number {
  let m = line[0]?.margin ?? 0
  for (const p of line) { if (p.at > at) break; m = p.margin }
  return m
}

/** Biggest lead each way and how many times the lead changed hands. */
export function momentumSummary(line: MomentumPoint[]): { maxA: number; maxB: number; changes: number } {
  let maxA = 0
  let maxB = 0
  let changes = 0
  let side = 0
  for (const p of line) {
    maxA = Math.max(maxA, p.margin)
    maxB = Math.max(maxB, -p.margin)
    const s = Math.sign(p.margin)
    if (s && side && s !== side) changes++
    if (s) side = s
  }
  return { maxA, maxB, changes }
}

const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

export function Momentum({ state, data, game }: { state: BowlState; data: BowlWeek; game: BowlGame }) {
  const line = useMemo(() => marginLine(data.momentum?.[game.id]), [data.momentum, game.id])
  const [picked, setPicked] = useState<string>()
  const [a, b] = game.teams
  if (line.length < 2 || a === undefined || b === undefined) return null
  const name = (r: number) => state.teams[r]?.name ?? `Team ${r}`

  const t0 = line[0]!.at
  const t1 = Math.max(line[line.length - 1]!.at, Math.min(state.now, line[line.length - 1]!.at + 60 * 60_000))
  const span = Math.max(1, t1 - t0)
  const top = Math.max(5, ...line.map((p) => Math.abs(p.margin))) * 1.1
  const x = (at: number) => PAD + ((at - t0) / span) * (W - PAD * 2)
  const y = (m: number) => H / 2 - (m / top) * (H / 2 - PAD)

  // A step line: each score holds until the next one.
  let d = `M${x(line[0]!.at)} ${y(line[0]!.margin)}`
  for (let i = 1; i < line.length; i++) d += ` H${x(line[i]!.at)} V${y(line[i]!.margin)}`
  d += ` H${x(t1)}`
  const area = `${d} V${H / 2} H${x(t0)} Z`

  const marks = (data.moments ?? []).filter((m: Moment) => m.gameID === game.id && m.size === 'big' && m.at >= t0 && m.at <= t1)
  const chosen = marks.find((m) => m.id === picked)
  const { maxA, maxB, changes } = momentumSummary(line)
  const now = line[line.length - 1]!.margin
  const summary = [
    maxA > 0 ? `${name(a)} led by as much as ${maxA.toFixed(1)}` : `${name(a)} never led`,
    maxB > 0 ? `${name(b)} by as much as ${maxB.toFixed(1)}` : `${name(b)} never led`,
    changes === 1 ? 'the lead changed hands once' : `the lead changed hands ${changes} times`,
  ].join('; ')

  return (
    <section className="card hub-panel" aria-labelledby="hub-momentum-title">
      <h3 id="hub-momentum-title" className="hub-h2">Momentum</h3>
      <div className="hub-mo-label" aria-hidden><span>{name(a)} ahead</span></div>
      <div className="hub-momentum">
        <svg className="hub-mo-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
          aria-label={`The margin through the week. ${summary}. Now: ${now === 0 ? 'level' : `${name(now > 0 ? a : b)} by ${Math.abs(now).toFixed(1)}`}.`}>
          <defs>
            <clipPath id={`hub-mo-above-${game.id}`}><rect x={0} y={0} width={W} height={H / 2} /></clipPath>
            <clipPath id={`hub-mo-below-${game.id}`}><rect x={0} y={H / 2} width={W} height={H / 2} /></clipPath>
          </defs>
          <path d={area} className="hub-mo-a" clipPath={`url(#hub-mo-above-${game.id})`} />
          <path d={area} className="hub-mo-b" clipPath={`url(#hub-mo-below-${game.id})`} />
          <line x1={0} x2={W} y1={H / 2} y2={H / 2} className="hub-mo-zero" />
          <path d={d} className="hub-mo-line" />
        </svg>
        <div className="hub-mo-marks">
          {marks.map((m) => (
            <button key={m.id} type="button" className="hub-mo-mark" aria-pressed={m.id === picked}
              style={{ left: `${(x(m.at) / W) * 100}%`, top: `${(y(marginAt(line, m.at)) / H) * 100}%` }}
              aria-label={`${time(m.at)}: ${m.title}`} onClick={() => setPicked(m.id === picked ? undefined : m.id)} />
          ))}
        </div>
      </div>
      <div className="hub-mo-label" aria-hidden><span>{name(b)} ahead</span></div>
      <p className="hub-mo-note" aria-live="polite">{chosen ? `${time(chosen.at)} · ${chosen.title}${chosen.detail ? `. ${chosen.detail}` : ''}` : ''}</p>
      <p className="hub-mo-summary">{summary.charAt(0).toUpperCase() + summary.slice(1)}.</p>
    </section>
  )
}
