// nflverse play-by-play → the per-player counts the weekly file can't give.
//
// The weekly stats file folds special-teams tackles, forced fumbles and
// recoveries into the defensive totals, and has no per-play lengths. Sleeper
// splits them: idp_tkl_solo is defensive plays only (special teams go to
// st_tkl_solo), and keys like rec_40p or rush_td_50p count plays by length.
// These counts were checked against Sleeper's own lines (week 11, 2026):
//   idp_tkl_solo = solo + "tackle with assist" on defensive plays
//   idp_tkl_ast  = assist tackles on defensive plays
//   st_tkl_solo  = solo + "tackle with assist" on kicking plays
//
// Built to stream: feed it one parsed CSV line at a time, so a season's
// play-by-play never sits in memory as row objects.

const SPECIAL_TEAMS = new Set(['kickoff', 'punt', 'field_goal', 'extra_point'])
const ID = (v) => (v && v !== 'NA' ? v : undefined)
const n = (v) => {
  const x = Number(v)
  return v === '' || v === 'NA' || v === undefined || !Number.isFinite(x) ? 0 : x
}

const TACKLE_COLUMNS = [
  ['solo_tackle_1', 'solo'], ['solo_tackle_2', 'solo'],
  ['tackle_with_assist_1', 'wa'], ['tackle_with_assist_2', 'wa'],
  ['assist_tackle_1', 'ast'], ['assist_tackle_2', 'ast'], ['assist_tackle_3', 'ast'], ['assist_tackle_4', 'ast'],
]

function recBucket(y) {
  if (y < 5) return 'rec_0_4'
  if (y < 10) return 'rec_5_9'
  if (y < 20) return 'rec_10_19'
  if (y < 30) return 'rec_20_29'
  if (y < 40) return 'rec_30_39'
  return 'rec_40p'
}

/**
 * Aggregates plays for one season. `header` is the play-by-play header row
 * (array of column names). Call `add(fields)` per play, then `result()`:
 * `Map<week, Map<gsis, counts>>`, counts keyed by Sleeper stat key, plus
 * `teams: Map<week, Map<team, { defSolo, defWa, defAst, stSolo, ... }>>`.
 */
export function createPbpAggregator(header) {
  const col = Object.fromEntries(header.map((h, i) => [h, i]))
  const get = (f, name) => (col[name] === undefined ? undefined : f[col[name]])
  const players = new Map()
  const teams = new Map()
  const bump = (week, gsis, key, by = 1) => {
    const w = players.get(week) ?? new Map()
    const c = w.get(gsis) ?? {}
    c[key] = (c[key] ?? 0) + by
    w.set(gsis, c)
    players.set(week, w)
  }
  const bumpTeam = (week, team, key, by = 1) => {
    if (!team) return
    const w = teams.get(week) ?? new Map()
    const c = w.get(team) ?? {}
    c[key] = (c[key] ?? 0) + by
    w.set(team, c)
    teams.set(week, w)
  }

  function add(f) {
    if (get(f, 'season_type') !== 'REG') return
    const week = n(get(f, 'week'))
    if (!week) return
    const playType = get(f, 'play_type')
    const st = SPECIAL_TEAMS.has(playType) || get(f, 'special_teams_play') === '1'
    const posteam = get(f, 'posteam')

    for (const [prefix, kind] of TACKLE_COLUMNS) {
      const id = ID(get(f, `${prefix}_player_id`))
      if (!id) continue
      const team = get(f, `${prefix}_team`)
      const side = st ? 'st' : team && team === posteam ? 'misc' : 'def'
      bump(week, id, `${side}_${kind}`)
      if (side === 'def') bumpTeam(week, team, `def_${kind}`)
      if (side === 'st') bumpTeam(week, team, `st_${kind}`)
    }
    for (const i of [1, 2]) {
      const id = ID(get(f, `forced_fumble_player_${i}_player_id`))
      if (!id) continue
      bump(week, id, st ? 'st_ff' : 'def_ff')
      bumpTeam(week, get(f, `forced_fumble_player_${i}_team`), st ? 'st_ff' : 'def_ff')
    }
    // Fumbles by the ball carrier, on any play (muffed punts and return
    // fumbles included, as Sleeper counts them).
    for (const i of [1, 2]) {
      const fumbler = ID(get(f, `fumbled_${i}_player_id`))
      if (!fumbler) continue
      bump(week, fumbler, 'fum')
      const recoveredBy = get(f, `fumble_recovery_${i}_team`)
      const fumblerTeam = get(f, `fumbled_${i}_team`)
      if (recoveredBy && recoveredBy !== 'NA' && fumblerTeam && recoveredBy !== fumblerTeam) bump(week, fumbler, 'fum_lost')
    }
    for (const i of [1, 2]) {
      const id = ID(get(f, `fumble_recovery_${i}_player_id`))
      const team = get(f, `fumble_recovery_${i}_team`)
      const fumbler = get(f, `fumbled_${i}_team`)
      if (!id || !team || !fumbler || team === fumbler) continue
      bump(week, id, st ? 'st_fr' : 'def_fr')
      bumpTeam(week, team, st ? 'st_fr' : 'def_fr')
    }

    // Touchdowns not scored by the offense: returns on defense or special teams.
    const tdTeam = get(f, 'td_team')
    const scorer = ID(get(f, 'td_player_id'))
    if (get(f, 'touchdown') === '1' && tdTeam && tdTeam !== 'NA') {
      const returnTD = st || tdTeam !== posteam
      if (returnTD) {
        if (scorer) bump(week, scorer, st ? 'st_td' : 'def_td')
        bumpTeam(week, tdTeam, st ? 'st_td' : 'def_td')
      }
    }

    if (get(f, 'two_point_attempt') === '1') return
    const yards = n(get(f, 'yards_gained'))
    const td = get(f, 'touchdown') === '1' && get(f, 'td_team') === posteam
    if (playType === 'pass' && get(f, 'complete_pass') === '1') {
      const receiver = ID(get(f, 'receiver_player_id'))
      const passer = ID(get(f, 'passer_player_id'))
      if (receiver) {
        bump(week, receiver, recBucket(yards))
        if (td && yards >= 40) bump(week, receiver, 'rec_td_40p')
        if (td && yards >= 50) bump(week, receiver, 'rec_td_50p')
      }
      if (passer) {
        if (yards >= 40) bump(week, passer, 'pass_cmp_40p')
        if (td && yards >= 40) bump(week, passer, 'pass_td_40p')
        if (td && yards >= 50) bump(week, passer, 'pass_td_50p')
      }
    }
    if (playType === 'run') {
      const rusher = ID(get(f, 'rusher_player_id'))
      if (rusher) {
        if (yards >= 40) bump(week, rusher, 'rush_40p')
        if (td && yards >= 40) bump(week, rusher, 'rush_td_40p')
        if (td && yards >= 50) bump(week, rusher, 'rush_td_50p')
      }
    }
  }

  return { add, result: () => ({ players, teams }) }
}

/** The Sleeper keys a player's play-by-play counts set, replacing the weekly totals. */
export function pbpPlayerKeys(c) {
  if (!c) return {}
  const out = {}
  const put = (k, v) => { if (v) out[k] = v }
  // A tackle by an offensive player after a turnover still counts as IDP on Sleeper.
  const solo = (c.def_solo ?? 0) + (c.def_wa ?? 0) + (c.misc_solo ?? 0) + (c.misc_wa ?? 0)
  const ast = (c.def_ast ?? 0) + (c.misc_ast ?? 0)
  put('idp_tkl_solo', solo)
  put('idp_tkl_ast', ast)
  put('idp_tkl', solo + ast)
  put('fum', c.fum ?? 0)
  put('fum_lost', c.fum_lost ?? 0)
  put('st_tkl_solo', (c.st_solo ?? 0) + (c.st_wa ?? 0))
  // Sleeper's idp_ff counts a special-teams forced fumble too; its recoveries don't.
  put('idp_ff', (c.def_ff ?? 0) + (c.st_ff ?? 0))
  put('st_ff', c.st_ff ?? 0)
  put('idp_fum_rec', c.def_fr ?? 0)
  put('st_fum_rec', c.st_fr ?? 0)
  put('idp_def_td', c.def_td ?? 0)
  for (const k of ['rec_0_4', 'rec_5_9', 'rec_10_19', 'rec_20_29', 'rec_30_39', 'rec_40p', 'rec_td_40p', 'rec_td_50p',
    'pass_cmp_40p', 'pass_td_40p', 'pass_td_50p', 'rush_40p', 'rush_td_40p', 'rush_td_50p']) put(k, c[k] ?? 0)
  return out
}

/** Keys the play-by-play owns: cleared from the weekly line before pbpPlayerKeys fills them. */
export const PBP_OWNED_KEYS = ['idp_tkl_solo', 'idp_tkl_ast', 'idp_tkl', 'idp_ff', 'idp_fum_rec', 'idp_def_td', 'fum', 'fum_lost']
