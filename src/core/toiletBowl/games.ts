/**
 * Every game on the hub, week by week, and what each one is played for.
 *
 * Sleeper's playoff bracket supplies the real games (wild card, semifinals,
 * placement games); the hub adds the Toilet Bowl every week and, in the last
 * week, the Plunger Bowl, so that in Bowl Week all eight teams play a named
 * head-to-head game:
 *
 *   The <League> Bowl  the final (Sleeper)            Champion
 *   The Bronze Bowl    3rd-place game (Sleeper)       Bronze
 *   The Plunger Bowl   round-one losers' rematch (hub) the 🪠 Plunger Cup
 *   The Toilet Bowl    7 vs 4, three-week total (hub)  Flushed
 *
 * Pure: the function builds the inputs from Sleeper and the store.
 */
import { roundHalfUp } from '../rounding'
import { teamsInMatch } from './cup'
import type { BracketMatch, Lineup } from './rules'

export type GameKind = 'wildcard' | 'semifinal' | 'fifth' | 'championship' | 'bronze' | 'plunger' | 'toilet' | 'placement'

export type AchievementID = 'upset' | 'photoFinish' | 'blowout' | 'kickerHero'

export interface Achievement {
  id: AchievementID
  label: string
  detail: string
  /** The team it's about. */
  rosterID?: number
  /** True until the game is decided: "so far". */
  provisional: boolean
}

export interface BowlGame {
  id: string
  week: number
  kind: GameKind
  name: string
  /** Who the game is between; fewer than two until the bracket settles. */
  teams: number[]
  /** What each missing team will be, e.g. "Winner of A vs B (week 15 wild card)". */
  placeholders: string[]
  /** Where lineups are set. */
  where: 'sleeper' | 'hub'
  /** What the winner takes, for the Hall and the badge (Toilet Bowl: what the loser gets). */
  title?: string
  /** The commissioner's stakes text. */
  stakes?: string
  /** This week's starters' totals. */
  totals: Record<number, number>
  /** The score that decides it: the week's totals, or the Toilet Bowl's running total. */
  score: Record<number, number>
  leader?: number
  winner?: number
  loser?: number
  decided: boolean
  achievements: Achievement[]
  /** The games that send teams here: a winner, a loser, or both (the Plunger Bowl's rematch). */
  feeds?: { gameID: string; result: 'winner' | 'loser' | 'both' }[]
  /** The Plunger Bowl's rematch: how their week-before game went. */
  previous?: { week: number; totals: Record<number, number>; winner?: number }
  /** The Toilet Bowl before its last leg is final: who's on the bowl and by how much. */
  escape?: { rosterID: number; behindBy: number; legsLeft: number }
  /** Toilet Bowl: which leg of how many. */
  leg?: { of: number; index: number }
  /** Toilet Bowl: each leg played so far, up to this week, with its own winner once it's final. */
  legs?: ToiletLeg[]
}

// MARK: - Seeds

export interface StandingsRow { rosterID: number; wins: number; losses: number; ties: number; points: number }

/** Regular-season seeds, 1 = best: wins, then points for. Matches Sleeper's seeding. */
export function seedsFromStandings(rows: readonly StandingsRow[]): Record<number, number> {
  const sorted = [...rows].sort((a, b) => b.wins - a.wins || b.ties - a.ties || b.points - a.points || a.rosterID - b.rosterID)
  return Object.fromEntries(sorted.map((r, i) => [r.rosterID, i + 1]))
}

// MARK: - Naming

export function gameKind(m: BracketMatch, rounds: number): GameKind {
  if (m.p === 1) return 'championship'
  if (m.p === 3) return 'bronze'
  if (m.p === 5) return 'fifth'
  if (m.p !== undefined && m.p !== null) return 'placement'
  return m.r === rounds - 1 ? 'semifinal' : 'wildcard'
}

export function gameName(kind: GameKind, leagueName: string, p?: number | null): string {
  switch (kind) {
    case 'championship': return `The ${leagueName} Bowl`
    case 'bronze': return 'The Bronze Bowl'
    case 'plunger': return 'The Plunger Bowl'
    case 'toilet': return 'The Toilet Bowl'
    case 'semifinal': return 'Semifinal'
    case 'wildcard': return 'Wild Card'
    case 'fifth': return '5th-Place Game'
    default: return `${p ?? ''}th-Place Game`
  }
}

const TITLES: Partial<Record<GameKind, string>> = {
  championship: 'Champion',
  bronze: 'Bronze',
  plunger: 'Plunger Cup',
  toilet: 'Flushed',
}

// MARK: - Achievements

const ACH = {
  upset: 'Upset',
  photoFinish: 'Photo Finish',
  blowout: 'Blowout',
  kickerHero: 'Kicker Hero',
} as const

export const PHOTO_FINISH = 2
export const BLOWOUT = 40

const fmt = (n: number) => n.toFixed(2)

/**
 * What a two-team game has earned so far. Before the game is decided they're
 * provisional ("so far"); a game that hasn't started earns nothing.
 */
export function gameAchievements(args: {
  teams: readonly number[]
  score: Record<number, number>
  seeds: Record<number, number>
  /** The kicker's points for a team, if it started one. */
  kickerPoints: (rosterID: number) => number | undefined
  started: boolean
  decided: boolean
  name: (rosterID: number) => string
}): Achievement[] {
  const [a, b] = args.teams
  if (!args.started || a === undefined || b === undefined) return []
  const sa = args.score[a] ?? 0
  const sb = args.score[b] ?? 0
  if (sa === sb) return []
  const [lead, trail] = sa > sb ? [a, b] : [b, a]
  const margin = roundHalfUp(Math.abs(sa - sb), 2)
  const provisional = !args.decided
  const out: Achievement[] = []
  const ls = args.seeds[lead]
  const ts = args.seeds[trail]
  if (ls !== undefined && ts !== undefined && ls > ts) {
    out.push({ id: 'upset', label: ACH.upset, rosterID: lead, provisional, detail: `No. ${ls} seed ${provisional ? 'leads' : 'beat'} No. ${ts} ${args.name(trail)}` })
  }
  if (margin < PHOTO_FINISH) {
    out.push({ id: 'photoFinish', label: ACH.photoFinish, rosterID: lead, provisional, detail: `${provisional ? 'Separated' : 'Decided'} by ${fmt(margin)}` })
  }
  if (margin >= BLOWOUT) {
    out.push({ id: 'blowout', label: ACH.blowout, rosterID: lead, provisional, detail: `${provisional ? 'Up' : 'Won'} by ${fmt(margin)}` })
  }
  const k = args.kickerPoints(lead)
  if (k !== undefined && k > margin) {
    out.push({ id: 'kickerHero', label: ACH.kickerHero, rosterID: lead, provisional, detail: `Kicker scored ${fmt(k)}, more than the ${fmt(margin)} margin` })
  }
  return out
}

// MARK: - Building a week's games

/** One week of the Toilet Bowl series, scored on its own. */
export interface ToiletLeg {
  week: number
  totals: Record<number, number>
  /** The higher score that week, once the week is stamped; none on a tie. */
  winner?: number
  /** Who's ahead while the week is still being played. */
  leader?: number
  margin: number
  final: boolean
}

export interface WeekGamesInput {
  week: number
  firstWeek: number
  /** Number of playoff weeks (the bracket's rounds). */
  rounds: number
  leagueName: string
  bracket: readonly BracketMatch[]
  bowl: readonly number[]
  seeds: Record<number, number>
  /** Effective total (override, stamp, live) for a team this week. */
  total: (rosterID: number) => number | undefined
  /** The Toilet Bowl's running totals through this week, and the standing's verdict. */
  toilet: {
    score: Record<number, number>
    decided: boolean
    onTheBowl?: number
    countedWeeks: readonly number[]
    /** Each counted week's own totals, for the legs that have kicked off. */
    legs?: readonly { week: number; totals: Record<number, number>; final: boolean }[]
  }
  /** Round-one losers with no Sleeper game this week (last week only: the Plunger Bowl). */
  plungerTeams: readonly number[]
  /** Last week's totals, for the Plunger Bowl rematch. */
  previousTotal?: (rosterID: number) => number | undefined
  lineups: Record<number, Lineup>
  slots: readonly string[]
  points: Record<string, number>
  started: boolean
  stamped: boolean
  stakes: Partial<Record<GameKind, string>>
  name: (rosterID: number) => string
}

function kickerPoints(slots: readonly string[], lineup: Lineup | undefined, points: Record<string, number>): number | undefined {
  if (!lineup) return undefined
  const ids = slots.map((s, i) => (s === 'K' ? lineup[i] : null)).filter((id): id is string => Boolean(id))
  return ids.length ? roundHalfUp(ids.reduce((s, id) => s + (points[id] ?? 0), 0), 2) : undefined
}

function finish(game: Omit<BowlGame, 'leader' | 'winner' | 'loser' | 'achievements'>, input: WeekGamesInput, decidedWinner?: number): BowlGame {
  const [a, b] = game.teams
  let leader: number | undefined
  if (input.started && a !== undefined && b !== undefined && (game.score[a] ?? 0) !== (game.score[b] ?? 0)) {
    leader = (game.score[a] ?? 0) > (game.score[b] ?? 0) ? a : b
  }
  const winner = game.decided ? decidedWinner ?? leader : undefined
  const loser = winner !== undefined ? game.teams.find((t) => t !== winner) : undefined
  const achievements = gameAchievements({
    teams: game.teams,
    score: game.kind === 'toilet' ? game.totals : game.score,
    seeds: input.seeds,
    kickerPoints: (r) => kickerPoints(input.slots, input.lineups[r], input.points),
    started: input.started,
    decided: game.decided,
    name: input.name,
  })
  return { ...game, leader, winner, loser, achievements }
}

export function weekGames(input: WeekGamesInput): BowlGame[] {
  const round = input.week - input.firstWeek + 1
  const lastWeek = input.week === input.firstWeek + input.rounds - 1
  const games: BowlGame[] = []
  const weekTotals = (teams: readonly number[]) =>
    Object.fromEntries(teams.map((r) => [r, input.total(r) ?? 0])) as Record<number, number>

  for (const m of input.bracket.filter((x) => x.r === round).sort((x, y) => (x.p ?? 0) - (y.p ?? 0) || x.m - y.m)) {
    const kind = gameKind(m, input.rounds)
    const teams = teamsInMatch(input.bracket, m)
    const placeholders: string[] = []
    for (const from of [m.t1_from, m.t2_from]) {
      if (!from) continue
      const src = input.bracket.find((x) => x.m === (from.w ?? from.l))
      if (!src) continue
      const resolved = from.w !== undefined ? src.w : src.l
      if (typeof resolved === 'number') continue
      placeholders.push(spotNote(input, src, from.w !== undefined ? 'Winner' : 'Loser'))
    }
    const feeds = [m.t1_from, m.t2_from].flatMap((from) => {
      const src = from && input.bracket.find((x) => x.m === (from.w ?? from.l))
      return src ? [{ gameID: matchID(input, src), result: from!.w !== undefined ? 'winner' as const : 'loser' as const }] : []
    })
    const totals = weekTotals(teams)
    // Sleeper's own result decides its games; the Tuesday stamp is the fallback.
    const sleeperWinner = typeof m.w === 'number' ? m.w : undefined
    const decided = sleeperWinner !== undefined || (input.stamped && teams.length === 2)
    games.push(finish({
      id: matchID(input, m),
      week: input.week,
      kind,
      name: gameName(kind, input.leagueName, m.p),
      feeds,
      teams,
      placeholders,
      where: 'sleeper',
      title: TITLES[kind],
      stakes: input.stakes[kind],
      totals,
      score: totals,
      decided,
    }, input, sleeperWinner))
  }

  // The Plunger Bowl: the round-one losers' rematch. Before round one is
  // played, say who it's waiting on.
  const roundOneLosses = input.bracket.filter((x) => x.r === 1 && (x.p === undefined || x.p === null))
  if (lastWeek && input.rounds >= 3 && (input.plungerTeams.length === 2 || roundOneLosses.length === 2)) {
    const teams = input.plungerTeams.length === 2
      ? [...input.plungerTeams]
      : roundOneLosses.map((x) => x.l).filter((t): t is number => typeof t === 'number')
    const waiting = input.plungerTeams.length === 2 ? [] : roundOneLosses.filter((x) => typeof x.l !== 'number').map((x) => spotNote(input, x, 'Loser'))
    const totals = weekTotals(teams)
    const prev = input.previousTotal
    const previous = prev && teams.length === 2
      ? (() => {
          const t = Object.fromEntries(teams.map((r) => [r, prev(r) ?? 0])) as Record<number, number>
          const [a, b] = teams as [number, number]
          return { week: input.week - 1, totals: t, winner: t[a] === t[b] ? undefined : t[a]! > t[b]! ? a : b }
        })()
      : undefined
    games.push(finish({
      id: `${input.week}-plunger`,
      week: input.week,
      kind: 'plunger',
      name: gameName('plunger', input.leagueName),
      // The rematch of last week's 5th-place game, or the round-one losers before it exists.
      feeds: (() => {
        const fifth = input.bracket.find((x) => x.r === input.rounds - 1 && x.p === 5)
        return fifth
          ? [{ gameID: matchID(input, fifth), result: 'both' as const }]
          : roundOneLosses.map((x) => ({ gameID: matchID(input, x), result: 'loser' as const }))
      })(),
      teams,
      placeholders: waiting,
      where: 'hub',
      title: TITLES.plunger,
      stakes: input.stakes.plunger,
      totals,
      score: totals,
      decided: input.stamped && teams.length === 2,
      previous,
    }, input))
  }

  // The Toilet Bowl, every week it counts (just the first when the offer is
  // void): the running total decides it.
  const bowl = [...input.bowl]
  const legs = input.toilet.countedWeeks
  const legIndex = legs.indexOf(input.week)
  if (legIndex < 0) return games
  const isLastLeg = legIndex === legs.length - 1
  const toiletDecided = isLastLeg && input.toilet.decided
  const score = Object.fromEntries(bowl.map((r) => [r, input.toilet.score[r] ?? 0])) as Record<number, number>
  const sorted = [...bowl].sort((x, y) => (score[x] ?? 0) - (score[y] ?? 0))
  const trailing = sorted[0]
  const behindBy = trailing !== undefined && sorted[1] !== undefined ? roundHalfUp((score[sorted[1]] ?? 0) - (score[trailing] ?? 0), 2) : 0
  const toilet = finish({
    id: `${input.week}-toilet`,
    week: input.week,
    kind: 'toilet',
    name: gameName('toilet', input.leagueName),
    teams: bowl,
    placeholders: [],
    where: input.week === input.firstWeek ? 'sleeper' : 'hub',
    title: TITLES.toilet,
    stakes: input.stakes.toilet,
    totals: weekTotals(bowl),
    score,
    decided: toiletDecided,
    leg: { of: legs.length, index: legIndex + 1 },
    legs: toiletLegs(input, bowl),
    escape: !toiletDecided && behindBy > 0 && trailing !== undefined
      ? { rosterID: trailing, behindBy, legsLeft: legs.length - legIndex - (input.started ? 1 : 0) }
      : undefined,
  }, input)
  // The Toilet Bowl's "winner" escapes; its title goes to the loser.
  if (toilet.decided) {
    toilet.loser = input.toilet.onTheBowl
    toilet.winner = bowl.find((r) => r !== input.toilet.onTheBowl)
  } else {
    toilet.winner = undefined
    toilet.loser = undefined
  }
  games.push(toilet)
  return games
}

/** The series so far, leg by leg, up to and including this week. */
function toiletLegs(input: WeekGamesInput, bowl: readonly number[]): ToiletLeg[] {
  return (input.toilet.legs ?? [])
    .filter((l) => l.week <= input.week && input.toilet.countedWeeks.includes(l.week))
    .sort((a, b) => a.week - b.week)
    .map((l) => {
      const [x, y] = bowl
      const tx = l.totals[x!] ?? 0, ty = l.totals[y!] ?? 0
      const ahead = tx === ty ? undefined : tx > ty ? x : y
      return {
        week: l.week,
        totals: Object.fromEntries(bowl.map((r) => [r, l.totals[r] ?? 0])),
        margin: roundHalfUp(Math.abs(tx - ty), 2),
        final: l.final,
        ...(ahead === undefined ? {} : l.final ? { winner: ahead } : { leader: ahead }),
      }
    })
}

/** A bracket game's ID, the same in every week's list. */
function matchID(input: WeekGamesInput, m: BracketMatch): string {
  return `${input.firstWeek + m.r - 1}-${gameKind(m, input.rounds)}-${m.m}`
}

/**
 * Who takes an open spot, game first and then when it's played:
 * "Winner of A vs B (week 15 wild card)", or "Loser of A’s semifinal (week 16)"
 * while one side of that game is still to be decided.
 */
function spotNote(input: WeekGamesInput, m: BracketMatch, result: 'Winner' | 'Loser'): string {
  const known = teamsInMatch(input.bracket, m)
  const week = input.firstWeek + m.r - 1
  const label = gameName(gameKind(m, input.rounds), input.leagueName, m.p).replace(/^The /, '').toLowerCase()
  if (known.length === 2) return `${result} of ${known.map(input.name).join(' vs ')} (week ${week} ${label})`
  if (known.length === 1) return `${result} of ${input.name(known[0]!)}’s ${label} (week ${week})`
  return `${result} of the other ${label} (week ${week})`
}

/** Teams with no game this week (week-one byes); none while any game is still waiting on a result. */
export function byes(games: readonly BowlGame[], allTeams: readonly number[]): number[] {
  if (games.some((g) => g.placeholders.length > 0)) return []
  const playing = new Set(games.flatMap((g) => g.teams))
  return allTeams.filter((r) => !playing.has(r))
}
