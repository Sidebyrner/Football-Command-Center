/**
 * The hub's lineup decisions, pure so the page can answer instantly on the
 * manager's draft: the best lineup the roster allows (the app's own
 * `optimizeLineup`), each slot's options ranked, what a swap does, and what a
 * lineup projects to.
 *
 * Imports stay relative (no `@core` alias), like the rest of the bowl's core.
 */
import { optimizeLineup } from '../LineupOptimizer'
import { POSITIONS, type Position } from '../Position'
import { roundHalfUp } from '../rounding'
import { flexSlot, dedicatedSlot, parseSlots, type Slot, type SlotTemplate } from '../RosterSlots'
import { checkLineup, isLocked, playerKickoff, slotAccepts, slotLabel, type BowlPlayer, type Lineup } from './rules'

/** One player's injury as the server sends it; clear players have none. */
export interface BowlInjury { badge: string; out: boolean }

export interface LineupInputs {
  /** The league's starting slots, in order. */
  slots: readonly string[]
  roster: readonly BowlPlayer[]
  /** The lineup being edited. */
  draft: Lineup
  /** The model's projection by player id; missing for a player it can't place. */
  projections?: Record<string, number>
  injuries?: Record<string, BowlInjury>
  /** Points scored so far this week, by player id. */
  points?: Record<string, number>
  kickoffs: Record<string, number>
  /** The league's clock, not the device's. */
  now: number
}

/** Why a player can't help this week, or undefined if he can. */
export type Unavailable = 'locked' | 'bye' | 'out'

export function unavailable(p: BowlPlayer | undefined, x: Pick<LineupInputs, 'kickoffs' | 'now' | 'injuries'>): Unavailable | undefined {
  if (!p) return undefined
  if (isLocked(p, x.kickoffs, x.now)) return 'locked'
  if (playerKickoff(p, x.kickoffs) === undefined) return 'bye'
  if (x.injuries?.[p.id]?.out) return 'out'
  return undefined
}

/**
 * What a player is expected to add this week: his points once his game has
 * kicked off, his projection before it, and nothing if he's out or on bye.
 * Undefined when he hasn't played and the model has no number for him.
 */
export function expectedPoints(p: BowlPlayer | undefined, x: LineupInputs): number | undefined {
  if (!p) return undefined
  const why = unavailable(p, x)
  if (why === 'locked') return x.points?.[p.id] ?? 0
  if (why === 'bye' || why === 'out') return 0
  return x.projections?.[p.id]
}

/**
 * A lineup's projected total: points banked by players whose games have
 * started, plus projections for the rest. `missing` counts starters the
 * model has no number for, so the page can say the total is partial.
 */
export function projectedTotal(lineup: Lineup, x: LineupInputs): { total: number; missing: number } {
  const byID = new Map(x.roster.map((p) => [p.id, p]))
  let total = 0
  let missing = 0
  for (const id of lineup) {
    if (!id) continue
    const v = expectedPoints(byID.get(id), x)
    if (v === undefined) missing++
    else total += v
  }
  return { total: roundHalfUp(total, 1), missing }
}

// MARK: - The slot template

/**
 * The league's slots as the optimizer reads them, from `parseSlots`, with each
 * slot's eligibility held to the hub's own rule (`slotAccepts`) so a proposed
 * lineup can never fail the server's check.
 */
export function hubTemplate(slots: readonly string[]): SlotTemplate {
  const parsed = parseSlots(slots)
  const aligned = parsed.starters.length === slots.length && parsed.starters.every((s, i) => s.token === slots[i]!.toUpperCase())
  const starters: Slot[] = slots.map((token, i) => {
    const allowed = POSITIONS.filter((p) => slotAccepts(token, [p]))
    const base = aligned ? parsed.starters[i]! : undefined
    const eligible = base ? [...base.eligible].filter((p) => allowed.includes(p)) : allowed
    return base?.dedicated && eligible.length === 1 ? dedicatedSlot(base.dedicated) : flexSlot(token, eligible)
  })
  return { starters, benchCount: parsed.benchCount, unrecognized: parsed.unrecognized }
}

// MARK: - Best lineup

export interface LineupMove {
  slot: number
  /** Who leaves the slot; null when it was empty. */
  outID: string | null
  inID: string
  /** Projected points gained by this one change. */
  delta: number
}

export interface BestLineup {
  lineup: Lineup
  moves: LineupMove[]
  /** Projected points the whole change adds. */
  gain: number
  /** Starters who won't score (out or on bye) with nobody on the bench to cover them. */
  uncovered: { slot: number; id: string; why: 'out' | 'bye' }[]
  /** Players the model has no projection for; left where they are. */
  unranked: string[]
}

/**
 * The best lineup the roster allows from here: locked starters stay, locked
 * bench players can't come in, and nobody out or on bye is started. A starter
 * nobody can replace keeps his slot (and is reported), rather than leaving it
 * empty. The answer always passes `checkLineup`.
 */
export function bestLineup(x: LineupInputs): BestLineup {
  const { slots, roster, draft, kickoffs, now } = x
  const byID = new Map(roster.map((p) => [p.id, p]))
  const locked = new Set(roster.filter((p) => isLocked(p, kickoffs, now)).map((p) => p.id))
  const value = (id: string) => {
    const p = byID.get(id)
    if (!p || locked.has(id)) return x.projections?.[id] ?? (locked.has(id) ? x.points?.[id] : undefined)
    if (unavailable(p, x)) return undefined
    return x.projections?.[id]
  }
  const proposal = optimizeLineup({
    currentStarterIDs: draft.map((id) => id ?? '0'),
    playerIDs: roster.map((p) => p.id),
    template: hubTemplate(slots),
    positions: (id) => byID.get(id)?.positions as Position[] | undefined,
    valueOf: value,
    locked,
  })

  const lineup: Lineup = slots.map((_, i) => proposal.proposedIDs[i] ?? null)
  // A starter the optimizer couldn't value keeps his slot when nobody took it.
  draft.forEach((id, i) => {
    if (id && lineup[i] === null && !lineup.includes(id)) lineup[i] = id
  })

  const pointsOf = (id: string | null) => (id ? expectedPoints(byID.get(id), x) ?? 0 : 0)
  const moves: LineupMove[] = []
  lineup.forEach((id, i) => {
    const before = draft[i] ?? null
    if (!id || id === before) return
    moves.push({ slot: i, outID: before, inID: id, delta: roundHalfUp(pointsOf(id) - pointsOf(before), 1) })
  })

  const uncovered: BestLineup['uncovered'] = []
  lineup.forEach((id, i) => {
    const why = id ? unavailable(byID.get(id), x) : undefined
    if (id && (why === 'out' || why === 'bye')) uncovered.push({ slot: i, id, why })
  })

  const check = checkLineup({ slots, next: lineup, previous: draft, roster, kickoffs, now })
  if (!check.ok) return { lineup: [...draft], moves: [], gain: 0, uncovered, unranked: proposal.unranked }
  return {
    lineup,
    moves: moves.sort((a, b) => b.delta - a.delta),
    gain: roundHalfUp(projectedTotal(lineup, x).total - projectedTotal(draft, x).total, 1),
    uncovered,
    unranked: proposal.unranked.filter((id) => !unavailable(byID.get(id), x)),
  }
}

// MARK: - One slot's options

export interface SlotOption {
  player: BowlPlayer
  /** Projected points for this week; undefined when the model has none. */
  projection?: number
  /** Projected change against the slot's current starter. */
  delta?: number
  /** The slot this player holds now, if he starts somewhere. */
  holds?: number
  /** Why he can't come in, said plainly; undefined if he can. */
  blocked?: string
  /** He can come in, but won't score. */
  warning?: string
}

/**
 * Everyone on the roster for one slot: the players who can come in first,
 * best projection first, each with what he gains or loses against the current
 * starter; then the ones who can't, with the reason. Nobody is hidden.
 */
export function slotOptions(slot: number, x: LineupInputs): SlotOption[] {
  const token = x.slots[slot]!
  const current = x.draft[slot] ?? null
  const byID = new Map(x.roster.map((p) => [p.id, p]))
  const currentPoints = current ? expectedPoints(byID.get(current), x) ?? 0 : 0
  const slotLocked = current !== null && isLocked(byID.get(current), x.kickoffs, x.now)
  const options: SlotOption[] = []
  for (const p of x.roster) {
    if (p.id === current) continue
    const at = x.draft.indexOf(p.id)
    const holds = at >= 0 ? at : undefined
    const why = unavailable(p, x)
    let blocked: string | undefined
    if (!slotAccepts(token, p.positions)) blocked = `Can't play ${slotLabel(token)}`
    else if (slotLocked) blocked = 'This slot is locked: its starter has kicked off'
    else if (why === 'locked') blocked = 'His game has kicked off'
    const projection = x.projections?.[p.id]
    const expected = expectedPoints(p, x)
    options.push({
      player: p,
      projection,
      delta: expected === undefined ? undefined : roundHalfUp(expected - currentPoints, 1),
      holds,
      blocked,
      warning: blocked ? undefined : why === 'bye' ? 'On bye: won’t score' : why === 'out' ? `${x.injuries?.[p.id]?.badge ?? 'Out'}: won’t score` : undefined,
    })
  }
  // Who could come in, then who won't score, then who's locked out, then who can't play the slot at all.
  const rank = (o: SlotOption) => (!slotAccepts(token, o.player.positions) ? 3 : o.blocked ? 2 : o.warning ? 1 : 0)
  return options.sort((a, b) =>
    rank(a) - rank(b)
    || (b.delta ?? -Infinity) - (a.delta ?? -Infinity)
    || (b.projection ?? -Infinity) - (a.projection ?? -Infinity)
    || a.player.name.localeCompare(b.player.name))
}

// MARK: - A swap

export interface Placement {
  lineup: Lineup
  /** A starter who had to go to the bench to make the swap work. */
  benched?: { id: string; from: number }
}

/**
 * Puts `id` in `slot`. If he started elsewhere, the player he displaces takes
 * that slot when he can play it; when he can't, he goes to the bench and the
 * result says so. Nobody is benched quietly.
 */
export function placeInSlot(lineup: Lineup, slot: number, id: string | null, slots: readonly string[], roster: readonly BowlPlayer[]): Placement {
  const next = [...lineup]
  const displaced = next[slot] ?? null
  const from = id ? next.indexOf(id) : -1
  next[slot] = id
  if (from < 0 || from === slot) {
    return { lineup: next }
  }
  const fits = displaced !== null && slotAccepts(slots[from]!, roster.find((p) => p.id === displaced)?.positions ?? [])
  next[from] = fits ? displaced : null
  return displaced !== null && !fits ? { lineup: next, benched: { id: displaced, from: slot } } : { lineup: next }
}

// MARK: - The Toilet Bowl's escape line

export interface EscapeLine {
  /** How far behind you are over the series right now; negative when you lead. */
  trailBy: number
  /** This week's projected totals: yours and theirs. */
  yours: number
  theirs: number
  /** Where the series projects to stand after this leg; positive means you'd still trail. */
  trailAfter: number
}

/**
 * The series as it stands and where this week's projections leave it. The
 * series score already counts this week's points so far; those come out and
 * the projected week (live points plus projections) goes in.
 */
export function escapeLine(args: {
  score: Record<number, number>
  totals: Record<number, number>
  you: number
  them: number
  yours: number
  theirs: number
}): EscapeLine {
  const { score, totals, you, them, yours, theirs } = args
  const banked = (r: number) => (score[r] ?? 0) - (totals[r] ?? 0)
  return {
    trailBy: roundHalfUp((score[them] ?? 0) - (score[you] ?? 0), 2),
    yours,
    theirs,
    trailAfter: roundHalfUp(banked(them) + theirs - (banked(you) + yours), 1),
  }
}

// MARK: - Slot by slot

export type SlotEdge = 'mine' | 'theirs' | 'even' | 'undecided'

export interface PairedSlot {
  slot: number
  mine: string | null
  theirs: string | null
  myValue?: number
  theirValue?: number
  edge: SlotEdge
}

/**
 * Both lineups side by side, slot by slot, with `MatchupModel.pair`'s rules on
 * the hub's numbers (live points once a game starts, projections before): an
 * empty slot loses to anyone who'll play, a player on bye or out is a certain
 * zero, and a slot is even within 0.05.
 */
export function pairSlots(
  mine: { lineup: Lineup; x: LineupInputs },
  theirs: { lineup: Lineup; x: LineupInputs },
): PairedSlot[] {
  const side = (s: { lineup: Lineup; x: LineupInputs }, i: number) => {
    const id = s.lineup[i] ?? null
    const p = id ? s.x.roster.find((r) => r.id === id) : undefined
    const why = unavailable(p, s.x)
    return { id, value: id ? expectedPoints(p, s.x) : undefined, fielded: id !== null && why !== 'bye' && why !== 'out' }
  }
  return mine.x.slots.map((_, i) => {
    const a = side(mine, i)
    const b = side(theirs, i)
    let edge: SlotEdge
    if (a.id === null && b.fielded) edge = 'theirs'
    else if (b.id === null && a.fielded) edge = 'mine'
    else if (a.value !== undefined && b.value !== undefined) edge = Math.abs(a.value - b.value) < 0.05 ? 'even' : a.value > b.value ? 'mine' : 'theirs'
    else edge = 'undecided'
    return { slot: i, mine: a.id, theirs: b.id, myValue: a.value, theirValue: b.value, edge }
  })
}
