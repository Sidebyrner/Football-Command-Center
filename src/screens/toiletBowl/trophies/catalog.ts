/**
 * The six trophies, without any 3D: what each one is, what it's played for,
 * who holds it and who's still playing for it. The trophy room reads this
 * straight away; three.js loads only when the stage does.
 */
import type { BowlState } from '@core/toiletBowl/api'
import type { HallEntry, HallTeam } from '@core/toiletBowl/cup'
import type { BowlGame, GameKind } from '@core/toiletBowl/games'

export type TrophyID = 'title' | 'bronze' | 'plunger' | 'flushed' | 'fifth' | 'sewerRat'

export interface Trophy {
  id: TrophyID
  /** The trophy's own name, as engraved. */
  name: string
  /** The game that decides it; the Sewer Rat is Bowl Week's lowest score instead. */
  kind?: GameKind
  /** Its line in the Hall of Flush, when the Hall keeps it. */
  hall?: Exclude<keyof HallEntry, 'season'>
  /** The bowl's material, for the shelf's edge. */
  material: 'gold' | 'bronze' | 'rubber' | 'sewer' | 'slate'
  /** What it looks like, for anyone who can't see the stage. */
  description: string
  /** The plaque's first line. */
  plaque: string
}

export const TROPHIES: readonly Trophy[] = [
  {
    id: 'title',
    name: 'The Title Cup',
    kind: 'championship',
    hall: 'champion',
    material: 'gold',
    plaque: 'Champion',
    description: 'A polished gold cup on a tall stem, with two swept handles that curl out from the bowl and back down to its waist. A raised seam runs around the rim, laced like a football at the front and the back. It stands on a black, stepped plinth with a brass plaque for the champion’s name.',
  },
  {
    id: 'bronze',
    name: 'The Bronze',
    kind: 'bronze',
    hall: 'bronze',
    material: 'bronze',
    plaque: 'Third place',
    description: 'A shorter, wider cup in brushed bronze, with a band of laurel leaves wrapped around its middle. It sits on a low round base of dark stone with a plaque on the front.',
  },
  {
    id: 'plunger',
    name: 'The Plunger Cup',
    kind: 'plunger',
    hall: 'plungerCup',
    material: 'rubber',
    plaque: 'Plunger Cup',
    description: 'A mirror-chrome cup with a red rubber plunger head for a lid and a wooden handle standing straight up out of it. Tap the stage and the rubber squashes. It sits on a short chrome-and-black base with a plaque.',
  },
  {
    id: 'flushed',
    name: 'Flushed',
    kind: 'toilet',
    hall: 'flushed',
    material: 'sewer',
    plaque: 'Flushed',
    description: 'A white porcelain toilet with its lid lifted, on a slab of sewer-green marble. A small gold plunger leans against the bowl. The brass plaque on the front reads “Flushed”, with the name of the team that lost the Toilet Bowl.',
  },
  {
    id: 'fifth',
    name: 'Fifth Place',
    kind: 'fifth',
    material: 'slate',
    plaque: 'Fifth place',
    description: 'A heater-shaped shield cut from dark slate, with a large brushed-steel 5 fixed to its face. It stands upright on a low slate block with a plaque.',
  },
  {
    id: 'sewerRat',
    name: 'The Sewer Rat',
    hall: 'sewerRat',
    material: 'sewer',
    plaque: 'Sewer Rat',
    description: 'A rat cast in dark, green-tinged bronze, crouched on a square iron drain grate with its long tail curled behind it. The grate sits on a concrete block with a plaque. It goes to Bowl Week’s lowest team score.',
  },
]

export const trophyByID = (id: TrophyID) => TROPHIES.find((t) => t.id === id)!

/** Where each trophy's still lives, under the app's base path. */
export const stillURL = (id: TrophyID) => `${import.meta.env.BASE_URL}trophies/${id}.webp`

// MARK: - Where each trophy stands this season

export interface TrophyFacts {
  trophy: Trophy
  /** This season's deciding game, if there is one yet. */
  game?: BowlGame
  /** Whether this season's trophy is won. */
  decided: boolean
  /** This season's winner (the Toilet Bowl's loser; Bowl Week's lowest score), once decided. */
  winner?: HallTeam
  /** Who holds it now: this season's winner, or the newest past one. */
  holder?: { team: HallTeam; season: number }
  /** Still playing for it: team names, or what the bracket is waiting on. */
  contenders: string[]
  /** When it's decided, in a sentence. */
  when: string
  /** Past seasons' winners, newest first (this season left out). */
  past: { season: number; team: HallTeam }[]
}

const teamOf = (state: BowlState, r: number | undefined): HallTeam | undefined => {
  if (r === undefined) return undefined
  const t = state.teams[r]
  if (!t) return undefined
  return t.owner ? { name: t.name, owner: t.owner } : { name: t.name }
}

/** The newest game of a kind: Bowl Week's, or the last week it was played (the Toilet Bowl when the offer is void). */
function gameOf(state: BowlState, kind: GameKind): BowlGame | undefined {
  for (const w of [...state.weeks].reverse()) {
    const g = state.weekData[w]?.games.find((x) => x.kind === kind)
    if (g) return g
  }
  return undefined
}

const kickoffText = (ms: number | undefined, format: (ms: number) => string) => (ms ? `, first kickoff ${format(ms)}` : '')

export function trophyFacts(state: BowlState, id: TrophyID, format: (ms: number) => string): TrophyFacts {
  const trophy = trophyByID(id)
  const lastWeek = state.weeks[state.weeks.length - 1]!
  const finale = state.weekData[lastWeek]
  const past = trophy.hall
    ? state.hall
        .filter((e) => e.season < state.season && e[trophy.hall!])
        .sort((a, b) => b.season - a.season)
        .map((e) => ({ season: e.season, team: e[trophy.hall!]! }))
    : []

  let game: BowlGame | undefined
  let decided = false
  let winner: HallTeam | undefined
  let contenders: string[] = []
  let when: string
  const name = (r: number) => state.teams[r]?.name ?? `Team ${r}`

  if (trophy.kind) {
    game = gameOf(state, trophy.kind)
    decided = Boolean(game?.decided)
    winner = decided ? teamOf(state, trophy.kind === 'toilet' ? game!.loser : game!.winner) : undefined
    contenders = decided || !game ? [] : [...game.teams.map(name), ...game.placeholders]
    const week = game?.week ?? lastWeek
    const kickoff = kickoffText(state.weekData[week]?.firstKickoff, format)
    if (trophy.kind === 'toilet') {
      const legs = game?.leg?.of ?? 1
      when = decided
        ? `Decided in week ${week}${legs > 1 ? `, after all ${legs} legs` : ''}.`
        : legs > 1 ? `Decided after the last of ${legs} legs, week ${week}${kickoff}. The lowest total over all ${legs} weeks gets it.` : `Decided in week ${week}${kickoff}.`
    } else {
      when = decided ? `Decided in week ${week}.` : `Decided in ${week === lastWeek ? `Bowl Week, week ${week}` : `week ${week}`}${kickoff}.`
    }
    if (!game) when = `Played in Bowl Week, week ${lastWeek}. The game appears once Sleeper’s bracket settles.`
  } else {
    // The Sewer Rat: Bowl Week's lowest team score, once the week is stamped.
    decided = Boolean(finale?.stampedAt && finale.awards?.sewerRat)
    winner = decided ? teamOf(state, finale!.awards!.sewerRat!.rosterID) : undefined
    const low = finale?.awards?.sewerRat
    contenders = decided ? [] : low ? [`Every team. Lowest so far: ${name(low.rosterID)}, ${low.total.toFixed(2)}`] : ['Every team in the league']
    when = decided
      ? `Decided when week ${lastWeek} was stamped final.`
      : `Bowl Week’s lowest team score, champions included. Decided when week ${lastWeek} is stamped final, the Tuesday after.`
  }

  const newestPast = past[0]
  const holder = winner ? { team: winner, season: state.season } : newestPast ? { team: newestPast.team, season: newestPast.season } : undefined
  return { trophy, game, decided, winner, holder, contenders, when, past }
}

/** What's engraved on the plaque: the title, the season, and the winner once there is one. */
export function engravingFor(f: TrophyFacts, season: number): string[] {
  return [f.trophy.plaque.toUpperCase(), String(season), f.winner ? f.winner.name : 'To be decided']
}
