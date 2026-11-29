// node --test scripts/idp-accuracy.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractSnapshots, pickSnapshots, actualPoints, indexStats, scoreSnapshot, summarize, formatReport } from './lib/idpAccuracy.mjs'

const scoring = { solo: 1, ast: 0.5, sack: 4, tfl: 1, pd: 1, int: 3, ff: 3, fr: 2, td: 6, qbHit: 0.5 }

const proj = (id, playerID, expPts, floorP25, ceilingP75) => ({ id, name: `Player ${id}`, playerID, expPts, floorP25, ceilingP75 })

function snapshot(week, ranked, { pinned = false, incumbent } = {}) {
  return { id: `snapshot-L1-2026-wk${week}-100${pinned ? '-pinned' : ''}`, season: 2026, week, asOf: '2026-11-29T15:00:00Z', scoring, report: { ranked, incumbent }, pinned }
}

test('reads snapshots out of an app export file and ignores other keys', () => {
  const file = {
    format: 'football-command-center-export',
    items: {
      'FantasyCommandCenter/IDPStream/snapshot-L1-2026-wk13-1764400000.json': JSON.stringify(snapshot(13, [])),
      'FantasyCommandCenter/IDPStream/snapshot-L1-2026-wk13-1764410000-pinned.json': JSON.stringify(snapshot(13, [], { pinned: true })),
      'FantasyCommandCenter/KStream/snapshot-L1-2026-wk13-1764400000.json': JSON.stringify(snapshot(13, [])),
      'FantasyCommandCenter/IDPStream/overrides-L1-2026-wk13.json': '{}',
      'fcc.settings': '{}',
    },
  }
  const got = extractSnapshots(file)
  assert.equal(got.length, 2)
  assert.deepEqual(got.map((e) => [e.leagueID, e.season, e.week, e.pinned]).sort(), [['L1', 2026, 13, false], ['L1', 2026, 13, true]])
})

test('league ids with dashes survive the key parse', () => {
  const file = { items: { 'FantasyCommandCenter/IDPStream/snapshot-abc-123-2026-wk2-5-pinned.json': JSON.stringify(snapshot(2, [])) } }
  assert.equal(extractSnapshots(file)[0].leagueID, 'abc-123')
})

test('a pinned snapshot beats a later auto-save; otherwise the latest wins', () => {
  const a = { leagueID: 'L', season: 2026, week: 1, asOf: 1, pinned: true }
  const b = { leagueID: 'L', season: 2026, week: 1, asOf: 9, pinned: false }
  const c = { leagueID: 'L', season: 2026, week: 2, asOf: 3, pinned: false }
  const d = { leagueID: 'L', season: 2026, week: 2, asOf: 5, pinned: false }
  assert.deepEqual(pickSnapshots([b, a, c, d]), [a, d])
})

test('actual points use the app\'s own lines and keys: special-teams tackles never count', () => {
  // idp_tkl_solo is defensive plays only; st_tkl_solo is ignored.
  const stats = { idp_tkl_solo: 5, idp_tkl_ast: 2, st_tkl_solo: 2, idp_sack: 1.5, idp_tkl_loss: 1, idp_ff: 1, idp_qb_hit: 2 }
  // 5 + 1 + 6 + 1 + 3 + 1
  assert.equal(actualPoints(stats, scoring), 17)
})

test('grades a week: error, band rate, top pick against the median, missing lines counted', () => {
  const lines = [
    { player_id: 's1', team: 'KC', stats: { idp_tkl_solo: 10 } },
    { player_id: 's2', team: 'KC', stats: { idp_tkl_solo: 4 } },
    { player_id: 'gsis:00-9', team: 'BUF', stats: { idp_tkl_solo: 6 }, player: { first_name: 'Rookie', last_name: 'Backer Jr.' } },
  ]
  const stats = indexStats(new Map([['2026|13', lines]]))
  const rookie = { ...proj('i', 's3', 5, 4, 6), name: 'Rookie Backer', team: 'BUF' }
  const entry = extractSnapshots(snapshot(13, [proj('a', 's1', 8, 6, 10), proj('b', 's2', 7, 5, 9), proj('c', 's4', 6, 4, 8), { ...proj('d', undefined, 5, 3, 7) }], { incumbent: rookie }))[0]
  const r = scoreSnapshot(entry, stats)
  assert.equal(r.graded, 3)
  assert.equal(r.noStatLine, 1)
  assert.equal(r.unmatched, 1)
  // |10-8| + |4-7| + |6-5| = 6 over 3
  assert.equal(r.mae, 2)
  // 10 in [6,10]; 4 not in [5,9]; 6 in [4,6]
  assert.ok(Math.abs(r.inBand - 2 / 3) < 1e-9)
  assert.deepEqual(r.topPick, { name: 'Player a', expPts: 8, actual: 10 })
  assert.equal(r.topPickBeatMedian, true)
  const total = summarize([r])
  assert.equal(total.graded, 3)
  assert.equal(total.topPickWeeks, 1)
  assert.match(formatReport([r]), /\| L1 \| 2026 \| 13 \| auto \| 3 \| 1 \| 2\.0 \| 67% \|/)
})
