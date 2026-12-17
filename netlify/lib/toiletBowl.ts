/**
 * The Toilet Bowl's server: the one place lineups are saved, locks are
 * enforced and the official totals are kept. Netlify runs it as a function
 * (netlify/functions/toilet-bowl.mts, backed by Netlify Blobs); the Vite dev
 * server runs the same handler against a JSON file.
 *
 * Everything else comes from Sleeper on demand: the league, rosters (until
 * they freeze), weekly starters and every rostered player's points.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import {
  bowlStanding, checkLineup, effectiveTotal, firstKickoff, isLocked, lineupFromSleeper, lineupTotal, positionsFromSleeper,
  restrictToRoster, sewerLineMembers, startingSlots, weekKickoffs,
  type BowlPlayer, type BracketMatch, type Lineup, type ScheduleGame,
} from '../../src/core/toiletBowl/rules'
import { placementLabel, sleeperGame, teamsInMatch, titleHolders, weekAwards, type HallEntry } from '../../src/core/toiletBowl/cup'
import { byes, gameKind, seedsFromStandings, weekGames, type GameKind } from '../../src/core/toiletBowl/games'
import { projectWeek, type WeekProjections } from './bowlProjections'
import { BOWL_LEAGUE_ID, CLAIM_PARAM, type AdminAction, type BowlState, type BowlTeam, type BowlWeek, type BowlWeekLineup, type YourCopy } from '../../src/core/toiletBowl/api'
import { scoreSleeperStats } from '../../src/core/SleeperStatScoring'
import { InjuryReportFile } from '../../src/core/InSeasonFiles'
import { blocksStart, evaluateStart, startBadge } from '../../src/core/StartAvailability'
import { detectMoments, mergeMoments, snapshotWeek, GAME_LENGTH_MS, type LiveSnapshot, type Moment } from '../../src/core/toiletBowl/moments'
import { addReaction, isGameID, isReactionKind, reactionsSince, type Reaction, type ReactionRecord } from '../../src/core/toiletBowl/reactions'

// MARK: - Dependencies

/** A JSON key-value store: Netlify Blobs in production, a file in dev. */
export interface BowlStore {
  get<T>(key: string): Promise<T | null>
  set(key: string, value: unknown): Promise<void>
}

export interface BowlEnv {
  /** Signs managers' link tokens. Optional: without it the server makes one and keeps it in the store. */
  secret?: string
  /** Optional: without it the first commissioner sets a password on the page. */
  adminToken?: string
  resendKey?: string
  /** `Toilet Bowl <bowl@example.com>`; Resend needs the domain verified. */
  fromEmail?: string
  /** Origin the sign-in links point at. */
  siteURL: string
  leagueID?: string
  /** Local dev only: sign-in links come back in the response and `?now=` fakes the clock. */
  dev?: boolean
}

export interface BowlDeps {
  store: BowlStore
  env: BowlEnv
  fetch: typeof fetch
  now: () => number
}

// MARK: - Stored records

interface BowlConfig {
  isVoid: boolean
  punishment?: string
  /** The commissioner's stakes line per game, e.g. what the Plunger Bowl loser owes. */
  stakes?: Partial<Record<GameKind, string>>
  emails: Record<number, string>
  /** Bumped to revoke a team's existing links. */
  tokenGen: Record<number, number>
  /** The commissioner has turned reactions off. */
  reactionsOff?: boolean
}

interface FrozenRosters {
  frozenAt: number
  rosters: Record<number, BowlPlayer[]>
}

/** A Sewer Line team's roster, frozen at the first kickoff of the first week the hub runs their lineup. */
interface SewerRoster {
  week: number
  frozenAt: number
  players: BowlPlayer[]
}

/**
 * The hub's own copy of a team's roster, so a manager can keep managing
 * whatever happens to the team in Sleeper. It follows Sleeper (written only
 * when the roster changes) until the team's roster locks: the bowl freeze for
 * the Toilet Bowl teams, a Sewer team's own freeze for the rest. From then on
 * it is the roster the hub uses. If Sleeper ever sends an empty roster, the
 * copy stands in.
 */
interface TeamCopy {
  players: BowlPlayer[]
  savedAt: number
  /** When the manager looked at it and said it's their team. */
  confirmedAt?: number
  /** When the team's roster locked; the copy no longer follows Sleeper. */
  lockedAt?: number
}

/** The last league Sleeper sent, so the hub keeps working when Sleeper doesn't answer. */
interface LeagueSnapshot {
  savedAt: number
  league: League
}

interface SavedLineup {
  lineup: Lineup
  updatedAt: number
}

interface WeekFinal {
  totals: Record<number, number>
  overrides: Record<number, number>
  stampedAt?: number
}

type PlayerMeta = Record<string, { name: string; positions: BowlPlayer['positions']; team?: string; espn?: string }>
/** Bumped when PlayerMeta gains a field, so the stored list is rebuilt once. */
const PLAYER_META_VERSION = 2

/** The server's own secrets, created on first use so the site needs no setup in Netlify. */
interface BowlAuth {
  secret: string
  /** scrypt of the commissioner password, set once from the page. */
  admin?: { salt: string; hash: string }
}

const keys = {
  auth: 'auth',
  config: 'config',
  frozen: 'rosters',
  players: 'players',
  lineup: (week: number, rosterID: number) => `lineup-${week}-${rosterID}`,
  sewerRoster: (rosterID: number) => `sewer-roster-${rosterID}`,
  copy: (rosterID: number) => `team-copy-${rosterID}`,
  league: 'league-snapshot',
  hall: 'hall',
  final: (week: number) => `final-${week}`,
  projections: (week: number) => `projections-${week}`,
  live: (week: number) => `live-${week}`,
  reactions: (gameID: string) => `reactions-${gameID}`,
}

/** Games a light live read can ask about at once. */
const LIVE_GAMES_MAX = 12

/** A live week's last snapshot and the moments found so far. */
interface LiveRecord {
  snapshot: LiveSnapshot
  moments: Moment[]
  /** Each game's score after every change, `[at, ...score in team order]`, for the momentum chart. */
  series: Record<string, number[][]>
}

/** Points kept per game in the momentum series. */
const SERIES_KEPT = 300

/** How long Sleeper's live numbers are cached while a week is being played. */
const LIVE_TTL = 20_000

/** How long a week's projections stand before they're rebuilt; once the week kicks off they're kept as they were. */
const PROJECTION_TTL = 3 * 3600_000

const DEFAULT_CONFIG: BowlConfig = { isVoid: false, emails: {}, tokenGen: {} }

// MARK: - Sleeper reads

const SLEEPER = 'https://api.sleeper.app/v1'
const SCHEDULE = 'https://raw.githubusercontent.com/Sidebyrner/Football-Command-Center/data/schedule-'

/** A short per-instance cache so a burst of page loads costs Sleeper one call. */
const memo = new Map<string, { at: number; data: unknown }>()

/** The league as last written to the store by this instance, so it's written only when it changes. */
let lastSnapshot = ''

/** For tests: forget cached Sleeper responses. */
export const clearBowlCache = () => { memo.clear(); lastSnapshot = '' }

async function getJSON<T>(deps: BowlDeps, url: string, ttlMs = 60_000): Promise<T> {
  const hit = memo.get(url)
  const now = Date.now()
  if (hit && now - hit.at < ttlMs) return hit.data as T
  const res = await deps.fetch(url, { headers: { accept: 'application/json' } })
  if (!res.ok) throw new HttpError(502, `Sleeper answered ${res.status} for ${new URL(url).pathname}`)
  const data = (await res.json()) as T
  memo.set(url, { at: now, data })
  return data
}

interface RawLeague {
  name?: string
  season?: string
  roster_positions?: string[]
  scoring_settings?: Record<string, number>
  settings?: { playoff_week_start?: number }
}
interface RawRoster {
  roster_id: number
  owner_id?: string | null
  players?: string[] | null
  settings?: { wins?: number; losses?: number; ties?: number; fpts?: number; fpts_decimal?: number } | null
}
interface RawUser { user_id: string; display_name?: string; avatar?: string | null; metadata?: { team_name?: string } | null }
interface RawMatchup { roster_id: number; starters?: string[] | null; players?: string[] | null; players_points?: Record<string, number> | null }
interface RawPlayer {
  full_name?: string; first_name?: string; last_name?: string; position?: string; fantasy_positions?: string[] | null; team?: string | null
  injury_status?: string | null
  gsis_id?: string | null
  espn_id?: string | number | null
}

// MARK: - Errors and responses

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

// MARK: - Tokens

function sign(env: BowlEnv, payload: string): string {
  return createHmac('sha256', env.secret!).update(payload).digest('base64url')
}

function teamToken(env: BowlEnv, leagueID: string, rosterID: number, gen: number): string {
  return `${rosterID}.${gen}.${sign(env, `${leagueID}:${rosterID}:${gen}`)}`
}

function verifyTeamToken(env: BowlEnv, leagueID: string, config: BowlConfig, token: string | undefined): number | undefined {
  if (!token) return undefined
  const [r, g, sig] = token.split('.')
  const rosterID = Number(r)
  const gen = Number(g)
  if (!Number.isInteger(rosterID) || !Number.isInteger(gen) || !sig) return undefined
  if ((config.tokenGen[rosterID] ?? 0) !== gen) return undefined
  return safeEqual(sig, sign(env, `${leagueID}:${rosterID}:${gen}`)) ? rosterID : undefined
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function bearer(request: Request): string | undefined {
  const h = request.headers.get('authorization') ?? ''
  return h.startsWith('Bearer ') ? h.slice(7).trim() : undefined
}

const hashPassword = (password: string, salt: string) => scryptSync(password, salt, 32).toString('base64url')

function isAdmin(env: BowlEnv, auth: BowlAuth, request: Request): boolean {
  const token = request.headers.get('x-bowl-admin') ?? undefined
  if (!token) return false
  if (env.adminToken) return safeEqual(token, env.adminToken)
  return Boolean(auth.admin && safeEqual(hashPassword(token, auth.admin.salt), auth.admin.hash))
}

/** The stored secrets, created the first time anything asks. */
async function loadAuth(store: BowlStore): Promise<BowlAuth> {
  const existing = await store.get<BowlAuth>(keys.auth)
  if (existing?.secret) return existing
  await store.set(keys.auth, { secret: randomBytes(32).toString('base64url') } satisfies BowlAuth)
  // Read back, so two first requests racing each other settle on whichever write won.
  return (await store.get<BowlAuth>(keys.auth))!
}

export const MIN_ADMIN_PASSWORD = 8

// MARK: - The league, assembled

interface League {
  leagueID: string
  name: string
  season: number
  slots: string[]
  scoring: Record<string, number>
  firstWeek: number
  weeks: number[]
  bowl: number[]
  bracket: BracketMatch[]
  teams: Record<number, BowlTeam>
  liveRosters: Record<number, string[]>
  currentWeek: number
  /** Regular-season seeds, 1 = best. */
  seeds: Record<number, number>
  /** Playoff rounds in the bracket (weeks of the playoffs). */
  rounds: number
  /** Set when Sleeper didn't answer and this is the last league it sent, saved at this time. */
  staleSince?: number
}

/**
 * The league from Sleeper, or, when Sleeper doesn't answer, the last one it
 * sent. Saved lineups, locks and rosters keep working from that; scores wait
 * for Sleeper.
 */
async function loadLeagueOrLast(deps: BowlDeps): Promise<League> {
  try {
    const league = await loadLeague(deps)
    const s = JSON.stringify(league)
    if (s !== lastSnapshot) {
      lastSnapshot = s
      await deps.store.set(keys.league, { savedAt: deps.now(), league } satisfies LeagueSnapshot).catch(() => { lastSnapshot = '' })
    }
    return league
  } catch (e) {
    const snap = await deps.store.get<LeagueSnapshot>(keys.league).catch(() => null)
    if (!snap?.league) throw e
    console.warn(`Toilet Bowl: Sleeper didn't answer (${e instanceof Error ? e.message : String(e)}); using the league saved at ${new Date(snap.savedAt).toISOString()}.`)
    return { ...snap.league, staleSince: snap.savedAt }
  }
}

async function loadLeague(deps: BowlDeps): Promise<League> {
  const leagueID = deps.env.leagueID ?? BOWL_LEAGUE_ID
  const base = `${SLEEPER}/league/${leagueID}`
  const [league, rosters, users, losers, winners, state] = await Promise.all([
    getJSON<RawLeague>(deps, base, 10 * 60_000),
    getJSON<RawRoster[]>(deps, `${base}/rosters`),
    getJSON<RawUser[]>(deps, `${base}/users`, 10 * 60_000),
    getJSON<BracketMatch[]>(deps, `${base}/losers_bracket`),
    getJSON<BracketMatch[]>(deps, `${base}/winners_bracket`),
    getJSON<{ week?: number }>(deps, `${SLEEPER}/state/nfl`),
  ])
  const firstWeek = league.settings?.playoff_week_start ?? 15
  const weeks = [firstWeek, firstWeek + 1, firstWeek + 2]
  // The bowl is Sleeper's own first-round losers' game; Whack-A-Mole's 7 vs 4 if it's missing.
  const opener = losers.find((m) => m.r === 1 && typeof m.t1 === 'number' && typeof m.t2 === 'number')
  const bowl = opener ? [opener.t1!, opener.t2!] : [7, 4]

  const usersByID = new Map(users.map((u) => [u.user_id, u]))
  const teams: Record<number, BowlTeam> = {}
  const liveRosters: Record<number, string[]> = {}
  for (const r of rosters) {
    const u = r.owner_id ? usersByID.get(r.owner_id) : undefined
    teams[r.roster_id] = {
      rosterID: r.roster_id,
      name: u?.metadata?.team_name || u?.display_name || `Team ${r.roster_id}`,
      owner: u?.display_name,
      avatar: u?.avatar ?? undefined,
    }
    liveRosters[r.roster_id] = r.players ?? []
  }
  const week = state.week ?? firstWeek
  return {
    leagueID,
    name: league.name ?? 'League',
    season: Number(league.season) || new Date(deps.now()).getUTCFullYear(),
    slots: startingSlots(league.roster_positions ?? []),
    scoring: league.scoring_settings ?? {},
    firstWeek,
    weeks,
    bowl,
    bracket: winners,
    teams,
    liveRosters,
    currentWeek: Math.min(Math.max(week, weeks[0]!), weeks[weeks.length - 1]!),
    seeds: seedsFromStandings(rosters.map((r) => ({
      rosterID: r.roster_id,
      wins: r.settings?.wins ?? 0,
      losses: r.settings?.losses ?? 0,
      ties: r.settings?.ties ?? 0,
      points: (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100,
    }))),
    rounds: Math.max(weeks.length, ...winners.map((m) => m.r)),
  }
}

/** Names, positions and teams for every rostered player; Sleeper's full list is fetched only for new faces. */
async function playerMeta(deps: BowlDeps, ids: string[]): Promise<PlayerMeta> {
  const stored = (await deps.store.get<{ at: number; v?: number; players: PlayerMeta }>(keys.players)) ?? { at: 0, players: {} }
  const stale = deps.now() - stored.at > 24 * 3600_000 || stored.v !== PLAYER_META_VERSION
  if (!stale && ids.every((id) => stored.players[id])) return stored.players
  let all: Record<string, RawPlayer>
  try {
    all = await getJSON<Record<string, RawPlayer>>(deps, `${SLEEPER}/players/nfl`, 3600_000)
  } catch {
    // Sleeper's player list didn't come: names already known still serve, new faces show their id.
    return stored.players
  }
  const players: PlayerMeta = { ...stored.players }
  for (const id of ids) {
    const p = all[id]
    if (!p) continue
    const name = p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || id
    const espn = p.espn_id === null || p.espn_id === undefined ? undefined : String(p.espn_id)
    players[id] = { name, positions: positionsFromSleeper([...(p.fantasy_positions ?? []), p.position]), team: p.team ?? undefined, ...(espn ? { espn } : {}) }
  }
  await deps.store.set(keys.players, { at: deps.now(), v: PLAYER_META_VERSION, players })
  return players
}

async function scheduleWeek(deps: BowlDeps, season: number, week: number): Promise<{ kickoffs: Record<string, number>; opponents: Record<string, string> }> {
  try {
    const file = await getJSON<{ byWeek?: Record<string, ScheduleGame[]> }>(deps, `${SCHEDULE}${season}.json`, 3600_000)
    const games = file.byWeek?.[String(week)] ?? []
    return { kickoffs: weekKickoffs(games), opponents: weekOpponents(games) }
  } catch {
    return { kickoffs: {}, opponents: {} }
  }
}

const scheduleKickoffs = async (deps: BowlDeps, season: number, week: number) => (await scheduleWeek(deps, season, week)).kickoffs

/** Each nflverse team's opponent this week; a team that isn't listed is on bye. */
export function weekOpponents(games: readonly ScheduleGame[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const g of games) {
    if (!g.home || !g.away) continue
    out[g.home] = g.away
    out[g.away] = g.home
  }
  return out
}

const INJURY_FILE = 'https://raw.githubusercontent.com/Sidebyrner/Football-Command-Center/data/injuries-'

/**
 * Who can't start, or might not, among these players this week: Sleeper's
 * injury tag, made worse by the official report's designation when that file
 * is published, under the app's own rules. Players who are clear are left out.
 */
async function weekInjuries(deps: BowlDeps, season: number, week: number, ids: readonly string[]): Promise<Record<string, { badge: string; out: boolean }>> {
  if (ids.length === 0) return {}
  const [all, file] = await Promise.all([
    getJSON<Record<string, RawPlayer>>(deps, `${SLEEPER}/players/nfl`, 3600_000).catch(() => ({}) as Record<string, RawPlayer>),
    getJSON<unknown>(deps, `${INJURY_FILE}${season}.json`, 3600_000).catch(() => undefined),
  ])
  let report: ReturnType<InjuryReportFile['reportsByPlayer']> | undefined
  try { report = file ? new InjuryReportFile(file).reportsByPlayer(week) : undefined } catch { report = undefined }
  const out: Record<string, { badge: string; out: boolean }> = {}
  for (const id of new Set(ids)) {
    const p = all[id]
    const gsis = p?.gsis_id?.trim()
    const a = evaluateStart(p?.injury_status ?? undefined, gsis ? report?.get(gsis)?.designation : undefined, false)
    const badge = startBadge(a)
    if (badge) out[id] = { badge, out: blocksStart(a) }
  }
  return out
}

/**
 * Each team's player IDs as the freeze should copy them. Once the first week
 * is under way that's Sleeper's own record of the roster for that week (the
 * matchup's `players`), so a pickup made after kickoff can't sneak in however
 * late the first visit comes. Before then, or if Sleeper has no record, it's
 * the live roster. `failed`: the week's record didn't come, so nothing should
 * be frozen from this read.
 */
async function rosterIDsForFreeze(deps: BowlDeps, league: League, useWeekRecord: boolean): Promise<{ ids: Record<number, string[]>; failed: boolean }> {
  const ids: Record<number, string[]> = { ...league.liveRosters }
  if (!useWeekRecord) return { ids, failed: false }
  let matchups: RawMatchup[]
  try {
    matchups = await getJSON<RawMatchup[]>(deps, `${SLEEPER}/league/${league.leagueID}/matchups/${league.firstWeek}`)
  } catch {
    return { ids, failed: true }
  }
  for (const m of matchups) if (m.players?.length) ids[m.roster_id] = m.players
  return { ids, failed: false }
}

// MARK: - The hub's copy of each team

const sameIDs = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')

async function readCopies(deps: BowlDeps, rosterIDs: readonly number[]): Promise<Record<number, TeamCopy>> {
  const out: Record<number, TeamCopy> = {}
  await Promise.all(rosterIDs.map(async (r) => {
    const c = await deps.store.get<TeamCopy>(keys.copy(r))
    if (c?.players) out[r] = c
  }))
  return out
}

async function saveCopy(deps: BowlDeps, copies: Record<number, TeamCopy>, rosterID: number, next: TeamCopy) {
  copies[rosterID] = next
  await deps.store.set(keys.copy(rosterID), next)
}

/** Where Sleeper sent an empty roster, the hub's copy stands in. */
function withCopies(rosters: Record<number, BowlPlayer[]>, copies: Record<number, TeamCopy>): Record<number, BowlPlayer[]> {
  const out = { ...rosters }
  for (const [r, c] of Object.entries(copies)) if (!out[Number(r)]?.length && c.players.length) out[Number(r)] = c.players
  return out
}

/** At a team's roster lock its copy locks too, as the roster locked (or as it was, if that came empty). */
async function lockCopy(deps: BowlDeps, copies: Record<number, TeamCopy>, rosterID: number, players: BowlPlayer[], at: number) {
  const c = copies[rosterID]
  if (c?.lockedAt) return
  const locked = players.length ? players : c?.players ?? []
  if (!locked.length) return
  await saveCopy(deps, copies, rosterID, { players: locked, savedAt: at, ...(c?.confirmedAt ? { confirmedAt: c.confirmedAt } : {}), lockedAt: at })
}

/** Until a team's roster locks, its copy follows Sleeper; it's written only when the roster changed. */
async function followSleeper(deps: BowlDeps, league: League, copies: Record<number, TeamCopy>, now: number) {
  if (league.staleSince) return
  const changed = Object.entries(league.liveRosters)
    .filter(([r, ids]) => ids.length > 0 && !copies[Number(r)]?.lockedAt && !sameIDs(ids, copies[Number(r)]?.players.map((p) => p.id) ?? []))
  if (changed.length === 0) return
  const rosters = await withMeta(deps, Object.fromEntries(changed))
  await Promise.all(changed.map(([r]) => {
    const c = copies[Number(r)]
    return saveCopy(deps, copies, Number(r), { players: rosters[Number(r)] ?? [], savedAt: now, ...(c?.confirmedAt ? { confirmedAt: c.confirmedAt } : {}) })
  }))
}

async function withMeta(deps: BowlDeps, byRoster: Record<number, string[]>): Promise<Record<number, BowlPlayer[]>> {
  const meta = await playerMeta(deps, Object.values(byRoster).flat())
  const rosters: Record<number, BowlPlayer[]> = {}
  for (const [rid, players] of Object.entries(byRoster)) {
    rosters[Number(rid)] = players.map((id) => ({ id, name: meta[id]?.name ?? id, positions: meta[id]?.positions ?? [], team: meta[id]?.team }))
  }
  return rosters
}

/**
 * Rosters as the bowl uses them: frozen at the first kickoff, live from
 * Sleeper until then, with the hub's copy standing in for any empty one. The
 * freeze waits if Sleeper's week record didn't come or Sleeper isn't answering,
 * so a bad read is never locked in.
 */
async function bowlRosters(deps: BowlDeps, league: League, freezeAt: number | undefined, now: number, copies: Record<number, TeamCopy>): Promise<FrozenRosters | { frozenAt?: undefined; rosters: Record<number, BowlPlayer[]> }> {
  const frozen = await deps.store.get<FrozenRosters>(keys.frozen)
  if (frozen) {
    await Promise.all(league.bowl.map((r) => lockCopy(deps, copies, r, frozen.rosters[r] ?? [], frozen.frozenAt)))
    return { ...frozen, rosters: withCopies(frozen.rosters, copies) }
  }
  const freezing = freezeAt !== undefined && now >= freezeAt
  const { ids, failed } = await rosterIDsForFreeze(deps, league, freezing && !league.staleSince)
  const rosters = withCopies(await withMeta(deps, ids), copies)
  if (freezing && !failed && !league.staleSince) {
    const snapshot: FrozenRosters = { frozenAt: now, rosters }
    await deps.store.set(keys.frozen, snapshot)
    await Promise.all(league.bowl.map((r) => lockCopy(deps, copies, r, rosters[r] ?? [], now)))
    return snapshot
  }
  return { rosters }
}

/**
 * A Sewer Line team's roster for a week the hub runs their lineup. Their
 * Sleeper season isn't over when they're knocked out (pickups still happen
 * through their placement game), so it freezes later than the bowl's: at the
 * first kickoff of the first week the hub runs them, copied from Sleeper's own
 * record of that week. The hub's copy stands in for an empty roster, and the
 * freeze waits while that week's record or Sleeper itself is missing.
 */
async function sewerRoster(deps: BowlDeps, league: League, rosterID: number, week: number, started: boolean, weekRecord: { ids?: string[]; failed: boolean }, now: number, copies: Record<number, TeamCopy>): Promise<BowlPlayer[]> {
  const stored = await deps.store.get<SewerRoster>(keys.sewerRoster(rosterID))
  if (stored?.players?.length) {
    await lockCopy(deps, copies, rosterID, stored.players, stored.frozenAt)
    return stored.players
  }
  const ids = weekRecord.ids?.length ? weekRecord.ids : league.liveRosters[rosterID] ?? []
  let players = ids.length ? (await withMeta(deps, { [rosterID]: ids }))[rosterID] ?? [] : []
  if (players.length === 0) players = copies[rosterID]?.players ?? []
  if (started && players.length > 0 && !weekRecord.failed && !league.staleSince) {
    await deps.store.set(keys.sewerRoster(rosterID), { week, frozenAt: now, players } satisfies SewerRoster)
    await lockCopy(deps, copies, rosterID, players, now)
  }
  return players
}

// MARK: - Building the state

async function buildState(deps: BowlDeps, now: number, viewer: { you?: number; admin: boolean; needsAdminSetup?: boolean }): Promise<{ state: BowlState; league: League; config: BowlConfig; copies: Record<number, TeamCopy> }> {
  const league = await loadLeagueOrLast(deps)
  const config = { ...DEFAULT_CONFIG, ...((await deps.store.get<BowlConfig>(keys.config)) ?? {}) }
  const allTeams = Object.keys(league.teams).map(Number)
  const copies = await readCopies(deps, allTeams)
  const kickoffsByWeek: Record<number, Record<string, number>> = {}
  const opponentsByWeek: Record<number, Record<string, string>> = {}
  await Promise.all(league.weeks.map(async (w) => {
    const s = await scheduleWeek(deps, league.season, w)
    kickoffsByWeek[w] = s.kickoffs
    opponentsByWeek[w] = s.opponents
  }))
  const freezeAt = firstKickoff(kickoffsByWeek[league.firstWeek] ?? {})
  const { rosters, frozenAt } = await bowlRosters(deps, league, freezeAt, now, copies)
  await followSleeper(deps, league, copies, now)

  const weekData: Record<number, BowlWeek> = {}
  let previous: Record<number, Lineup> = {}
  for (const week of league.weeks) {
    const kickoffs = kickoffsByWeek[week] ?? {}
    const started = (firstKickoff(kickoffs) ?? Infinity) <= now
    const inProgress = weekInProgress(kickoffs, now)
    const ttl = inProgress ? LIVE_TTL : undefined
    const hubOpen = week > league.firstWeek
    let matchupsFailed = false
    const matchups = await getJSON<RawMatchup[]>(deps, `${SLEEPER}/league/${league.leagueID}/matchups/${week}`, ttl).catch(() => { matchupsFailed = true; return [] as RawMatchup[] })
    const byRoster = new Map(matchups.map((m) => [m.roster_id, m]))
    const sewer = sewerLineMembers(league.bracket, week, league.firstWeek).filter((r) => !league.bowl.includes(r))
    // Every team with a game this week: the bowl, everyone in a Sleeper
    // bracket game (mirrored), and Sewer teams the hub runs.
    const inBracket = league.bracket.filter((m) => m.r === week - league.firstWeek + 1).flatMap((m) => teamsInMatch(league.bracket, m))
    const playing = [...new Set([...league.bowl, ...inBracket, ...sewer])]

    const lineups: Record<number, BowlWeekLineup> = {}
    const weekRosters: Record<number, BowlPlayer[]> = {}
    const empty = () => league.slots.map(() => null) as Lineup
    for (const rid of playing) {
      const fromSleeper = lineupFromSleeper(byRoster.get(rid)?.starters ?? undefined, league.slots.length)
      // A Sewer team still playing a Sleeper placement game this week: the hub
      // mirrors Sleeper, so the two scores always agree.
      const game = league.bowl.includes(rid) ? undefined : sleeperGame(league.bracket, rid, week, league.firstWeek)
      if (game) {
        const record = byRoster.get(rid)?.players
        const ids = record?.length ? record : league.liveRosters[rid] ?? []
        const players = ids.length ? (await withMeta(deps, { [rid]: ids }))[rid] ?? [] : []
        weekRosters[rid] = players.length ? players : copies[rid]?.players ?? []
        const label = game.p !== undefined && game.p !== null
          ? placementLabel(game.p)
          : gameKind(game, league.rounds) === 'semifinal' ? 'a semifinal' : 'a wild-card game'
        lineups[rid] = { lineup: fromSleeper ?? empty(), source: 'sleeperGame', editable: false, sleeperGame: label }
        continue
      }
      const roster = league.bowl.includes(rid)
        ? rosters[rid] ?? []
        : await sewerRoster(deps, league, rid, week, started, { ids: byRoster.get(rid)?.players ?? undefined, failed: matchupsFailed }, now, copies)
      weekRosters[rid] = roster
      const saved = hubOpen ? await deps.store.get<SavedLineup>(keys.lineup(week, rid)) : null
      const editable = hubOpen
      if (!hubOpen) {
        lineups[rid] = { lineup: fromSleeper ?? empty(), source: fromSleeper ? 'sleeper' : 'none', editable }
      } else if (saved) {
        lineups[rid] = { lineup: saved.lineup, source: 'hub', updatedAt: saved.updatedAt, editable }
      } else if (fromSleeper && fromSleeper.some(Boolean)) {
        lineups[rid] = { lineup: restrictToRoster(fromSleeper, roster), source: 'sleeper', editable }
      } else if (previous[rid]) {
        lineups[rid] = { lineup: restrictToRoster(previous[rid]!, roster), source: 'carried', editable }
      } else {
        lineups[rid] = { lineup: empty(), source: 'none', editable }
      }
    }

    // Week one is Sleeper's game, so its numbers stand. After that the hub
    // keeps score itself: every player in a lineup is scored from his live
    // stat line under the league's own settings (matches Sleeper to the
    // hundredth), so it doesn't matter whether Sleeper still runs a matchup
    // for these teams. Sleeper's number is only the fallback.
    const sleeperPoints: Record<string, number> = {}
    for (const m of matchups) Object.assign(sleeperPoints, m.players_points ?? {})
    // Bench players too, for Bench Blunder.
    const everyone = [...new Set(playing.flatMap((rid) => [
      ...lineups[rid]!.lineup.filter((id): id is string => Boolean(id)),
      ...(weekRosters[rid] ?? []).map((p) => p.id),
    ]))]
    const points: Record<string, number> = hubOpen ? {} : { ...sleeperPoints }
    const toScore = everyone.filter((id) => points[id] === undefined)
    if (started && toScore.length) {
      const stats = await getJSON<Record<string, Record<string, number>>>(deps, `${SLEEPER}/stats/nfl/regular/${league.season}/${week}`, ttl).catch(() => ({}) as Record<string, Record<string, number>>)
      for (const id of toScore) points[id] = stats[id] ? scoreSleeperStats(stats[id]!, league.scoring).points : (sleeperPoints[id] ?? 0)
    }

    const live: Record<number, number> = {}
    for (const rid of playing) live[rid] = lineupTotal(lineups[rid]!.lineup, points)
    const final = await deps.store.get<WeekFinal>(keys.final(week))
    const finalTotals = final?.stampedAt ? final.totals : undefined
    const overrides = final && Object.keys(final.overrides).length ? final.overrides : undefined

    const playerByID = new Map(Object.values(weekRosters).flat().map((p) => [p.id, p]))
    const bowlWeek = week === league.weeks[league.weeks.length - 1]
    // Weekly awards cover the teams on the hub; in Bowl Week that's the whole league.
    const awardTeams = bowlWeek ? playing : playing.filter((r) => league.bowl.includes(r) || sewer.includes(r))
    const awards = started
      ? weekAwards({
          teams: awardTeams,
          bowlWeek,
          slots: league.slots,
          lineups: Object.fromEntries(playing.map((r) => [r, lineups[r]!.lineup])),
          rosters: weekRosters,
          points,
          totals: Object.fromEntries(playing.map((r) => [r, effectiveTotal({ live: live[r], final: finalTotals?.[r], override: overrides?.[r] }) ?? 0])),
          played: (id) => isLocked(playerByID.get(id), kickoffs, now),
        })
      : undefined

    // Injuries matter only while someone can still change a hub lineup: an
    // open week with a game still to kick off.
    const stillToPlay = Object.values(kickoffs).some((k) => k > now)
    const hubRun = playing.filter((r) => lineups[r]!.editable)
    const injuries = hubOpen && !final?.stampedAt && stillToPlay && hubRun.length
      ? await weekInjuries(deps, league.season, week, hubRun.flatMap((r) => (weekRosters[r] ?? []).map((p) => p.id)))
      : undefined
    // A rostered player's team, as the schedule spells it, gives his opponent.
    const opponents = opponentsByWeek[week] ?? {}

    weekData[week] = {
      week, kickoffs, firstKickoff: firstKickoff(kickoffs), hubOpen, points, lineups, rosters: weekRosters, live, sewer,
      inProgress: inProgress && !final?.stampedAt ? true : undefined,
      opponents: Object.keys(opponents).length ? opponents : undefined,
      injuries: injuries && Object.keys(injuries).length ? injuries : undefined,
      final: finalTotals,
      overrides,
      stampedAt: final?.stampedAt,
      awards,
      games: [],
      byes: [],
    }
    previous = Object.fromEntries(Object.entries(lineups).map(([r, l]) => [Number(r), l.lineup]))
  }

  const standing = bowlStanding({
    rosterIDs: league.bowl,
    weeks: league.weeks,
    isVoid: config.isVoid,
    weekTotal: (w, r) => {
      const d = weekData[w]
      return d && effectiveTotal({ live: d.live[r], final: d.final?.[r], override: d.overrides?.[r] })
    },
    isFinal: (w) => Boolean(weekData[w]?.stampedAt),
  })

  // Every game, week by week. The Toilet Bowl's score is its running total.
  const name = (r: number) => league.teams[r]?.name ?? `Team ${r}`
  const totalOf = (w: number, r: number) => {
    const d = weekData[w]
    return d && effectiveTotal({ live: d.live[r], final: d.final?.[r], override: d.overrides?.[r] })
  }
  const lastWeek = league.weeks[league.weeks.length - 1]!
  const stakes = { ...(config.punishment ? { toilet: config.punishment } : {}), ...(config.stakes ?? {}) }
  // Each Toilet Bowl leg on its own, for the weeks that have kicked off.
  const toiletLegs = standing.countedWeeks.flatMap((w) => {
    const d = weekData[w]
    if (!d || !((d.firstKickoff ?? Infinity) <= now || d.stampedAt)) return []
    return [{ week: w, totals: Object.fromEntries(league.bowl.map((r) => [r, totalOf(w, r) ?? 0])), final: Boolean(d.stampedAt) }]
  })
  for (const week of league.weeks) {
    const d = weekData[week]!
    const started = (d.firstKickoff ?? Infinity) <= now || Boolean(d.stampedAt)
    const running: Record<number, number> = {}
    for (const r of league.bowl) {
      running[r] = Math.round(standing.countedWeeks.filter((w) => w <= week).reduce((sum, w) => sum + (totalOf(w, r) ?? 0), 0) * 100) / 100
    }
    const gameTeams = league.bracket.filter((m) => m.r === week - league.firstWeek + 1).flatMap((m) => teamsInMatch(league.bracket, m))
    d.games = weekGames({
      week,
      firstWeek: league.firstWeek,
      rounds: league.rounds,
      leagueName: league.name,
      bracket: league.bracket,
      bowl: league.bowl,
      seeds: league.seeds,
      total: (r) => totalOf(week, r),
      toilet: { score: running, decided: standing.decided, onTheBowl: standing.onTheBowl, countedWeeks: standing.countedWeeks, legs: toiletLegs },
      // Higher seed first, as Sleeper lists its games.
      plungerTeams: week === lastWeek ? d.sewer.filter((r) => !gameTeams.includes(r)).sort((x, y) => (league.seeds[x] ?? 99) - (league.seeds[y] ?? 99)) : [],
      previousTotal: weekData[week - 1] ? (r) => totalOf(week - 1, r) : undefined,
      lineups: Object.fromEntries(Object.entries(d.lineups).map(([r, l]) => [Number(r), l.lineup])),
      slots: league.slots,
      points: d.points,
      started,
      stamped: Boolean(d.stampedAt),
      stakes,
      name,
    })
    d.byes = byes(d.games, allTeams)
  }

  // The week's moments: found while it's being played, kept after.
  await Promise.all(league.weeks.map(async (week) => {
    const d = weekData[week]!
    if (!((d.firstKickoff ?? Infinity) <= now)) return
    const live = await weekMoments(deps, league, d, now).catch((e) => {
      console.warn(`Toilet Bowl: moments for week ${week} failed (${e instanceof Error ? e.message : String(e)}).`)
      return undefined
    })
    d.moments = live?.moments.length ? live.moments : undefined
    d.momentum = live && Object.keys(live.series).length ? live.series : undefined
  }))

  // ESPN ids for every rostered player, so the page can match ESPN's plays.
  const everyID = [...new Set(Object.values(weekData).flatMap((d) => Object.values(d.rosters).flat().map((p) => p.id)))]
  const meta = await playerMeta(deps, everyID).catch(() => ({}) as PlayerMeta)
  const espnIDs: Record<string, string> = {}
  for (const id of everyID) if (meta[id]?.espn) espnIDs[id] = meta[id]!.espn!

  // This season's line in the Hall of Flush follows the results; past
  // seasons stay as they were written. Saved only when it changes.
  const team = (r: number | undefined) => (r === undefined ? undefined : { name: name(r), ...(league.teams[r]?.owner ? { owner: league.teams[r]!.owner } : {}) })
  const finale = weekData[lastWeek]!
  const winnerOf = (kind: GameKind) => finale.games.find((g) => g.kind === kind && g.decided)?.winner
  const entry: HallEntry = { season: league.season }
  const set = <K extends keyof HallEntry>(k: K, v: HallEntry[K] | undefined) => { if (v) entry[k] = v }
  set('champion', team(winnerOf('championship')))
  set('bronze', team(winnerOf('bronze')))
  set('plungerCup', team(winnerOf('plunger')))
  set('flushed', standing.decided ? team(standing.onTheBowl) : undefined)
  set('sewerRat', finale.stampedAt ? team(finale.awards?.sewerRat?.rosterID) : undefined)
  const stored = (await deps.store.get<Record<string, HallEntry>>(keys.hall)) ?? {}
  const seasonKey = String(league.season)
  const next = { ...stored }
  if (Object.keys(entry).length > 1) next[seasonKey] = entry
  else delete next[seasonKey]
  if (JSON.stringify(next[seasonKey] ?? null) !== JSON.stringify(stored[seasonKey] ?? null)) await deps.store.set(keys.hall, next)
  const hall = Object.values(next).sort((a, b) => b.season - a.season)

  const state: BowlState = {
    season: league.season,
    leagueID: league.leagueID,
    leagueName: league.name,
    slots: league.slots,
    now,
    currentWeek: league.currentWeek,
    bowl: league.bowl,
    weeks: league.weeks,
    isVoid: config.isVoid,
    punishment: config.punishment,
    reactionsOff: config.reactionsOff || undefined,
    frozenAt,
    teams: league.teams,
    rosters,
    weekData,
    standing,
    seeds: league.seeds,
    hall,
    badges: titleHolders(hall),
    scoring: league.scoring,
    espnIDs,
    you: viewer.you,
    yourCopy: viewer.you !== undefined ? yourCopy(league, copies, weekData, viewer.you, freezeAt) : undefined,
    sleeperDown: league.staleSince ? { since: league.staleSince } : undefined,
    admin: viewer.admin
      ? { emails: config.emails, copies: Object.fromEntries(Object.entries(copies).map(([r, c]) => [Number(r), { savedAt: c.savedAt, confirmedAt: c.confirmedAt, lockedAt: c.lockedAt, count: c.players.length }])) }
      : undefined,
    needsAdminSetup: viewer.needsAdminSetup || undefined,
  }
  return { state, league, config, copies }
}

/** From the week's first kickoff until its last game should be over. */
function weekInProgress(kickoffs: Record<string, number>, now: number): boolean {
  const all = Object.values(kickoffs)
  return all.length > 0 && now >= Math.min(...all) && now < Math.max(...all) + GAME_LENGTH_MS
}

/**
 * The week's moments. While the week is being played, the games are compared
 * with the last snapshot and anything new is added; the record is written only
 * when it changed. After that the kept moments are only read.
 */
async function weekMoments(deps: BowlDeps, league: League, d: BowlWeek, now: number): Promise<{ moments: Moment[]; series: Record<string, number[][]> }> {
  const stored = await deps.store.get<LiveRecord>(keys.live(d.week))
  if (!d.inProgress) return { moments: stored?.moments ?? [], series: stored?.series ?? {} }
  const projections = await deps.store.get<WeekProjections>(keys.projections(d.week)).catch(() => null)
  const snapshot = snapshotWeek({
    week: d.week, now, games: d.games, points: d.points, kickoffs: d.kickoffs, rosters: d.rosters,
    lineups: Object.fromEntries(Object.entries(d.lineups).map(([r, l]) => [Number(r), l.lineup])),
    projections: projections?.points,
  })
  const playerNames = new Map(Object.values(d.rosters).flat().map((p) => [p.id, p.name]))
  const found = detectMoments(stored?.snapshot, snapshot, {
    team: (r) => league.teams[r]?.name ?? `Team ${r}`,
    player: (id) => playerNames.get(id) ?? id,
  })
  const moments = mergeMoments(stored?.moments ?? [], found)
  const series = { ...(stored?.series ?? {}) }
  for (const g of snapshot.games) {
    const point = [now, ...g.teams.map((r) => g.score[r] ?? 0)]
    const line = series[g.id] ?? []
    const last = line[line.length - 1]
    if (!last || last.slice(1).some((v, i) => v !== point[i + 1])) series[g.id] = [...line, point].slice(-SERIES_KEPT)
  }
  // Written only when a score, a starter's points or a game's state changed.
  const same = stored && JSON.stringify({ ...stored.snapshot, at: 0 }) === JSON.stringify({ ...snapshot, at: 0 })
  if (!same) await deps.store.set(keys.live(d.week), { snapshot, moments, series } satisfies LiveRecord)
  return { moments, series: same ? stored.series : series }
}

/**
 * The signed-in manager's saved team and when it locks: the bowl freeze for a
 * Toilet Bowl team; for anyone else, the first kickoff of the first week the
 * hub runs their lineup (if it ever does).
 */
function yourCopy(league: League, copies: Record<number, TeamCopy>, weekData: Record<number, BowlWeek>, you: number, freezeAt: number | undefined): YourCopy | undefined {
  const c = copies[you]
  if (!c) return undefined
  const hubWeek = league.weeks.find((w) => {
    const l = weekData[w]?.lineups[you]
    return l && l.source !== 'sleeperGame'
  })
  const locksAt = league.bowl.includes(you) ? freezeAt : hubWeek !== undefined ? weekData[hubWeek]?.firstKickoff : undefined
  return {
    players: c.players,
    savedAt: c.savedAt,
    ...(c.confirmedAt ? { confirmedAt: c.confirmedAt } : {}),
    ...(c.lockedAt ? { lockedAt: c.lockedAt } : locksAt !== undefined ? { locksAt } : {}),
    hubRun: league.bowl.includes(you) || hubWeek !== undefined,
  }
}

// MARK: - Email

async function sendLink(deps: BowlDeps, to: string, team: BowlTeam, link: string): Promise<boolean> {
  const { resendKey, fromEmail } = deps.env
  // The page's reply never says whether an email went out, so the function log does.
  if (!resendKey || !fromEmail) {
    console.warn(`Toilet Bowl: sign-in email for roster ${team.rosterID} not sent: ${!resendKey ? 'RESEND_API_KEY' : 'TOILET_BOWL_FROM'} isn't set.`)
    return false
  }
  const text = `Here's your Toilet Bowl link for ${team.name}. Open it on any device to set your lineup:\n\n${link}\n\nKeep it to yourself: anyone with this link can change your lineup.`
  const res = await deps.fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${resendKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: fromEmail,
      to: [to],
      subject: `Your Toilet Bowl link: ${team.name}`,
      text,
      html: `<p>Here's your Toilet Bowl link for <strong>${escapeHTML(team.name)}</strong>. Open it on any device to set your lineup.</p><p><a href="${link}">Set my lineup</a></p><p>Keep it to yourself: anyone with this link can change your lineup.</p>`,
    }),
  })
  if (!res.ok) console.warn(`Toilet Bowl: Resend refused the sign-in email for roster ${team.rosterID}: ${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`)
  return res.ok
}

const escapeHTML = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const linkFor = (env: BowlEnv, token: string) => `${env.siteURL.replace(/\/$/, '')}/tools/toilet-bowl?${CLAIM_PARAM}=${encodeURIComponent(token)}`

// MARK: - Handler

async function body<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T
  } catch {
    throw new HttpError(400, 'Expected a JSON body.')
  }
}

export async function handleBowl(request: Request, given: BowlDeps): Promise<Response> {
  let auth: BowlAuth
  try {
    auth = await loadAuth(given.store)
  } catch {
    return json({ error: 'The Toilet Bowl’s storage is unavailable right now. Try again in a minute.' }, 503)
  }
  const deps: BowlDeps = { ...given, env: { ...given.env, secret: given.env.secret || auth.secret } }
  const needsAdminSetup = !deps.env.adminToken && !auth.admin
  const url = new URL(request.url)
  const op = url.searchParams.get('op') ?? 'state'
  const fakeNow = deps.env.dev ? Number(url.searchParams.get('now')) : NaN
  const now = Number.isFinite(fakeNow) && fakeNow > 0 ? fakeNow : deps.now()
  const leagueID = deps.env.leagueID ?? BOWL_LEAGUE_ID

  try {
    const config = { ...DEFAULT_CONFIG, ...((await deps.store.get<BowlConfig>(keys.config)) ?? {}) }
    const you = verifyTeamToken(deps.env, leagueID, config, bearer(request))
    const admin = isAdmin(deps.env, auth, request)

    // First visit: whoever sets the commissioner password becomes the admin. Once set, this is closed.
    if (op === 'setup' && request.method === 'POST') {
      if (!needsAdminSetup) return json({ error: 'The commissioner password is already set.' }, 409)
      const { password } = await body<{ password?: string }>(request)
      if (typeof password !== 'string' || password.length < MIN_ADMIN_PASSWORD) {
        return json({ error: `Use at least ${MIN_ADMIN_PASSWORD} characters.` }, 400)
      }
      const salt = randomBytes(16).toString('base64url')
      await deps.store.set(keys.auth, { ...auth, admin: { salt, hash: hashPassword(password, salt) } } satisfies BowlAuth)
      return json({ ok: true })
    }

    if (op === 'state' && request.method === 'GET') {
      if (bearer(request) && you === undefined) return json({ error: 'That sign-in link is no longer valid. Ask for a new one.' }, 401)
      const { state } = await buildState(deps, now, { you, admin, needsAdminSetup })
      return json(state)
    }

    if (op === 'projections' && request.method === 'GET') {
      const league = await loadLeagueOrLast(deps)
      const week = Number(url.searchParams.get('week'))
      if (!league.weeks.includes(week)) return json({ error: 'Unknown week.' }, 400)
      const saved = await deps.store.get<WeekProjections>(keys.projections(week))
      const kickoff = firstKickoff(await scheduleKickoffs(deps, league.season, week))
      const started = kickoff !== undefined && now >= kickoff
      // Pregame numbers stay pregame: after kickoff the last ones made before it are kept.
      if (saved && (started || now - saved.computedAt < PROJECTION_TTL)) return json(saved)
      const rosterIDs = Object.keys(league.teams).map(Number)
      const frozen = await deps.store.get<FrozenRosters>(keys.frozen)
      const sewer = await Promise.all(rosterIDs.map((r) => deps.store.get<SewerRoster>(keys.sewerRoster(r))))
      const copies = await readCopies(deps, rosterIDs)
      const alsoIDs = [...new Set([...Object.values(frozen?.rosters ?? {}).flat(), ...sewer.flatMap((s) => s?.players ?? []), ...Object.values(copies).flatMap((c) => c.players)].map((p) => p.id))]
      try {
        const fresh = await projectWeek((u, ttl) => getJSON(deps, u, ttl), { leagueID: league.leagueID, season: league.season, week, now, alsoIDs })
        await deps.store.set(keys.projections(week), fresh)
        return json(fresh)
      } catch (e) {
        // Sleeper didn't answer: older numbers beat none.
        if (saved) return json(saved)
        throw e
      }
    }

    if (op === 'claim' && request.method === 'POST') {
      const { email } = await body<{ email?: string }>(request)
      const clean = (email ?? '').trim().toLowerCase()
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) return json({ error: 'Enter the email the commissioner has for you.' }, 400)
      const match = Object.entries(config.emails).find(([, e]) => e.trim().toLowerCase() === clean)
      // The reply is the same whether or not the email is on the list.
      // Without email set up nothing can be sent to anyone, so say so (it gives nothing away about the list).
      if (!deps.env.resendKey || !deps.env.fromEmail) {
        console.warn('Toilet Bowl: a sign-in email was asked for, but RESEND_API_KEY or TOILET_BOWL_FROM isn’t set.')
        if (!deps.env.dev) return json({ ok: false, message: 'Email sign-in isn’t switched on yet. Ask the commissioner for your link.' })
      }
      const reply: Record<string, unknown> = { ok: true, message: 'If that email is on the list, a sign-in link is on its way.' }
      if (!match) console.info('Toilet Bowl: a sign-in email was asked for an address that isn’t on the commissioner’s list.')
      if (match) {
        const rosterID = Number(match[0])
        const league = await loadLeagueOrLast(deps)
        const link = linkFor(deps.env, teamToken(deps.env, leagueID, rosterID, config.tokenGen[rosterID] ?? 0))
        const sent = await sendLink(deps, clean, league.teams[rosterID] ?? { rosterID, name: `Team ${rosterID}` }, link)
        if (!sent && deps.env.dev) reply.devLink = link
      }
      return json(reply)
    }

    // The manager has looked at the team the hub copied and says it's theirs.
    // `ids` is what they were shown: if Sleeper changed the roster since, they
    // see it again before it's confirmed.
    if (op === 'confirm' && request.method === 'POST') {
      if (you === undefined) return json({ error: 'Sign in with your link to save your team.' }, 401)
      const { ids } = await body<{ ids?: unknown }>(request)
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) return json({ error: 'Expected the player ids you were shown.' }, 400)
      const { state, copies } = await buildState(deps, now, { you, admin })
      const copy = copies[you]
      if (!copy?.players.length) return json({ error: 'There’s no roster to save yet: Sleeper hasn’t sent your team. Try again in a minute.' }, 409)
      if (!sameIDs(ids as string[], copy.players.map((p) => p.id))) {
        return json({ error: 'Your roster changed in Sleeper while you were looking. Check it again, then save.', code: 'changed', yourCopy: state.yourCopy }, 409)
      }
      const confirmedAt = copy.confirmedAt ?? now
      await deps.store.set(keys.copy(you), { ...copy, confirmedAt } satisfies TeamCopy)
      return json({ ok: true, confirmedAt })
    }

    if (op === 'lineup' && request.method === 'PUT') {
      if (you === undefined) return json({ error: 'Sign in with your link to set a lineup.' }, 401)
      const { week, lineup } = await body<{ week?: number; lineup?: Lineup }>(request)
      const { state } = await buildState(deps, now, { you, admin })
      const data = week !== undefined ? state.weekData[week] : undefined
      if (!data || !Array.isArray(lineup)) return json({ error: 'Unknown week.' }, 400)
      if (!data.hubOpen) return json({ error: `Week ${week} runs on Sleeper; set that lineup there.` }, 400)
      if (data.stampedAt) return json({ error: `Week ${week} is final.` }, 409)
      const current = data.lineups[you]
      if (!current) return json({ error: `Your team isn't in the bowl or the Sewer Line in week ${week}.` }, 403)
      if (!current.editable) {
        return json({ error: current.sleeperGame ? `You play ${current.sleeperGame} in Sleeper this week, so set that lineup in Sleeper.` : `Week ${week} runs on Sleeper; set that lineup there.` }, 409)
      }
      const next = lineup.map((id) => (typeof id === 'string' && id ? id : null))
      const check = checkLineup({ slots: state.slots, next, previous: current.lineup, roster: data.rosters[you] ?? state.rosters[you] ?? [], kickoffs: data.kickoffs, now })
      if (!check.ok) return json({ error: check.error }, 409)
      await deps.store.set(keys.lineup(week!, you), { lineup: next, updatedAt: now } satisfies SavedLineup)
      return json({ ok: true })
    }

    // A light read for open pages between full refreshes: new reactions for the
    // games asked about, and the week's new moments. Nothing is rebuilt.
    if (op === 'live' && request.method === 'GET') {
      const week = Number(url.searchParams.get('week'))
      const since = Number(url.searchParams.get('since')) || 0
      const games = (url.searchParams.get('games') ?? '').split(',').filter(isGameID).slice(0, LIVE_GAMES_MAX)
      if (!Number.isInteger(week) || week < 1 || week > 25) return json({ error: 'Unknown week.' }, 400)
      const [record, ...reactionRecords] = await Promise.all([
        deps.store.get<LiveRecord>(keys.live(week)),
        ...games.map((g) => deps.store.get<ReactionRecord>(keys.reactions(g))),
      ])
      const reactions: Record<string, Reaction[]> = {}
      games.forEach((g, i) => {
        const fresh = reactionsSince(reactionRecords[i] as ReactionRecord | null, since)
        if (fresh.length) reactions[g] = fresh
      })
      return json({
        now,
        reactionsOff: config.reactionsOff || undefined,
        reactions,
        moments: (record?.moments ?? []).filter((m) => m.at > since),
      })
    }

    if (op === 'react' && request.method === 'POST') {
      if (you === undefined) return json({ error: 'Sign in with your link to react.' }, 401)
      if (config.reactionsOff) return json({ error: 'The commissioner has turned reactions off.' }, 403)
      const { gameID, kind, target } = await body<{ gameID?: unknown; kind?: unknown; target?: unknown }>(request)
      if (!isGameID(gameID) || !isReactionKind(kind) || typeof target !== 'number') return json({ error: 'Expected a game, one of the preset reactions and a team.' }, 400)
      const league = await loadLeagueOrLast(deps)
      const week = Number(gameID.split('-')[0])
      if (!league.weeks.includes(week) || !league.teams[target]) return json({ error: 'Unknown game.' }, 400)
      const result = addReaction(await deps.store.get<ReactionRecord>(keys.reactions(gameID)), { at: now, rosterID: you, kind, target })
      if (!result.ok) return json({ error: result.error, retryAfter: result.retryAfter }, 429)
      await deps.store.set(keys.reactions(gameID), result.record)
      return json({ ok: true, reaction: result.reaction })
    }

    if (op === 'admin' && request.method === 'POST') {
      if (!admin) return json({ error: 'Admin only.' }, 403)
      const action = await body<AdminAction>(request)
      return json(await runAdmin(deps, now, config, action))
    }

    return json({ error: 'Not found.' }, 404)
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status)
    return json({ error: 'Something went wrong on the server.' }, 500)
  }
}

async function runAdmin(deps: BowlDeps, now: number, config: BowlConfig, a: AdminAction): Promise<Record<string, unknown>> {
  const leagueID = deps.env.leagueID ?? BOWL_LEAGUE_ID
  const save = (c: BowlConfig) => deps.store.set(keys.config, c)
  switch (a.action) {
    case 'setEmails': {
      const emails: Record<number, string> = {}
      for (const [r, e] of Object.entries(a.emails ?? {})) if (typeof e === 'string' && e.trim()) emails[Number(r)] = e.trim()
      await save({ ...config, emails })
      return { ok: true }
    }
    case 'setVoid':
      await save({ ...config, isVoid: Boolean(a.isVoid) })
      return { ok: true }
    case 'setReactions':
      await save({ ...config, reactionsOff: !a.on || undefined })
      return { ok: true }
    case 'setStakes': {
      const text = String(a.text ?? '').slice(0, 280).trim()
      const stakes = { ...(config.stakes ?? {}) }
      if (text) stakes[a.kind] = text
      else delete stakes[a.kind]
      await save({ ...config, stakes })
      return { ok: true }
    }
    case 'setPunishment':
      await save({ ...config, punishment: String(a.punishment ?? '').slice(0, 280) || undefined })
      return { ok: true }
    case 'finalize': {
      const { state } = await buildState(deps, now, { admin: true })
      const data = state.weekData[a.week]
      if (!data) throw new HttpError(400, 'Unknown week.')
      const existing = await deps.store.get<WeekFinal>(keys.final(a.week))
      await deps.store.set(keys.final(a.week), { totals: data.live, overrides: existing?.overrides ?? {}, stampedAt: now } satisfies WeekFinal)
      return { ok: true }
    }
    case 'unfinalize': {
      const existing = await deps.store.get<WeekFinal>(keys.final(a.week))
      await deps.store.set(keys.final(a.week), { totals: {}, overrides: existing?.overrides ?? {} } satisfies WeekFinal)
      return { ok: true }
    }
    case 'override': {
      const existing = (await deps.store.get<WeekFinal>(keys.final(a.week))) ?? { totals: {}, overrides: {} }
      const overrides = { ...existing.overrides }
      if (a.total === null || a.total === undefined || !Number.isFinite(a.total)) delete overrides[a.rosterID]
      else overrides[a.rosterID] = a.total
      await deps.store.set(keys.final(a.week), { ...existing, overrides })
      return { ok: true }
    }
    case 'link':
      return { ok: true, link: linkFor(deps.env, teamToken(deps.env, leagueID, a.rosterID, config.tokenGen[a.rosterID] ?? 0)) }
    case 'revoke':
      await save({ ...config, tokenGen: { ...config.tokenGen, [a.rosterID]: (config.tokenGen[a.rosterID] ?? 0) + 1 } })
      return { ok: true }
    case 'refreeze': {
      const league = await loadLeague(deps)
      const kickoffs = await scheduleKickoffs(deps, league.season, league.firstWeek)
      const begun = (firstKickoff(kickoffs) ?? Infinity) <= now
      const { ids, failed } = await rosterIDsForFreeze(deps, league, begun)
      if (failed) throw new HttpError(502, 'Sleeper didn’t send its week record, so nothing was re-copied. Try again in a minute.')
      const rosterIDs = Object.keys(league.teams).map(Number)
      const copies = await readCopies(deps, rosterIDs)
      const rosters = withCopies(await withMeta(deps, ids), copies)
      await deps.store.set(keys.frozen, { frozenAt: now, rosters } satisfies FrozenRosters)
      // Sewer teams' rosters re-freeze on their own at their next hub week.
      await Promise.all(rosterIDs.map((r) => deps.store.set(keys.sewerRoster(r), null)))
      // Copies keep the manager's confirmation but follow Sleeper again until each team's roster locks again.
      await Promise.all(Object.entries(copies).map(([r, c]) => {
        const { lockedAt: _, ...open } = c
        return c.lockedAt ? deps.store.set(keys.copy(Number(r)), open) : undefined
      }))
      return { ok: true }
    }
    default:
      throw new HttpError(400, 'Unknown admin action.')
  }
}
