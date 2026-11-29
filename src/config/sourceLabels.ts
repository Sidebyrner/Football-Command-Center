/**
 * How the UI names its two swappable sources, so every label matches what this
 * build actually reads (config/dataSources): the weekly stat lines (Sleeper's
 * route or the published nflverse files) and the weekly projection (Rotowire
 * via Sleeper, or the Command Center projection standing in).
 */
import { dataSources, type DataSources } from './dataSources'

export interface SourceLabels {
  /** "Sleeper's" / "nflverse's" — whose weekly lines, possessive. */
  linesOwner: string
  /** "Sleeper weekly stat lines" / "nflverse weekly stat lines". */
  weeklyLines: string
  /** True when the projection is the app's own. */
  ownProjection: boolean
  /** "Rotowire's stat line via Sleeper" / "the Command Center projection". */
  projectedLine: string
  /** "Rotowire via Sleeper" / "Command Center projection" — a short source tag. */
  projectedShort: string
}

export function sourceLabels(sources: DataSources): SourceLabels {
  const nflverse = sources.weekStats === 'nflverse'
  const own = !sources.licensedInsights
  return {
    linesOwner: nflverse ? "nflverse's" : "Sleeper's",
    weeklyLines: nflverse ? 'nflverse weekly stat lines' : 'Sleeper weekly stat lines',
    ownProjection: own,
    projectedLine: own ? 'the Command Center projection' : "Rotowire's stat line via Sleeper",
    projectedShort: own ? 'Command Center projection' : 'Rotowire via Sleeper',
  }
}

export const labels: SourceLabels = sourceLabels(dataSources)
