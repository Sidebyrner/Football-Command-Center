// node --test scripts/sleeper-stat-lines.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { playerStats, defenseStats, snapsByWeek, buildWeekStatLines, sleeperTeam } from './lib/sleeperStatLines.mjs'
import { createPbpAggregator, pbpPlayerKeys } from './lib/pbpSplits.mjs'
import { normalizeName, nameTeamIndex, resolveGsisLines, mergeDuplicateLines } from './lib/resolveGsisLines.mjs'
import { compareWeek } from './lib/validateWeekstats.mjs'

test('offense: first downs drop touchdowns, sack yards turn positive, bonuses follow totals', () => {
  const s = playerStats({
    attempts: '35', completions: '26', passing_yards: '312', passing_tds: '2', passing_first_downs: '16',
    sacks_suffered: '2', sack_yards_lost: '-14', carries: '3', rushing_yards: '12', rushing_first_downs: '1',
  }, undefined, 'QB')
  assert.equal(s.pass_fd, 14)
  assert.equal(s.pass_sack_yds, 14)
  assert.equal(s.pass_inc, 9)
  assert.equal(s.bonus_pass_yd_300, 1)
  assert.equal(s.bonus_pass_cmp_25, 1)
  assert.equal(s.bonus_fd_qb, 15)
  assert.equal(s.gp, 1)
})

test('kicking: buckets, 50+ totals and made distances', () => {
  const s = playerStats({ fg_made: '3', fg_att: '4', fg_missed: '1', fg_made_20_29: '1', fg_made_50_59: '1', fg_made_60_: '1', fg_missed_40_49: '1', fg_made_list: '24;52;61', pat_made: '2', pat_att: '2' }, undefined, 'K')
  assert.equal(s.fgm_50p, 2)
  assert.equal(s.fgm_yds, 137)
  assert.equal(s.fgm_yds_over_30, 53)
  assert.equal(s.xpm, 2)
  assert.equal(s.fgmiss_40_49, 1)
})

test('IDP: play-by-play replaces weekly tackle totals, special teams split out', () => {
  const weekly = { def_tackles_solo: '6', def_tackle_assists: '3', def_sacks: '1', def_fumbles_forced: '1' }
  const pbp = { def_solo: 4, def_wa: 1, def_ast: 2, st_solo: 1, st_ff: 1, def_td: 1 }
  const s = playerStats(weekly, { def: 50, tmDef: 62, st: 8, tmSt: 25 }, 'LB', pbp)
  assert.equal(s.idp_tkl_solo, 5)
  assert.equal(s.idp_tkl_ast, 2)
  assert.equal(s.idp_tkl, 7)
  assert.equal(s.st_tkl_solo, 1)
  assert.equal(s.idp_ff, 1)
  assert.equal(s.idp_def_td, 1)
  assert.equal(s.idp_sack, 1)
  assert.equal(s.def_snp, 50)
  assert.equal(s.tm_def_snp, 62)
})

test('DEF: points allowed net of return touchdowns, yards net of sacks, buckets set', () => {
  const team = { def_sacks: '3', def_interceptions: '1', def_punt_blocks: '1' }
  const opp = { passing_yards: '240', sack_yards_lost: '-18', rushing_yards: '90' }
  const s = defenseStats(team, opp, 27, { def_solo: 30, def_wa: 2, def_ast: 20, def_ff: 1, def_fr: 1, def_td: 0 }, { def_td: 1, st_td: 0 })
  assert.equal(s.pts_allow, 21)
  assert.equal(s.pts_allow_21_27, 1)
  assert.equal(s.yds_allow, 312)
  assert.equal(s.yds_allow_300_349, 1)
  assert.equal(s.tkl, 52)
  assert.equal(s.blk_kick, 1)
  assert.equal(sleeperTeam('LA'), 'LAR')
})

test('team snap totals come from a 100% player when there is one', () => {
  const rows = [
    { week: '3', team: 'KC', pfr_player_id: 'a', offense_snaps: '64', offense_pct: '1', defense_snaps: '0', defense_pct: '0', st_snaps: '0', st_pct: '0' },
    { week: '3', team: 'KC', pfr_player_id: 'b', offense_snaps: '41', offense_pct: '0.64', defense_snaps: '0', defense_pct: '0', st_snaps: '0', st_pct: '0' },
    { week: '3', team: 'KC', pfr_player_id: 'c', offense_snaps: '20', offense_pct: '0.31', defense_snaps: '0', defense_pct: '0', st_snaps: '0', st_pct: '0' },
  ]
  const snaps = snapsByWeek(rows, new Map([['a', 'g1'], ['b', 'g2']]))
  assert.equal(snaps.get(3).get('g2').tmOff, 64)
  assert.equal(snaps.get(3).get('pfr:c').name, undefined)
})

test('play-by-play: defense, special teams and after-turnover tackles; lengths and fumbles', () => {
  const header = ['season_type', 'week', 'play_type', 'posteam', 'special_teams_play', 'solo_tackle_1_player_id', 'solo_tackle_1_team', 'assist_tackle_1_player_id', 'assist_tackle_1_team',
    'two_point_attempt', 'yards_gained', 'touchdown', 'td_team', 'td_player_id', 'complete_pass', 'receiver_player_id', 'passer_player_id', 'fumbled_1_player_id', 'fumbled_1_team', 'fumble_recovery_1_team', 'fumble_recovery_1_player_id']
  const agg = createPbpAggregator(header)
  const play = (o) => agg.add(header.map((h) => o[h] ?? 'NA'))
  play({ season_type: 'REG', week: '5', play_type: 'run', posteam: 'BUF', solo_tackle_1_player_id: 'LB1', solo_tackle_1_team: 'MIA', assist_tackle_1_player_id: 'LB2', assist_tackle_1_team: 'MIA', yards_gained: '3' })
  play({ season_type: 'REG', week: '5', play_type: 'punt', posteam: 'BUF', special_teams_play: '1', solo_tackle_1_player_id: 'LB1', solo_tackle_1_team: 'MIA', yards_gained: '9' })
  play({ season_type: 'REG', week: '5', play_type: 'pass', posteam: 'BUF', complete_pass: '1', receiver_player_id: 'WR1', passer_player_id: 'QB1', yards_gained: '45', touchdown: '1', td_team: 'BUF', td_player_id: 'WR1' })
  play({ season_type: 'REG', week: '5', play_type: 'pass', posteam: 'BUF', complete_pass: '1', receiver_player_id: 'WR1', passer_player_id: 'QB1', yards_gained: '7', fumbled_1_player_id: 'WR1', fumbled_1_team: 'BUF', fumble_recovery_1_team: 'MIA', fumble_recovery_1_player_id: 'LB2' })
  play({ season_type: 'POST', week: '19', play_type: 'run', posteam: 'BUF', solo_tackle_1_player_id: 'LB1', solo_tackle_1_team: 'MIA' })
  const { players } = agg.result()
  const lb1 = pbpPlayerKeys(players.get(5).get('LB1'))
  assert.equal(lb1.idp_tkl_solo, 1)
  assert.equal(lb1.st_tkl_solo, 1)
  assert.equal(pbpPlayerKeys(players.get(5).get('LB2')).idp_fum_rec, 1)
  const wr = pbpPlayerKeys(players.get(5).get('WR1'))
  assert.equal(wr.rec_40p, 1)
  assert.equal(wr.rec_td_40p, 1)
  assert.equal(wr.rec_5_9, 1)
  assert.equal(wr.fum_lost, 1)
  assert.equal(pbpPlayerKeys(players.get(5).get('QB1')).pass_td_40p, 1)
  assert.equal(players.get(19), undefined)
})

test('a season builds into Sleeper-shaped lines; rookies keep a gsis id and resolve by name', () => {
  const { weeks, meta } = buildWeekStatLines({
    statRows: [
      { season: '2026', week: '2', season_type: 'REG', player_id: 'g1', team: 'LA', opponent_team: 'SF', receptions: '5', receiving_yards: '60', position: 'WR' },
      { season: '2026', week: '2', season_type: 'REG', player_id: 'g9', player_display_name: 'Rook Ie Jr.', team: 'SF', opponent_team: 'LA', def_tackles_solo: '4', position: 'LB' },
    ],
    gameRows: [{ season: '2026', week: '2', game_type: 'REG', home_team: 'LA', away_team: 'SF', home_score: '24', away_score: '17', gameday: '2026-09-20' }],
    teamRows: [{ season: '2026', week: '2', season_type: 'REG', team: 'LA', opponent_team: 'SF', def_sacks: '2' }, { season: '2026', week: '2', season_type: 'REG', team: 'SF', opponent_team: 'LA' }],
    gsisInfo: { g1: { sleeperId: '100', name: 'Some Receiver', position: 'WR' } },
  }, 2026)
  assert.equal(meta.noSleeperId, 1)
  const lines = weeks.get(2)
  const wr = lines.find((l) => l.player_id === '100')
  assert.equal(wr.team, 'LAR')
  assert.equal(wr.stats.rec, 5)
  const def = lines.find((l) => l.player_id === 'LAR')
  assert.equal(def.stats.pts_allow, 17)
  assert.equal(def.stats.sack, 2)
  const rookie = lines.find((l) => l.player_id === 'gsis:g9')
  assert.ok(rookie)
  const index = nameTeamIndex({ 555: { full_name: 'Rook Ie', team: 'SF' }, 556: { full_name: 'Same Name', team: 'KC' }, 557: { full_name: 'Same Name', team: 'KC' } })
  assert.deepEqual(resolveGsisLines(lines, index), { matched: 1, unmatched: 0 })
  assert.equal(rookie.player_id, '555')
  assert.equal(index.has('same name|KC'), false)
  assert.equal(normalizeName("D'Andre Swift-Jones III"), 'dandre swiftjones')
})

test('duplicate rookie lines merge stats and snaps', () => {
  const merged = mergeDuplicateLines([{ player_id: '7', stats: { idp_tkl: 3 } }, { player_id: '7', stats: { def_snp: 40, idp_tkl: 0 } }])
  assert.equal(merged.length, 1)
  assert.deepEqual(merged[0].stats, { idp_tkl: 3, def_snp: 40 })
})

test('the validator scores both sides and flags the gap', () => {
  const sleeper = [{ player_id: '1', stats: { gp: 1, idp_tkl_solo: 6 }, player: { position: 'LB' } }]
  const ours = [{ player_id: '1', stats: { gp: 1, idp_tkl_solo: 5 } }]
  const r = compareWeek(sleeper, ours, { idp: { idp_tkl_solo: 1 } })
  assert.equal(r.points.idp.lines, 1)
  assert.equal(r.points.idp.within, 0)
  assert.equal(r.points.idp.within1, 1)
  assert.equal(r.keys.get('idp_tkl_solo').same, 0)
})
