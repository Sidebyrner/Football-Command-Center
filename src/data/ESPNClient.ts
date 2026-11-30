/**
 * Client for ESPN's fantasy football API — a port of FCData `ESPNClient`.
 *
 * Unofficial, undocumented, read-only. Public leagues answer the browser
 * directly (ESPN's API is CORS-open). Private leagues need the user's cookies,
 * and a page cannot set a `Cookie` header, so those requests go through the
 * site's own proxy (`netlify/functions/espn.mjs`), which forwards the two
 * cookie values it is handed and nothing else. Either way the credentials are
 * sent to one place, never logged, and every response decodes leniently.
 */
import { cookieHeader, type ESPNCredentials } from './espnCredentials'
import { DataLayerError } from './errors'
import { decodeESPNLeague, type ESPNLeague } from './espnModels'
import { asArray, asObject, compact, int, isObject, lossyNumber, num, str } from './decode'
import { POSITIONS as ESPN_POSITIONS, PRO_TEAMS } from './ESPNTranslator'
import { FetchTransport, isOK, type HTTPResponse, type HTTPTransport } from './transport'

export const ESPN_BASE_URL = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl'
/** The site's proxy, relative to its origin. */
export const ESPN_PROXY_PATH = '/.netlify/functions/espn'

/** The request headers the proxy reads the cookies from. */
export const ESPN_PROXY_HEADERS = { s2: 'x-espn-s2', swid: 'x-espn-swid' } as const

export interface ESPNClientOptions {
  credentials?: ESPNCredentials
  /** ESPN itself, for public leagues (and tests). */
  baseURL?: string
  /** Where private-league requests go. `undefined` sends the cookies straight to ESPN (tests only). */
  proxyURL?: string
  transport?: HTTPTransport
  retries?: number
}

export class ESPNClient {
  private readonly credentials?: ESPNCredentials
  private readonly baseURL: string
  private readonly proxyURL?: string
  private readonly transport: HTTPTransport
  private readonly retries: number

  constructor(options: ESPNClientOptions = {}) {
    this.credentials = options.credentials
    this.baseURL = options.baseURL ?? ESPN_BASE_URL
    this.proxyURL = options.proxyURL
    this.transport = options.transport ?? new FetchTransport()
    this.retries = options.retries ?? 1
  }

  get isSignedIn(): boolean { return this.credentials !== undefined }

  // MARK: - Endpoints

  /** Settings, members and teams — and the cheapest way to learn whether the cookies still work. */
  league(id: string, season: number): Promise<ESPNLeague> {
    return this.get(id, season, 'view=mSettings&view=mTeam')
  }

  /** Every team with its full roster. */
  rosters(id: string, season: number): Promise<ESPNLeague> {
    return this.get(id, season, 'view=mRoster&view=mTeam')
  }

  /** One week's matchups with each side's lineup and per-player points. */
  matchups(id: string, season: number, week: number): Promise<ESPNLeague> {
    return this.get(id, season, `view=mMatchupScore&view=mBoxscore&view=mTeam&scoringPeriodId=${week}`)
  }

  /**
   * Every player's ESPN projection for one week, from the public
   * `leaguedefaults/3` (PPR) player pool — no league or cookies needed.
   * Rows keep ESPN's raw stat map so they can be rescored under any scoring.
   */
  async espnProjections(season: number, week: number, limit = 3000): Promise<ESPNProjectionRow[]> {
    const path = `/seasons/${season}/segments/0/leaguedefaults/3?scoringPeriodId=${week}&view=kona_player_info`
    const filter = {
      players: {
        limit,
        sortPercOwned: { sortPriority: 1, sortAsc: false },
        // Trims each player's stats to this week (projected + actual) — ~9 MB for ~1,100 players
        // instead of every period of two seasons.
        filterStatsForCurrentSeasonScoringPeriodId: { value: [week] },
      },
    }
    const response = await this.send(path, { 'x-fantasy-filter': JSON.stringify(filter) })
    try {
      return decodeESPNProjections(JSON.parse(response.body), season, week)
    } catch (error) {
      throw new DataLayerError({ kind: 'undecodable', path: path.split('?')[0]!, underlying: String((error as Error).message ?? error) })
    }
  }

  // MARK: - Plumbing

  private async get(id: string, season: number, query: string): Promise<ESPNLeague> {
    const path = `/seasons/${season}/segments/0/leagues/${encodeURIComponent(id)}?${query}`
    const response = await this.send(path)
    try {
      return decodeESPNLeague(JSON.parse(response.body))
    } catch (error) {
      throw new DataLayerError({ kind: 'undecodable', path, underlying: String((error as Error).message ?? error) })
    }
  }

  private async send(path: string, extraHeaders: Record<string, string> = {}): Promise<HTTPResponse> {
    const reported = path.split('?')[0]!
    const headers: Record<string, string> = { accept: 'application/json', ...extraHeaders }
    let url: string
    if (this.credentials && this.proxyURL !== undefined) {
      // The proxy adds the Cookie header; the page only names the values.
      url = `${this.proxyURL}?path=${encodeURIComponent(path)}`
      headers[ESPN_PROXY_HEADERS.s2] = this.credentials.espnS2
      headers[ESPN_PROXY_HEADERS.swid] = this.credentials.swid
    } else {
      url = this.baseURL + path
      if (this.credentials) headers.cookie = cookieHeader(this.credentials)
    }

    let lastError: unknown = new DataLayerError({ kind: 'badURL', path: reported })
    for (let attempt = 0; attempt <= Math.max(0, this.retries); attempt++) {
      try {
        const response = await this.transport.send({ url, headers })
        // Report the path only — never the request, whose headers are the secret.
        if (response.status === 401 || response.status === 403) {
          throw new DataLayerError({ kind: 'unauthorized', path: reported })
        }
        if (!isOK(response)) throw new DataLayerError({ kind: 'httpStatus', status: response.status, path: reported })
        return response
      } catch (error) {
        lastError = error
        if (error instanceof DataLayerError) {
          if (error.detail.kind === 'unauthorized') throw error
          const status = error.status
          if (status !== undefined && status >= 400 && status < 500) throw error
        }
        if (attempt >= this.retries) throw error
      }
    }
    throw lastError
  }
}

// MARK: - Weekly projections

/** One player's single-week ESPN projection. */
export interface ESPNProjectionRow {
  /** ESPN's player id as a string; team defenses are negative (`-16000 - proTeamId`). */
  espnId: string
  /**
   * Set only where it is certain without the crosswalk: a team defense's
   * Sleeper id is its abbreviation. Everyone else is joined through
   * `player-ids.json` (`sleeperIDsByESPN`) by whoever reads the rows.
   */
  sleeperId?: string
  name?: string
  /** Sleeper position code (`QB` … `K`, `DEF`). */
  position?: string
  /** Sleeper team abbreviation. */
  team?: string
  proTeamId?: number
  season: number
  week: number
  /** ESPN's own total under `leaguedefaults/3` (standard PPR). */
  appliedTotal?: number
  /** Raw ESPN stat-id → value map, untouched, for rescoring. */
  stats: Record<string, number>
}

/**
 * ESPN stat entries are tagged by `statSourceId` (0 actual, 1 projected) and
 * `statSplitTypeId`. A probe of the 2026 pool (Nov 2026) found, for projections:
 *  - split **1** at `scoringPeriodId` = N — the single-week projection for week N
 *    (e.g. Gibbs wk 5: 27.0; byes show 0.0 with an empty map);
 *  - split **0** at `scoringPeriodId` 0 — rest-of-season total (sum of the
 *    remaining weeks' split-1 entries);
 *  - split **2** at `scoringPeriodId` 0 — full-season total (actuals to date + rest of season).
 * So the two "projected" entries a player carries beyond the week are season
 * aggregates; only `statSourceId 1, statSplitTypeId 1, scoringPeriodId N,
 * seasonId season` is kept. Pregame projections stay published after the game.
 */
export function decodeESPNProjections(json: unknown, season: number, week: number): ESPNProjectionRow[] {
  const players = asArray(asObject(json, 'kona_player_info').players, 'players')
  const rows: ESPNProjectionRow[] = []
  for (const entry of players) {
    if (!isObject(entry) || !isObject(entry.player)) continue
    const player = entry.player
    const id = int(player, 'id') ?? int(entry, 'id')
    if (id === undefined) continue
    const stats = Array.isArray(player.stats) ? player.stats : []
    const projected = stats.find((s) => isObject(s)
      && int(s, 'statSourceId') === 1 && int(s, 'statSplitTypeId') === 1
      && int(s, 'scoringPeriodId') === week && int(s, 'seasonId') === season)
    if (!isObject(projected)) continue
    const raw: Record<string, number> = {}
    if (isObject(projected.stats)) {
      for (const [k, v] of Object.entries(projected.stats)) {
        const n = lossyNumber(v)
        if (n !== undefined) raw[k] = n
      }
    }
    const proTeamId = int(player, 'proTeamId')
    const positionId = int(player, 'defaultPositionId')
    const defenseTeam = id <= -16000 ? PRO_TEAMS[-16000 - id] : undefined
    rows.push(compact({
      espnId: String(id),
      sleeperId: defenseTeam,
      name: str(player, 'fullName'),
      position: positionId !== undefined ? ESPN_POSITIONS[positionId] : undefined,
      team: defenseTeam ?? (proTeamId !== undefined ? PRO_TEAMS[proTeamId] : undefined),
      proTeamId,
      season,
      week,
      appliedTotal: num(projected, 'appliedTotal'),
      stats: raw,
    }))
  }
  return rows
}
