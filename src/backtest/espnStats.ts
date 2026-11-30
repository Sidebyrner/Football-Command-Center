/**
 * ESPN's projected stats in Sleeper's keys, so ESPN can be scored in any
 * Sleeper league's settings. Each id was checked against the 2026 snapshot:
 * the PPR subset rebuilds ESPN's own `appliedTotal` to 0.01 points on
 * average, and 211–213 track recorded first downs (r ≈ 0.3–0.6).
 *
 * ESPN has no reception, rush or completion length buckets (`rec_40p`,
 * `rush_40p`, `pass_cmp_40p`, …) and no 25-completion bonus; those keys stay
 * unscored for ESPN and the report says so.
 */
import { scoreSleeperStats } from '@core/SleeperStatScoring'

export const ESPN_TO_SLEEPER: Readonly<Record<string, string>> = {
  '0': 'pass_att', '1': 'pass_cmp', '2': 'pass_inc', '3': 'pass_yd', '4': 'pass_td',
  '15': 'pass_td_40p', '16': 'pass_td_50p', '18': 'bonus_pass_yd_400',
  '19': 'pass_2pt', '20': 'pass_int', '64': 'pass_sack',
  '23': 'rush_att', '24': 'rush_yd', '25': 'rush_td', '26': 'rush_2pt',
  '35': 'rush_td_40p', '36': 'rush_td_50p', '38': 'bonus_rush_yd_200',
  '53': 'rec', '42': 'rec_yd', '43': 'rec_td', '44': 'rec_2pt', '58': 'rec_tgt',
  '45': 'rec_td_40p', '46': 'rec_td_50p', '57': 'bonus_rec_yd_200',
  '68': 'fum', '72': 'fum_lost',
  '211': 'pass_fd', '212': 'rush_fd', '213': 'rec_fd',
}

/** ESPN's raw stat map translated to Sleeper keys; ids with no mapping are dropped. */
export function espnToSleeperStats(stats: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [id, v] of Object.entries(stats)) {
    const key = ESPN_TO_SLEEPER[id]
    if (key && Number.isFinite(v)) out[key] = (out[key] ?? 0) + v
  }
  return out
}

/** ESPN's projection scored in a Sleeper league's settings. */
export const espnPoints = (stats: Readonly<Record<string, number>>, scoring: Readonly<Record<string, number>>) =>
  scoreSleeperStats(espnToSleeperStats(stats), scoring as Record<string, number>).points

/** League-paid keys ESPN can't express. */
export const espnUnmappedKeys = (scoring: Readonly<Record<string, number>>) => {
  const mapped = new Set(Object.values(ESPN_TO_SLEEPER))
  return Object.keys(scoring).filter((k) => scoring[k] && !mapped.has(k))
}
