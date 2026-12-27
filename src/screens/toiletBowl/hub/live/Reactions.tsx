/**
 * Reactions everyone watching sees. A signed-in manager picks one of six
 * presets (no typed text) and aims it at a side; it flies across the game
 * from the sender's side, or up from the bottom when the sender isn't
 * playing. A plunger sticks to the other side's score for a few seconds.
 * The log under the tray says the same thing in words.
 */
import { useEffect, useRef, useState } from 'react'
import type { BowlState } from '@core/toiletBowl/api'
import type { BowlGame } from '@core/toiletBowl/games'
import { REACTION_FACE, REACTION_KINDS, type ReactionKind } from '@core/toiletBowl/reactions'
import { useLive, type IncomingReaction } from './LiveLayer'
import { prefersReducedMotion } from '../shared'
import './watch.css'

const STICK_MS = 4000

const teamName = (state: BowlState, r: number) => state.teams[r]?.name ?? `Team ${r}`

export function reactionLine(state: BowlState, r: IncomingReaction): string {
  const face = REACTION_FACE[r.kind]
  return `${teamName(state, r.rosterID)}: ${face.label.toLowerCase()} at ${teamName(state, r.target)}`
}

/** The tray: the six presets, and which side they're aimed at. */
export function ReactionTray({ state, game }: { state: BowlState; game: BowlGame }) {
  const { react, reactionsOff, reactions } = useLive()
  const you = state.you
  const playing = you !== undefined && game.teams.includes(you)
  const opponent = playing ? game.teams.find((r) => r !== you) : undefined
  const [aim, setAim] = useState<number>(opponent ?? game.teams[0]!)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  if (you === undefined || game.teams.length !== 2) return null
  if (reactionsOff) return <p className="t-meta muted hub-react-off">The commissioner has turned reactions off.</p>
  const target = opponent ?? aim
  const send = async (kind: ReactionKind) => {
    setBusy(true)
    setError(await react(game.id, kind, target))
    // The server allows one every few seconds; the buttons say so instead of failing.
    window.setTimeout(() => setBusy(false), 3000)
  }
  const mine = reactions.filter((r) => r.gameID === game.id).slice(-4).reverse()
  return (
    <section className="card hub-panel hub-react" aria-labelledby="hub-react-title">
      <div className="hub-react-head">
        <h3 id="hub-react-title" className="hub-h2">React</h3>
        {opponent !== undefined
          ? <p className="t-meta muted">At {teamName(state, opponent)}. Everyone watching sees it.</p>
          : (
            <div className="hub-react-aim" role="group" aria-label="Aim at">
              {game.teams.map((r) => (
                <button key={r} type="button" className="hub-chip-button" aria-pressed={aim === r} onClick={() => setAim(r)}>
                  At {teamName(state, r)}
                </button>
              ))}
            </div>
          )}
      </div>
      <div className="hub-react-tray" role="group" aria-label="Reactions">
        {REACTION_KINDS.map((k) => (
          <button key={k} type="button" className="hub-react-button" disabled={busy} onClick={() => void send(k)}
            aria-label={`${REACTION_FACE[k].label} at ${teamName(state, target)}`} title={REACTION_FACE[k].label}>
            <span aria-hidden>{REACTION_FACE[k].emoji}</span>
          </button>
        ))}
      </div>
      {error && <p className="t-meta hub-react-error" role="status">{error}</p>}
      <ol className="hub-react-log" role="log" aria-label="Recent reactions">
        {mine.map((r) => (
          <li key={r.id} className="t-meta">
            <span aria-hidden>{REACTION_FACE[r.kind].emoji} </span>{reactionLine(state, r)}{r.mine ? ' (you)' : ''}
          </li>
        ))}
      </ol>
    </section>
  )
}

/**
 * Flies each new reaction for this game across the screen, from the sender's
 * side (`[data-side]`) to the target's. Decorative: the log carries the words.
 * `scope` is the element holding the sides.
 */
export function useReactionFlights(gameID: string | undefined, scope: React.RefObject<HTMLElement | null>) {
  const { reactions } = useLive()
  const flown = useRef(0)
  useEffect(() => {
    const fresh = reactions.filter((r) => r.key > flown.current && r.gameID === gameID)
    if (!reactions.length) return
    flown.current = Math.max(flown.current, ...reactions.map((r) => r.key))
    const root = scope.current
    if (!root) return
    // Only what's sent after the page opened arrives at all; a burst flies its last few.
    for (const r of fresh.slice(-6)) fly(root, r)
  }, [reactions, gameID, scope])
}

/** The score of side `r` (or the side itself, if it has no score showing). */
const SCORE = '.hub-side-score, .hub-tv-score'
function scoreRect(root: HTMLElement, r: number): DOMRect | undefined {
  const side = root.querySelector(`[data-side="${r}"]`)
  const score = side?.querySelector(SCORE)
  return score ? digits(score) : side?.getBoundingClientRect()
}

/** The box of the digits themselves: the score's element fills its column. */
function digits(el: Element): DOMRect {
  const range = document.createRange()
  range.selectNodeContents(el)
  const box = range.getBoundingClientRect()
  return box.width ? box : el.getBoundingClientRect()
}

function fly(root: HTMLElement, r: IncomingReaction) {
  const to = scoreRect(root, r.target)
  if (!to) return
  const from = scoreRect(root, r.rosterID)
  const end = { x: to.left + to.width / 2, y: to.top + to.height / 2 }
  const start = from ? { x: from.left + from.width / 2, y: from.top + from.height / 2 } : { x: end.x, y: Math.min(window.innerHeight - 40, end.y + 220) }
  const el = document.createElement('span')
  el.className = 'hub-react-fly'
  el.setAttribute('aria-hidden', 'true')
  el.textContent = REACTION_FACE[r.kind].emoji
  el.style.left = `${end.x}px`
  el.style.top = `${end.y}px`
  document.body.appendChild(el)
  const reduced = prefersReducedMotion()
  const dx = start.x - end.x
  const dy = start.y - end.y
  const anim = reduced
    ? el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 1400 })
    : el.animate([
      { transform: `translate(-50%, -50%) translate(${dx}px, ${dy}px) scale(0.6) rotate(0deg)`, opacity: 0 },
      { transform: `translate(-50%, -50%) translate(${dx * 0.5}px, ${dy * 0.5 - 70}px) scale(1.3) rotate(${r.kind === 'plunger' ? 360 : 20}deg)`, opacity: 1, offset: 0.5 },
      { transform: 'translate(-50%, -50%) scale(1) rotate(0deg)', opacity: 1, offset: 0.85 },
      { transform: `translate(-50%, -50%) translate(0, ${r.kind === 'plunger' ? 0 : -40}px) scale(${r.kind === 'plunger' ? 1 : 0.8})`, opacity: r.kind === 'plunger' ? 1 : 0 },
    ], { duration: 1100, easing: 'cubic-bezier(0.3, 0.7, 0.3, 1)' })
  anim.onfinish = () => {
    el.remove()
    if (r.kind === 'plunger') stick(root, r)
  }
}

/** A plunger stays stuck to the target's score for a few seconds. */
function stick(root: HTMLElement, r: IncomingReaction) {
  const side = root.querySelector<HTMLElement>(`[data-side="${r.target}"]`)
  if (!side) return
  // On the score's top corner, toward the middle of the board.
  const scoreEl = side.querySelector(SCORE)
  const score = scoreEl ? digits(scoreEl) : undefined
  const box = side.getBoundingClientRect()
  const el = document.createElement('span')
  if (score) {
    const inner = score.left + score.width / 2 > box.left + box.width / 2 ? score.left : score.right
    el.style.left = `${inner - box.left}px`
    el.style.top = `${score.top - box.top + score.height * 0.2}px`
  }
  el.className = 'hub-react-stuck'
  el.setAttribute('aria-hidden', 'true')
  el.textContent = REACTION_FACE.plunger.emoji
  side.appendChild(el)
  window.setTimeout(() => el.remove(), STICK_MS)
}
