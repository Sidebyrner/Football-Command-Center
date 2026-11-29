// Compares nflverse-built stat lines with Sleeper's own, key by key and in
// fantasy points under a set of scorings. Pure — scripts/validate-weekstats.mjs
// does the downloads.

/** Sleeper's default scorings plus typical IDP, kicker and DEF settings. */
export const PRESETS = {
  half_ppr: {
    pass_yd: 0.04, pass_td: 4, pass_int: -1, pass_2pt: 2, rush_yd: 0.1, rush_td: 6, rush_2pt: 2,
    rec: 0.5, rec_yd: 0.1, rec_td: 6, rec_2pt: 2, fum_lost: -2, st_td: 6,
    fgm_0_19: 3, fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, fgm_50p: 5, xpm: 1, fgmiss: -1, xpmiss: -1,
    sack: 1, int: 2, fum_rec: 2, def_td: 6, safe: 2, blk_kick: 2, def_st_td: 6, ff: 1,
    pts_allow_0: 10, pts_allow_1_6: 7, pts_allow_7_13: 4, pts_allow_14_20: 1, pts_allow_21_27: 0, pts_allow_28_34: -1, pts_allow_35p: -4,
  },
  idp: {
    idp_tkl_solo: 1, idp_tkl_ast: 0.5, idp_sack: 4, idp_int: 3, idp_ff: 3, idp_fum_rec: 2,
    idp_def_td: 6, idp_pass_def: 1, idp_tkl_loss: 1, idp_qb_hit: 0.5, idp_safe: 2, idp_blk_kick: 2,
  },
}

/** Keys that describe a player rather than score him, or that we never build. */
const SKIP = (k) => k.startsWith('pts_') && !k.startsWith('pts_allow') || k.startsWith('pos_rank') || k.startsWith('fan_pts') ||
  ['gs', 'pass_rtg', 'pass_ypa', 'pass_ypc', 'rec_ypr', 'rec_ypt', 'rush_ypa', 'cmp_pct', 'fgm_pct', 'kr_ypa', 'pr_ypa', 'def_kr_ypa', 'def_pr_ypa', 'kick_pts', 'anytime_tds', 'rush_rec_yd'].includes(k)

const score = (stats, scoring) => Object.entries(scoring).reduce((a, [k, rate]) => a + (stats[k] ?? 0) * rate, 0)

/**
 * `sleeper` and `ours` are arrays of Sleeper-shaped lines for one week.
 * Returns per-key agreement, per-scoring point gaps and the worst lines.
 */
export function compareWeek(sleeper, ours, scorings = PRESETS, { tolerance = 0.1 } = {}) {
  const byID = new Map(ours.map((l) => [l.player_id, l]))
  const keys = new Map()
  const tally = (k, same) => {
    const t = keys.get(k) ?? { compared: 0, same: 0, examples: [] }
    t.compared++
    if (same) t.same++
    keys.set(k, t)
    return t
  }
  const points = Object.fromEntries(Object.keys(scorings).map((s) => [s, { lines: 0, within: 0, within1: 0, worst: [] }]))
  let compared = 0
  let missing = 0
  const missingExamples = []
  for (const s of sleeper) {
    const st = s.stats ?? {}
    if (!(st.gp > 0)) continue
    const mine = byID.get(s.player_id)
    if (!mine) {
      missing++
      if (missingExamples.length < 15) missingExamples.push(`${s.player_id} ${s.player?.first_name ?? ''} ${s.player?.last_name ?? ''} (${s.player?.position ?? '?'})`)
      continue
    }
    compared++
    const m = mine.stats
    for (const k of new Set([...Object.keys(st), ...Object.keys(m)])) {
      if (SKIP(k)) continue
      const a = st[k] ?? 0
      const b = m[k] ?? 0
      if (a === 0 && b === 0) continue
      const t = tally(k, Math.abs(a - b) < 1e-6)
      if (Math.abs(a - b) >= 1e-6 && t.examples.length < 5) t.examples.push(`${s.player_id} ${s.player?.position ?? ''}: sleeper ${a} vs nflverse ${b}`)
    }
    for (const [name, scoring] of Object.entries(scorings)) {
      const a = score(st, scoring)
      const b = score(m, scoring)
      if (a === 0 && b === 0) continue
      const p = points[name]
      p.lines++
      if (Math.abs(a - b) <= 1 + 1e-9) p.within1++
      if (Math.abs(a - b) <= tolerance) p.within++
      else p.worst.push({ id: s.player_id, pos: s.player?.position, sleeper: Math.round(a * 100) / 100, nflverse: Math.round(b * 100) / 100 })
    }
  }
  for (const p of Object.values(points)) p.worst = p.worst.sort((x, y) => Math.abs(y.sleeper - y.nflverse) - Math.abs(x.sleeper - x.nflverse)).slice(0, 8)
  return { compared, missing, missingExamples, keys, points }
}

/** Folds several weeks' results into one. */
export function mergeResults(results) {
  const keys = new Map()
  const points = {}
  let compared = 0
  let missing = 0
  const missingExamples = []
  for (const r of results) {
    compared += r.compared
    missing += r.missing
    missingExamples.push(...r.missingExamples.slice(0, 5))
    for (const [k, t] of r.keys) {
      const cur = keys.get(k) ?? { compared: 0, same: 0, examples: [] }
      cur.compared += t.compared
      cur.same += t.same
      cur.examples.push(...t.examples.slice(0, 5 - cur.examples.length))
      keys.set(k, cur)
    }
    for (const [name, p] of Object.entries(r.points)) {
      const cur = points[name] ?? { lines: 0, within: 0, within1: 0, worst: [] }
      cur.lines += p.lines
      cur.within += p.within
      cur.within1 += p.within1
      cur.worst.push(...p.worst)
      points[name] = cur
    }
  }
  for (const p of Object.values(points)) p.worst = p.worst.sort((x, y) => Math.abs(y.sleeper - y.nflverse) - Math.abs(x.sleeper - x.nflverse)).slice(0, 8)
  return { compared, missing, missingExamples: missingExamples.slice(0, 20), keys, points }
}

const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—')

export function formatComparison(r, { weeks, gate = 0.99 } = {}) {
  const lines = ['# nflverse stat lines vs Sleeper', '', `Weeks: ${weeks.join(', ')}. Lines compared: ${r.compared}. Sleeper lines with no nflverse line: ${r.missing}.`, '', '## Fantasy points', '', '| Scoring | Lines scored | Within 0.1 pt | Within 1 pt | Gate |', '|---|---|---|---|---|']
  let pass = true
  for (const [name, p] of Object.entries(r.points)) {
    const ok = p.lines === 0 || p.within / p.lines >= gate
    if (!ok) pass = false
    lines.push(`| ${name} | ${p.lines} | ${pct(p.within, p.lines)} | ${pct(p.within1, p.lines)} | ${ok ? 'pass' : 'FAIL'} |`)
  }
  lines.push('', '## Keys that differ (agreement under 99%)', '', '| Key | Lines with the key | Agree | Examples |', '|---|---|---|---|')
  const rows = [...r.keys.entries()].filter(([, t]) => t.same / t.compared < 0.99).sort((a, b) => b[1].compared - a[1].compared)
  for (const [k, t] of rows) lines.push(`| ${k} | ${t.compared} | ${pct(t.same, t.compared)} | ${t.examples.slice(0, 2).join('; ')} |`)
  lines.push('', '## Biggest point gaps', '')
  for (const [name, p] of Object.entries(r.points)) {
    if (!p.worst.length) continue
    lines.push(`- **${name}:** ` + p.worst.map((w) => `${w.id} (${w.pos}) ${w.sleeper} vs ${w.nflverse}`).join('; '))
  }
  if (r.missingExamples.length) lines.push('', `Missing examples: ${r.missingExamples.join('; ')}`)
  lines.push('', `**Gate (${Math.round(gate * 100)}% of lines within 0.1 pt under every scoring): ${pass ? 'PASS' : 'FAIL'}**`)
  return { text: lines.join('\n'), pass }
}
