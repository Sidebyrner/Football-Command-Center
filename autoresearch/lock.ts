// LOCKED. Setup only: writes holdout.lock (holdout weeks + checksums). Never run by the loop.
import { completedWeeks, HOLDOUT_SEASON, scoringKey, HALF_PPR } from './build_views'
import { writeLock } from './lockfile'

const key = scoringKey('half', HALF_PPR)
const weeks = completedWeeks(HOLDOUT_SEASON)
const lock = writeLock(key, {
  season: HOLDOUT_SEASON, weeks,
  note: 'Completed 2026 weeks. Weeks 2–11 were used to tune the shipping settings before this project (reported separately); the loop never sees any of them.',
})
console.log(`holdout.lock written: ${Object.keys(lock.files).length} files, holdout ${HOLDOUT_SEASON} weeks ${weeks.join(',')}`)
