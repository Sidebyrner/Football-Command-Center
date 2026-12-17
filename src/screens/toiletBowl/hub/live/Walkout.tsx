/**
 * Before the first kickoff, opening a game plays a six-second walkout once per
 * device: the game's name stamped in, the two teams and their seeds, the
 * stakes, and each lineup's cards flipping in slot by slot. Skip with the
 * button or Escape. Not shown with reduced motion.
 */
import { useEffect, useRef, useState } from 'react'
import type { BowlState, BowlWeek } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import { slotLabel } from '@core/toiletBowl/rules'
import { prefersReducedMotion, seedLabel } from '../shared'
import './field.css'

const LENGTH_MS = 6500

// Decided once per page load, so a second render (or React's strict-mode double call) gives the same answer.
const decided = new Map<string, boolean>()

function firstTime(key: string): boolean {
  const known = decided.get(key)
  if (known !== undefined) return known
  let first = false
  try {
    first = !localStorage.getItem(key)
    if (first) localStorage.setItem(key, '1')
  } catch {
    first = false
  }
  decided.set(key, first)
  return first
}

export function Walkout({ state, data, game }: { state: BowlState; data: BowlWeek; game: BowlGame }) {
  const [a, b] = game.teams
  const key = `fcc.bowl.walkout.${state.season}.${game.id}`
  const [show, setShow] = useState(() => a !== undefined && b !== undefined && !prefersReducedMotion() && firstTime(key))
  const skipRef = useRef<HTMLButtonElement>(null)
  // Leaving the page mid-walkout counts as seen.
  useEffect(() => () => { decided.set(key, false) }, [key])

  const close = () => {
    decided.set(key, false)
    setShow(false)
    document.getElementById('hub-game-title')?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!show) return
    // After the page has focused its title.
    const f = requestAnimationFrame(() => skipRef.current?.focus())
    const t = window.setTimeout(close, LENGTH_MS)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('keydown', onKey)
    return () => { cancelAnimationFrame(f); window.clearTimeout(t); document.removeEventListener('keydown', onKey) }
  }, [show]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!show || a === undefined || b === undefined) return null
  const name = (r: number) => state.teams[r]?.name ?? `Team ${r}`
  const player = (r: number, id: string | null | undefined) =>
    id ? (data.rosters[r] ?? state.rosters[r] ?? []).find((p) => p.id === id)?.name ?? '' : '—'
  const la = data.lineups[a]?.lineup ?? []
  const lb = data.lineups[b]?.lineup ?? []
  const rows = state.slots.map((slot, i) => ({ slot, left: player(a, la[i]), right: player(b, lb[i]) })).slice(0, 12)

  return (
    <div className="hub-walkout" role="dialog" aria-modal="true" aria-label={`${game.name}: ${name(a)} against ${name(b)}`}>
      <button ref={skipRef} type="button" className="hub-wo-skip" onClick={close}>Skip</button>
      <h2 className="hub-wo-title">{game.name}</h2>
      <div className="hub-wo-teams">
        <div className="hub-wo-team"><span className="hub-wo-seed">{seedLabel(state, a)}</span><span className="hub-wo-name">{name(a)}</span></div>
        <span className="hub-wo-v" aria-hidden>v</span>
        <div className="hub-wo-team"><span className="hub-wo-seed">{seedLabel(state, b)}</span><span className="hub-wo-name">{name(b)}</span></div>
      </div>
      {game.stakes && <p className="hub-wo-stakes">{game.stakes}</p>}
      <ul className="hub-wo-cards" aria-label="Starting lineups">
        {rows.map((row, i) => (
          <li key={i} className="hub-wo-card" style={{ ['--i' as string]: i }}>
            <span>{row.left}</span>
            <span>{slotLabel(row.slot)}</span>
            <span>{row.right}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
