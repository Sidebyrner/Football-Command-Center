/**
 * What a play does to a row or a score: an overlay that plays once per event
 * (it remounts with each one), and the points floating up off the number.
 * Decorative: the same news reaches screen readers once, from the live layer.
 */
import { PULSE_FRESH_MS, useRowPulse, useTeamPulse } from './LiveLayer'

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}`

export function RowPulseFx({ id }: { id: string | null }) {
  const p = useRowPulse(id)
  if (!p || Date.now() - p.at > PULSE_FRESH_MS) return null
  const down = p.delta < 0
  return (
    <>
      <span key={`fx${p.key}`} className={`hub-pulse-fx hub-pulse-${p.size}${down ? ' hub-pulse-down' : ''}`} aria-hidden />
      {Math.abs(p.delta) >= 0.05 && (
        <span key={`chip${p.key}`} className={`hub-chip-float hub-chip-${p.size}${down ? ' hub-chip-down' : ''}`} aria-hidden>
          {p.approx ? '≈' : ''}{signed(p.delta)}
        </span>
      )}
    </>
  )
}

export function TeamPulseFx({ rosterID }: { rosterID: number }) {
  const p = useTeamPulse(rosterID)
  if (!p || Date.now() - p.at > PULSE_FRESH_MS) return null
  return (
    <span className="hub-team-fx-clip" aria-hidden>
      <span key={p.key} className={`hub-team-fx hub-team-fx-${p.kind}`} />
    </span>
  )
}
