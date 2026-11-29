// Scores saved IDP stream snapshots against what the defenders actually did.
// Pure functions — the CLI in scripts/idp-accuracy.mjs does the I/O.
//
// A snapshot is what the Stream screen froze (StreamStore.saveSnapshot): the
// league's IDP scoring and the ranked report, each row with expPts, floorP25
// and ceilingP75. Actual points use the snapshot's own scoring, so a league
// that pays 1.5 a solo tackle is graded in its own rules.

const SNAPSHOT_KEY = /(?:^|\/)snapshot-(.+)-(\d{4})-wk(\d+)-(\d+)(-pinned)?\.json$/

/**
 * Snapshots from an app export file (`items` = storage key → JSON text) or a
 * list of raw snapshot objects. Returns `{ leagueID, season, week, asOf, pinned, snapshot }`.
 */
export function extractSnapshots(input, folder = 'IDPStream') {
  const out = []
  if (input && typeof input === 'object' && input.items && typeof input.items === 'object') {
    for (const [key, text] of Object.entries(input.items)) {
      if (!key.includes(`/${folder}/`)) continue
      const m = SNAPSHOT_KEY.exec(key)
      if (!m) continue
      let snapshot
      try { snapshot = JSON.parse(text) } catch { continue }
      out.push({ leagueID: m[1], season: Number(m[2]), week: Number(m[3]), asOf: Number(m[4]) * 1000, pinned: Boolean(m[5]), snapshot })
    }
    return out
  }
  for (const snapshot of Array.isArray(input) ? input : [input]) {
    if (!snapshot || !snapshot.report) continue
    const m = typeof snapshot.id === 'string' ? /^snapshot-(.+)-\d{4}-wk\d+-\d+(?:-pinned)?$/.exec(snapshot.id) : null
    out.push({
      leagueID: m ? m[1] : 'unknown', season: snapshot.season, week: snapshot.week,
      asOf: typeof snapshot.asOf === 'number' ? snapshot.asOf : Date.parse(snapshot.asOf),
      pinned: Boolean(snapshot.pinned), snapshot,
    })
  }
  return out
}

/** One snapshot per league and week: the latest pinned one, else the latest auto-save. */
export function pickSnapshots(entries) {
  const best = new Map()
  for (const e of entries) {
    const key = `${e.leagueID}|${e.season}|${e.week}`
    const cur = best.get(key)
    const better = !cur || (e.pinned && !cur.pinned) || (e.pinned === cur.pinned && e.asOf > cur.asOf)
    if (better) best.set(key, e)
  }
  return [...best.values()].sort((a, b) => a.season - b.season || a.week - b.week || (a.leagueID < b.leagueID ? -1 : 1))
}

const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** IDPScoring field → the Sleeper stat key the app scores it from. */
const IDP_KEYS = {
  solo: 'idp_tkl_solo', ast: 'idp_tkl_ast', sack: 'idp_sack', tfl: 'idp_tkl_loss', pd: 'idp_pass_def',
  int: 'idp_int', ff: 'idp_ff', fr: 'idp_fum_rec', td: 'idp_def_td', qbHit: 'idp_qb_hit',
}

/**
 * Actual IDP fantasy points for one week stat line (the published `weekstats`
 * files, Sleeper's keys) under the snapshot's IDPScoring — the same lines and
 * keys the app scores, so special-teams tackles don't count here either.
 */
export function actualPoints(stats, s) {
  let total = 0
  for (const [field, key] of Object.entries(IDP_KEYS)) total += num(stats?.[key]) * num(s?.[field])
  return total
}

const normName = (n) => String(n ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[.'’-]/g, '').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/\s+/g, ' ').trim()

/**
 * Index one week's lines (a weekstats file's `lines`) by `season|week|sleeperID`,
 * and lines the crosswalk couldn't key (rookies, `gsis:`/`pfr:`) by name and team.
 */
export function indexStats(filesBySeasonWeek) {
  const out = new Map()
  for (const [seasonWeek, lines] of filesBySeasonWeek) {
    for (const l of lines) {
      const id = String(l.player_id)
      if (/^(gsis|pfr):/.test(id)) {
        const name = normName(`${l.player?.first_name ?? ''} ${l.player?.last_name ?? ''}`)
        out.set(`${seasonWeek}|name:${name}|${l.team}`, l)
      } else out.set(`${seasonWeek}|${id}`, l)
    }
  }
  return out
}

const median = (xs) => {
  if (!xs.length) return undefined
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/**
 * Grades one snapshot against the week's stat lines (see indexStats).
 * Rows with no stat line are counted as `noStatLine` and left out of the error
 * figures: nflverse omits a defender who recorded nothing, and that can't be
 * told apart from one who didn't dress.
 */
export function scoreSnapshot(entry, statsIndex, { top = 10 } = {}) {
  const { snapshot } = entry
  const rows = [...(snapshot.report?.ranked ?? [])]
  if (snapshot.report?.incumbent) rows.push(snapshot.report.incumbent)
  const graded = []
  let noStatLine = 0
  let unmatched = 0
  for (const p of rows) {
    if (!p.playerID) { unmatched++; continue }
    const sw = `${entry.season}|${entry.week}`
    const line = statsIndex.get(`${sw}|${p.playerID}`) ?? statsIndex.get(`${sw}|name:${normName(p.name)}|${p.team}`)
    if (!line) { noStatLine++; continue }
    const actual = actualPoints(line.stats, snapshot.scoring ?? {})
    graded.push({ id: p.id, name: p.name, rank: rows.indexOf(p) + 1, expPts: num(p.expPts), floor: num(p.floorP25), ceiling: num(p.ceilingP75), actual })
  }
  const n = graded.length
  const mae = n ? graded.reduce((a, g) => a + Math.abs(g.actual - g.expPts), 0) / n : undefined
  const inBand = n ? graded.filter((g) => g.actual >= g.floor && g.actual <= g.ceiling).length / n : undefined
  const topRows = graded.filter((g) => g.rank <= top)
  const topMedian = median(topRows.map((g) => g.actual))
  const first = graded.find((g) => g.rank === 1)
  return {
    leagueID: entry.leagueID, season: entry.season, week: entry.week, pinned: entry.pinned,
    graded: n, noStatLine, unmatched,
    mae, inBand,
    topPick: first ? { name: first.name, expPts: first.expPts, actual: first.actual } : undefined,
    topPickBeatMedian: first && topMedian !== undefined ? first.actual > topMedian : undefined,
    rows: graded,
  }
}

/** Totals across weeks: pooled MAE and band rate, and the top pick's record. */
export function summarize(results) {
  const all = results.flatMap((r) => r.rows)
  const n = all.length
  const decided = results.filter((r) => r.topPickBeatMedian !== undefined)
  return {
    weeks: results.length,
    graded: n,
    mae: n ? all.reduce((a, g) => a + Math.abs(g.actual - g.expPts), 0) / n : undefined,
    inBand: n ? all.filter((g) => g.actual >= g.floor && g.actual <= g.ceiling).length / n : undefined,
    topPickBeatMedian: decided.filter((r) => r.topPickBeatMedian).length,
    topPickWeeks: decided.length,
  }
}

const f1 = (v) => (v === undefined ? '—' : v.toFixed(1))
const pct = (v) => (v === undefined ? '—' : `${Math.round(v * 100)}%`)

/** A Markdown report. */
export function formatReport(results) {
  const total = summarize(results)
  const lines = [
    '# IDP stream accuracy',
    '',
    'Each week\'s frozen IDP stream (pinned before kickoff where there is one) graded against the published nflverse week stat lines the app itself scores (defensive plays only), in the league\'s own IDP scoring. "In band" is the share of defenders whose actual score landed between the P25 floor and the P75 ceiling: a calibrated band catches about half.',
    '',
    '| League | Season | Week | Snapshot | Graded | No stat line | Mean abs. error | In band | Top pick (proj → actual) | Top pick beat top-10 median |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ]
  for (const r of results) {
    const top = r.topPick ? `${r.topPick.name} (${f1(r.topPick.expPts)} → ${f1(r.topPick.actual)})` : '—'
    const beat = r.topPickBeatMedian === undefined ? '—' : r.topPickBeatMedian ? 'yes' : 'no'
    lines.push(`| ${r.leagueID} | ${r.season} | ${r.week} | ${r.pinned ? 'pinned' : 'auto'} | ${r.graded} | ${r.noStatLine} | ${f1(r.mae)} | ${pct(r.inBand)} | ${top} | ${beat} |`)
  }
  lines.push('', `**All weeks:** ${total.graded} defender-weeks over ${total.weeks} week(s). Mean absolute error ${f1(total.mae)} pts; ${pct(total.inBand)} landed inside the floor–ceiling band; the top pick beat the top-10 median in ${total.topPickBeatMedian} of ${total.topPickWeeks} week(s).`)
  return lines.join('\n')
}
