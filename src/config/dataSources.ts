/**
 * Which data sources a build uses — the switches between the app as it runs
 * today and the public, sellable build.
 *
 * Every flag defaults to today's behaviour, so local development, the native
 * reference and the test suite are unchanged unless a build opts in. The
 * public site sets `VITE_DATA_PROFILE=public`; any single flag can still be
 * overridden on top of a profile (`VITE_LICENSED_INSIGHTS=true`, …).
 */

/** Where weekly actual stat lines come from. */
export type WeekStatsSource = 'sleeper' | 'nflverse'

export interface DataSources {
  /** `sleeper`: Sleeper's undocumented stats route. `nflverse`: the published weekstats files. */
  weekStats: WeekStatsSource
  /** Rotowire projections, player news and live game scores relayed by Sleeper's undocumented routes. */
  licensedInsights: boolean
  /** ESPN private-league access through the user's ESPN cookies. */
  espn: boolean
  /** Player headshots and NFL team logos from Sleeper's image CDN. */
  teamAndPlayerImages: boolean
  /**
   * Inputs whose licence for a paid product hasn't been cleared: Pro Football
   * Reference advanced stats and ESPN QBR (via nflverse), FantasyPros ECR
   * (via DynastyProcess).
   */
  restrictedData: boolean
  /** The public site's front door: a landing page and waitlist at `/` for first-time visitors. */
  publicSite: boolean
}

/** The app as it runs today. */
export const CURRENT_SOURCES: DataSources = {
  weekStats: 'sleeper',
  licensedInsights: true,
  espn: true,
  teamAndPlayerImages: true,
  restrictedData: true,
  publicSite: false,
}

/** The public build: documented Sleeper routes and openly licensed data only. */
export const PUBLIC_SOURCES: DataSources = {
  weekStats: 'nflverse',
  licensedInsights: false,
  espn: false,
  teamAndPlayerImages: false,
  restrictedData: false,
  publicSite: true,
}

type Env = Record<string, string | boolean | undefined>

const flag = (v: string | boolean | undefined): boolean | undefined => {
  if (typeof v === 'boolean') return v
  if (v === undefined || v === '') return undefined
  return v === 'true' || v === '1'
}

/** Reads a profile plus per-flag overrides from Vite's env. */
export function dataSourcesFromEnv(env: Env): DataSources {
  const base = env.VITE_DATA_PROFILE === 'public' ? PUBLIC_SOURCES : CURRENT_SOURCES
  const weekStats = env.VITE_WEEK_STATS_SOURCE
  return {
    weekStats: weekStats === 'nflverse' || weekStats === 'sleeper' ? weekStats : base.weekStats,
    licensedInsights: flag(env.VITE_LICENSED_INSIGHTS) ?? base.licensedInsights,
    espn: flag(env.VITE_ENABLE_ESPN) ?? base.espn,
    teamAndPlayerImages: flag(env.VITE_TEAM_AND_PLAYER_IMAGES) ?? base.teamAndPlayerImages,
    restrictedData: flag(env.VITE_RESTRICTED_DATA) ?? base.restrictedData,
    publicSite: flag(env.VITE_PUBLIC_SITE) ?? base.publicSite,
  }
}

/** This build's sources. Plain Node (scripts, node:test) has no `import.meta.env` and gets today's behaviour. */
export const dataSources: DataSources = dataSourcesFromEnv(((import.meta as { env?: Env }).env ?? {}) as Env)
