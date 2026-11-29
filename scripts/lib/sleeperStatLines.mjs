// nflverse weekly rows → Sleeper-shaped weekly stat lines.
//
// The app scores every stat line with a league's own `scoring_settings` — a
// dot product over Sleeper's stat keys (src/core/SleeperStatScoring.ts). These
// builders emit the same keys from nflverse's public data, in the same JSON
// shape Sleeper's stats route returns, so `decodeWeekStat` and everything
// downstream read them unchanged.
//
// Sources (all nflverse, all regular season):
//   stats_player_week   offense, kicking, returns, IDP
//   stats_team_week     team defense (DEF) lines
//   snap_counts         off/def/st snaps and team snap totals
//   games.csv           points allowed (final scores)
//
// Not covered (needs play-by-play, so never emitted): yardage-range keys such
// as rec_40p / rush_40p / rec_0_4, *_td_40p / *_td_50p, pass_cmp_40p, first-half
// and first-quarter splits, first_td, pass_int_td, longest-play keys, and DEF
// def_3_and_out / def_4_and_stop / def_forced_punts. scripts/validate-weekstats.mjs
// lists how often a league's scoring touches them.

import { pbpPlayerKeys, pbpBlockedKicks, PBP_OWNED_KEYS } from './pbpSplits.mjs'

const num = (v) => {
  if (v === undefined || v === null || v === '' || v === 'NA') return 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const round2 = (v) => Math.round(v * 100) / 100

/** Roster position codes (dynastyprocess, snap counts) → the codes Sleeper's lines use. */
const POSITION_CODES = { PK: 'K', PN: 'P', SAF: 'S', OT: 'OL', T: 'OL', G: 'OL', C: 'OL', OG: 'OL', ILB: 'LB', OLB: 'LB', MLB: 'LB' }
export const sleeperPosition = (code) => {
  const c = String(code ?? '').toUpperCase()
  return POSITION_CODES[c] ?? (c || undefined)
}

/** nflverse team codes → Sleeper's. Only the Rams differ. */
export const SLEEPER_TEAM = { LA: 'LAR' }
export const sleeperTeam = (code) => SLEEPER_TEAM[code] ?? code

// ── Player lines ────────────────────────────────────────────────────────────

/** Sleeper key ← nflverse column(s). A list sums its columns. */
export const PLAYER_KEY_MAP = {
  pass_att: 'attempts',
  pass_cmp: 'completions',
  pass_yd: 'passing_yards',
  pass_td: 'passing_tds',
  pass_int: ['passing_interceptions', 'interceptions'],
  pass_sack: ['sacks_suffered', 'sacks'],
  pass_sack_yds: ['sack_yards_lost', 'sack_yards'],
  pass_fd: 'passing_first_downs',
  pass_2pt: 'passing_2pt_conversions',
  pass_air_yd: 'passing_air_yards',
  rush_att: 'carries',
  rush_yd: 'rushing_yards',
  rush_td: 'rushing_tds',
  rush_fd: 'rushing_first_downs',
  rush_2pt: 'rushing_2pt_conversions',
  rec: 'receptions',
  rec_tgt: 'targets',
  rec_yd: 'receiving_yards',
  rec_td: 'receiving_tds',
  rec_fd: 'receiving_first_downs',
  rec_2pt: 'receiving_2pt_conversions',
  rec_air_yd: 'receiving_air_yards',
  kr: 'kickoff_returns',
  kr_yd: 'kickoff_return_yards',
  pr: 'punt_returns',
  pr_yd: 'punt_return_yards',
  st_td: 'special_teams_tds',
  fgm: 'fg_made',
  fga: 'fg_att',
  fgmiss: 'fg_missed',
  fgm_0_19: 'fg_made_0_19',
  fgm_20_29: 'fg_made_20_29',
  fgm_30_39: 'fg_made_30_39',
  fgm_40_49: 'fg_made_40_49',
  fgm_50_59: 'fg_made_50_59',
  fgm_60p: 'fg_made_60_',
  fgmiss_0_19: 'fg_missed_0_19',
  fgmiss_20_29: 'fg_missed_20_29',
  fgmiss_30_39: 'fg_missed_30_39',
  fgmiss_40_49: 'fg_missed_40_49',
  fgmiss_50_59: 'fg_missed_50_59',
  fgmiss_60p: 'fg_missed_60_',
  fgm_lng: 'fg_long',
  xpm: 'pat_made',
  xpa: 'pat_att',
  xpmiss: 'pat_missed',
  idp_tkl_solo: 'def_tackles_solo',
  idp_tkl_ast: 'def_tackle_assists',
  idp_sack: 'def_sacks',
  idp_sack_yd: 'def_sack_yards',
  idp_qb_hit: 'def_qb_hits',
  idp_tkl_loss: 'def_tackles_for_loss',
  idp_int: 'def_interceptions',
  idp_int_ret_yd: 'def_interception_yards',
  idp_pass_def: 'def_pass_defended',
  idp_ff: 'def_fumbles_forced',
  idp_fum_rec: 'fumble_recovery_opp',
  idp_fum_ret_yd: 'fumble_recovery_yards_opp',
  idp_def_td: 'def_tds',
  idp_safe: 'def_safeties',
  idp_blk_kick: ['def_punt_blocks', 'def_fg_blocks', 'def_pat_blocks'],
  fum: ['sack_fumbles', 'rushing_fumbles', 'receiving_fumbles'],
  fum_lost: ['sack_fumbles_lost', 'rushing_fumbles_lost', 'receiving_fumbles_lost'],
}

/** First column of a list that the row actually has — for renamed columns. */
function read(row, cols) {
  if (!Array.isArray(cols)) return num(row[cols])
  // A list of alternates (pass_int etc.) when the names are spellings of one
  // stat; a list to sum (fum, idp_blk_kick) otherwise. Alternates are marked by
  // the first name existing in the row.
  return cols.reduce((a, c) => a + num(row[c]), 0)
}

const ALTERNATES = new Set(['pass_int', 'pass_sack', 'pass_sack_yds'])

function readKey(row, key) {
  const cols = PLAYER_KEY_MAP[key]
  if (ALTERNATES.has(key)) {
    const present = cols.find((c) => row[c] !== undefined && row[c] !== '')
    return present ? num(row[present]) : 0
  }
  return read(row, cols)
}

/** Distances in a "23;45;51" or "23,45,51" list column. */
const distances = (v) => String(v ?? '').split(/[;,]/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0)

/** Sleeper's counting bonuses, derived from the week's totals and position. */
function bonuses(stats, position) {
  const b = {}
  const flag = (key, cond) => { if (cond) b[key] = 1 }
  flag('bonus_rec_yd_100', (stats.rec_yd ?? 0) >= 100)
  flag('bonus_rec_yd_200', (stats.rec_yd ?? 0) >= 200)
  flag('bonus_rush_yd_100', (stats.rush_yd ?? 0) >= 100)
  flag('bonus_rush_yd_200', (stats.rush_yd ?? 0) >= 200)
  flag('bonus_pass_yd_300', (stats.pass_yd ?? 0) >= 300)
  flag('bonus_pass_yd_400', (stats.pass_yd ?? 0) >= 400)
  const rushRec = (stats.rush_yd ?? 0) + (stats.rec_yd ?? 0)
  flag('bonus_rush_rec_yd_100', rushRec >= 100)
  flag('bonus_rush_rec_yd_200', rushRec >= 200)
  flag('bonus_pass_cmp_25', (stats.pass_cmp ?? 0) >= 25)
  flag('bonus_rush_att_20', (stats.rush_att ?? 0) >= 20)
  flag('bonus_tkl_10p', (stats.idp_tkl ?? 0) >= 10)
  flag('bonus_sack_2p', (stats.idp_sack ?? 0) >= 2)
  flag('idp_pass_def_3p', (stats.idp_pass_def ?? 0) >= 3)
  const pos = String(position ?? '').toUpperCase()
  if (stats.rec && ['RB', 'WR', 'TE'].includes(pos)) b[`bonus_rec_${pos.toLowerCase()}`] = stats.rec
  const firstDowns = (pos === 'QB' ? (stats.pass_fd ?? 0) : 0) + (stats.rush_fd ?? 0) + (stats.rec_fd ?? 0)
  if (firstDowns && ['QB', 'RB', 'WR', 'TE'].includes(pos)) b[`bonus_fd_${pos.toLowerCase()}`] = firstDowns
  if (pos === 'QB' && stats.rush_td) b.bonus_rush_td_qb = stats.rush_td
  return b
}

/**
 * One player's week. `row` is a stats_player_week row (or undefined when the
 * player only appears in snap counts); `snaps` is `{ off, def, st, tmOff, tmDef, tmSt }`.
 */
export function playerStats(row, snaps, position, pbp) {
  const stats = {}
  if (row) {
    for (const key of Object.keys(PLAYER_KEY_MAP)) {
      const v = readKey(row, key)
      if (v) stats[key] = round2(v)
    }
    // Sleeper's first downs don't count a touchdown; nflverse's do.
    for (const [fd, td] of [['pass_fd', 'pass_td'], ['rush_fd', 'rush_td'], ['rec_fd', 'rec_td']]) {
      if (stats[fd] === undefined) continue
      const v = stats[fd] - (stats[td] ?? 0)
      if (v > 0) stats[fd] = v
      else delete stats[fd]
    }
    // nflverse reports sack yardage as a loss (negative); Sleeper as yards.
    if (stats.pass_sack_yds) stats.pass_sack_yds = Math.abs(stats.pass_sack_yds)
    if (stats.pass_att !== undefined || stats.pass_cmp !== undefined) {
      const inc = (stats.pass_att ?? 0) - (stats.pass_cmp ?? 0)
      if (inc) stats.pass_inc = inc
    }
    const tkl = (stats.idp_tkl_solo ?? 0) + (stats.idp_tkl_ast ?? 0)
    if (tkl) stats.idp_tkl = tkl
    const fgFiftyPlus = (stats.fgm_50_59 ?? 0) + (stats.fgm_60p ?? 0)
    if (fgFiftyPlus) stats.fgm_50p = fgFiftyPlus
    const missFiftyPlus = (stats.fgmiss_50_59 ?? 0) + (stats.fgmiss_60p ?? 0)
    if (missFiftyPlus) stats.fgmiss_50p = missFiftyPlus
    const made = distances(row.fg_made_list)
    if (made.length) {
      stats.fgm_yds = made.reduce((a, d) => a + d, 0)
      const over30 = made.reduce((a, d) => a + Math.max(0, d - 30), 0)
      if (over30) stats.fgm_yds_over_30 = over30
    }
  }
  if (pbp !== undefined) {
    // Play-by-play splits defense from special teams; it replaces the weekly totals.
    for (const k of PBP_OWNED_KEYS) delete stats[k]
    Object.assign(stats, pbpPlayerKeys(pbp))
    for (const [k, v] of Object.entries(pbpBlockedKicks(pbp))) stats[k] = k === 'fg_blkd' ? v : (stats[k] ?? 0) + v
    const missFiftyPlus = (stats.fgmiss_50_59 ?? 0) + (stats.fgmiss_60p ?? 0)
    if (missFiftyPlus) stats.fgmiss_50p = missFiftyPlus
  }
  if (row || pbp) Object.assign(stats, bonuses(stats, position))
  if (snaps) {
    if (snaps.off) stats.off_snp = snaps.off
    if (snaps.def) stats.def_snp = snaps.def
    if (snaps.st) stats.st_snp = snaps.st
    if (snaps.tmOff) stats.tm_off_snp = snaps.tmOff
    if (snaps.tmDef) stats.tm_def_snp = snaps.tmDef
    if (snaps.tmSt) stats.tm_st_snp = snaps.tmSt
  }
  stats.gp = 1
  stats.gms_active = 1
  return stats
}

// ── Snap counts ─────────────────────────────────────────────────────────────

/** A team's snap total for a phase, from one player's snaps ÷ share. */
function teamTotal(snaps, pct) {
  return snaps > 0 && pct > 0 ? Math.round(snaps / pct) : 0
}
// A player on for every snap gives the exact total; estimates from rounded
// percentages only vote when no one played them all.
const EXACT = 1000

/**
 * snap_counts rows → `week → gsis → { off, def, st, tmOff, tmDef, tmSt }`.
 * Team totals take the most common estimate across the team's players, which
 * shrugs off a rounded percentage.
 */
export function snapsByWeek(snapRows, pfrToGsis) {
  const teamVotes = new Map()
  const vote = (key, v, weight = 1) => {
    if (!v) return
    const m = teamVotes.get(key) ?? new Map()
    m.set(v, (m.get(v) ?? 0) + weight)
    teamVotes.set(key, m)
  }
  const players = []
  for (const r of snapRows) {
    if (r.game_type && r.game_type !== 'REG') continue
    const week = num(r.week)
    const team = r.team
    const off = num(r.offense_snaps)
    const def = num(r.defense_snaps)
    const st = num(r.st_snaps)
    vote(`${week}|${team}|off`, teamTotal(off, num(r.offense_pct)), num(r.offense_pct) >= 1 ? EXACT : 1)
    vote(`${week}|${team}|def`, teamTotal(def, num(r.defense_pct)), num(r.defense_pct) >= 1 ? EXACT : 1)
    vote(`${week}|${team}|st`, teamTotal(st, num(r.st_pct)), num(r.st_pct) >= 1 ? EXACT : 1)
    // A player the crosswalk lacks keeps his pfr id and name, for name matching.
    const gsis = pfrToGsis.get(r.pfr_player_id) ?? (r.pfr_player_id ? `pfr:${r.pfr_player_id}` : undefined)
    if (gsis) players.push({ week, team, gsis, off, def, st, name: r.player, position: r.position })
  }
  const mode = (key) => {
    const m = teamVotes.get(key)
    if (!m) return 0
    return [...m.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
  }
  const out = new Map()
  for (const p of players) {
    const week = out.get(p.week) ?? new Map()
    week.set(p.gsis, {
      off: p.off, def: p.def, st: p.st, team: p.team, name: p.name, position: p.position,
      tmOff: mode(`${p.week}|${p.team}|off`), tmDef: mode(`${p.week}|${p.team}|def`), tmSt: mode(`${p.week}|${p.team}|st`),
    })
    out.set(p.week, week)
  }
  return out
}

// ── Team defense lines ──────────────────────────────────────────────────────

const PTS_BUCKETS = [[0, 0, 'pts_allow_0'], [1, 6, 'pts_allow_1_6'], [7, 13, 'pts_allow_7_13'], [14, 20, 'pts_allow_14_20'], [21, 27, 'pts_allow_21_27'], [28, 34, 'pts_allow_28_34'], [35, Infinity, 'pts_allow_35p']]
const YDS_BUCKETS = [[-Infinity, 99, 'yds_allow_0_100'], [100, 199, 'yds_allow_100_199'], [200, 299, 'yds_allow_200_299'], [300, 349, 'yds_allow_300_349'], [350, 399, 'yds_allow_350_399'], [400, 449, 'yds_allow_400_449'], [450, 499, 'yds_allow_450_499'], [500, 549, 'yds_allow_500_549'], [550, Infinity, 'yds_allow_550p']]
const bucket = (buckets, v) => buckets.find(([lo, hi]) => v >= lo && v <= hi)?.[2]

/** Net offensive yards: passing (net of sacks, as nflverse reports it) plus rushing. */
const offensiveYards = (r) => num(r.passing_yards) + num(r.sack_yards_lost ?? r.sack_yards) + num(r.rushing_yards)

/**
 * One team's DEF line. `team` and `opp` are stats_team_week rows for the two
 * sides of the game; `pointsAllowed` is the opponent's final score.
 */
export function defenseStats(team, opp, pointsAllowed, pbpTeam, pbpOpp) {
  const s = {}
  const put = (key, v) => { if (v) s[key] = round2(v) }
  put('sack', num(team.def_sacks))
  put('sack_yd', num(team.def_sack_yards))
  put('qb_hit', num(team.def_qb_hits))
  put('int', num(team.def_interceptions))
  put('int_ret_yd', num(team.def_interception_yards))
  if (pbpTeam) {
    put('fum_rec', pbpTeam.def_fr ?? 0)
    put('def_st_fum_rec', pbpTeam.st_fr ?? 0)
  } else put('fum_rec', num(team.fumble_recovery_opp))
  put('fum_ret_yd', num(team.fumble_recovery_yards_opp))
  if (pbpTeam) {
    put('ff', pbpTeam.def_ff ?? 0)
    put('def_st_ff', pbpTeam.st_ff ?? 0)
    put('def_td', pbpTeam.def_td ?? 0)
  } else {
    put('ff', num(team.def_fumbles_forced))
    put('def_td', num(team.def_tds))
  }
  put('safe', num(team.def_safeties))
  put('blk_kick', num(team.def_punt_blocks) + num(team.def_fg_blocks) + num(team.def_pat_blocks))
  if (pbpTeam) {
    const solo = (pbpTeam.def_solo ?? 0) + (pbpTeam.def_wa ?? 0)
    put('tkl_solo', solo)
    put('tkl_ast', pbpTeam.def_ast ?? 0)
    put('tkl', solo + (pbpTeam.def_ast ?? 0))
    put('def_st_tkl_solo', (pbpTeam.st_solo ?? 0) + (pbpTeam.st_wa ?? 0))
  } else {
    put('tkl_solo', num(team.def_tackles_solo))
    put('tkl_ast', num(team.def_tackle_assists))
    put('tkl', num(team.def_tackles_solo) + num(team.def_tackle_assists))
  }
  put('tkl_loss', num(team.def_tackles_for_loss))
  put('def_pass_def', num(team.def_pass_defended))
  put('def_st_td', pbpTeam ? (pbpTeam.st_td ?? 0) : num(team.special_teams_tds))
  put('def_kr', num(team.kickoff_returns))
  put('def_kr_yd', num(team.kickoff_return_yards))
  put('def_pr', num(team.punt_returns))
  put('def_pr_yd', num(team.punt_return_yards))
  if (pointsAllowed !== undefined) {
    // Points the defense gave up: the opponent's score less what the opponent's
    // own defense scored (return touchdowns and safeties). Special-teams return
    // touchdowns still count against the defense, as Sleeper scores it.
    const returned = pbpOpp ? 6 * (pbpOpp.def_td ?? 0) + 2 * (pbpOpp.def_safety ?? 0) : opp ? 6 * (num(opp.def_tds) + num(opp.special_teams_tds)) : 0
    pointsAllowed = Math.max(0, pointsAllowed - returned)
    s.pts_allow = pointsAllowed
    const pb = bucket(PTS_BUCKETS, pointsAllowed)
    if (pb) s[pb] = 1
  }
  if (opp) {
    const yds = offensiveYards(opp)
    s.yds_allow = yds
    const yb = bucket(YDS_BUCKETS, yds)
    if (yb) s[yb] = 1
  }
  s.gp = 1
  return s
}

// ── Whole weeks ─────────────────────────────────────────────────────────────

const line = ({ playerID, season, week, team, opponent, stats, player, date }) => ({
  player_id: playerID, season: String(season), week, season_type: 'regular', category: 'stat',
  team, opponent, date, stats, player, company: 'nflverse',
})

/**
 * Every Sleeper-shaped stat line for a season, grouped by week.
 *
 *   statRows   stats_player_week rows (REG)
 *   teamRows   stats_team_week rows (REG)
 *   snapRows   snap_counts rows
 *   gameRows   nfldata games.csv rows
 *   pfrToGsis  Map, from crosswalkMaps()
 *   gsisInfo   { gsis: { name, position, sleeperId } }, from crosswalkMaps()
 *
 * Returns `{ weeks: Map<week, line[]>, meta }`. Players with no Sleeper id in
 * the crosswalk are counted in meta and left out.
 */
export function buildWeekStatLines({ statRows = [], teamRows = [], snapRows = [], gameRows = [], pfrToGsis = new Map(), gsisInfo = {}, pbp }, season) {
  const weeks = new Map()
  const push = (week, l) => {
    const list = weeks.get(week) ?? []
    list.push(l)
    weeks.set(week, list)
  }
  const meta = { season, playerLines: 0, defLines: 0, noSleeperId: 0, snapOnly: 0, pbp: Boolean(pbp) }
  const snaps = snapsByWeek(snapRows, pfrToGsis)

  const games = new Map()
  for (const g of gameRows) {
    if (num(g.season) !== season || (g.game_type && g.game_type !== 'REG')) continue
    if (g.home_score === '' || g.home_score === 'NA' || g.home_score === undefined) continue
    const week = num(g.week)
    games.set(`${week}|${g.home_team}`, { opp: g.away_team, allowed: num(g.away_score), date: g.gameday })
    games.set(`${week}|${g.away_team}`, { opp: g.home_team, allowed: num(g.home_score), date: g.gameday })
  }

  const seen = new Set()
  for (const r of statRows) {
    if (r.season_type && r.season_type !== 'REG') continue
    if (num(r.season) !== season) continue
    const week = num(r.week)
    const gsis = r.player_id
    // Rookies are often missing from the crosswalk. Their lines keep the gsis
    // id (`gsis:…`) with name, team and position, and the app matches them to
    // its Sleeper player list by name and team.
    const info = gsisInfo[gsis]?.sleeperId ? gsisInfo[gsis] : { sleeperId: `gsis:${gsis}`, name: r.player_display_name || r.player_name, position: r.position }
    if (info.sleeperId.startsWith('gsis:')) meta.noSleeperId++
    seen.add(`${week}|${gsis}`)
    const position = sleeperPosition(info.position || r.position)
    const pbpWeek = pbp?.players.get(week)
    const stats = playerStats(r, snaps.get(week)?.get(gsis), position, pbpWeek ? (pbpWeek.get(gsis) ?? {}) : undefined)
    const game = games.get(`${week}|${r.team}`)
    push(week, line({
      playerID: info.sleeperId, season, week, team: sleeperTeam(r.team), opponent: sleeperTeam(r.opponent_team),
      stats, date: game?.date,
      player: { first_name: info.name?.split(' ')[0], last_name: info.name?.split(' ').slice(1).join(' '), position, team: sleeperTeam(r.team) },
    }))
    meta.playerLines++
  }

  // Players who played but recorded no stat — Sleeper lists them too, and the
  // IDP model needs their snap shares.
  for (const [week, byGsis] of snaps) {
    for (const [gsis, s] of byGsis) {
      if (seen.has(`${week}|${gsis}`)) continue
      if (!s.off && !s.def && !s.st) continue
      const known = gsisInfo[gsis]
      const info = known?.sleeperId ? known : s.name ? { sleeperId: gsis.startsWith('pfr:') ? gsis : `gsis:${gsis}`, name: s.name, position: s.position } : undefined
      if (!info) continue
      const game = games.get(`${week}|${s.team}`)
      push(week, line({
        playerID: info.sleeperId, season, week, team: sleeperTeam(s.team), opponent: game ? sleeperTeam(game.opp) : undefined,
        stats: playerStats(undefined, s, sleeperPosition(info.position), pbp?.players.get(week)?.get(gsis)), date: game?.date,
        player: { first_name: info.name?.split(' ')[0], last_name: info.name?.split(' ').slice(1).join(' '), position: sleeperPosition(info.position), team: sleeperTeam(s.team) },
      }))
      meta.snapOnly++
    }
  }

  const teamByWeek = new Map()
  for (const t of teamRows) {
    if (t.season_type && t.season_type !== 'REG') continue
    if (num(t.season) !== season) continue
    teamByWeek.set(`${num(t.week)}|${t.team}`, t)
  }
  for (const [key, t] of teamByWeek) {
    const [weekText, team] = key.split('|')
    const week = Number(weekText)
    const opp = teamByWeek.get(`${week}|${t.opponent_team}`)
    const game = games.get(`${week}|${team}`)
    const code = sleeperTeam(team)
    push(week, line({
      playerID: code, season, week, team: code, opponent: sleeperTeam(t.opponent_team),
      stats: defenseStats(t, opp, game?.allowed, pbp ? (pbp.teams.get(week)?.get(team) ?? {}) : undefined, pbp ? (pbp.teams.get(week)?.get(t.opponent_team) ?? {}) : undefined), date: game?.date,
      player: { first_name: code, last_name: 'Defense', position: 'DEF', team: code },
    }))
    meta.defLines++
  }
  return { weeks, meta }
}
