// Matches `gsis:…` stat lines (players the crosswalk doesn't know yet, mostly
// rookies) to Sleeper ids by normalized name and team. The app does the same
// against its own player list (src/data/nflverseWeekStats.ts); this copy lets
// the validator measure it.

const SUFFIX = /\b(jr|sr|ii|iii|iv|v)\b/g

/** Lines the crosswalk couldn't key by Sleeper id: `gsis:…` or `pfr:…`. */
export const isUnresolvedID = (id) => /^(gsis|pfr):/.test(String(id))

export function normalizeName(name) {
  return String(name ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[.'’-]/g, '')
    .replace(SUFFIX, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** `players`: Sleeper id → { full_name | first_name/last_name, team }. Returns name|team → id for unique pairs. */
export function nameTeamIndex(players) {
  const index = new Map()
  const dupes = new Set()
  for (const [id, p] of Object.entries(players)) {
    const name = normalizeName(p.full_name ?? `${p.first_name ?? ''} ${p.last_name ?? ''}`)
    if (!name || !p.team) continue
    const key = `${name}|${p.team}`
    if (index.has(key)) dupes.add(key)
    else index.set(key, id)
  }
  for (const k of dupes) index.delete(k)
  return index
}

/** Rewrites resolvable `gsis:` lines in place; returns how many were and weren't matched. */
export function resolveGsisLines(lines, index) {
  let matched = 0
  let unmatched = 0
  for (const l of lines) {
    if (!isUnresolvedID(l.player_id)) continue
    const name = normalizeName(`${l.player?.first_name ?? ''} ${l.player?.last_name ?? ''}`)
    const id = index.get(`${name}|${l.team}`)
    if (id) { l.player_id = id; matched++ } else unmatched++
  }
  return { matched, unmatched }
}

/**
 * A rookie can arrive twice — a stats line keyed `gsis:` and a snaps-only line
 * keyed `pfr:` — and resolve to the same Sleeper id. Merges such pairs: the
 * line with stats keeps its numbers and gains the other's snap counts.
 */
export function mergeDuplicateLines(lines) {
  const byID = new Map()
  const out = []
  for (const l of lines) {
    const prev = byID.get(l.player_id)
    if (!prev) { byID.set(l.player_id, l); out.push(l); continue }
    for (const [k, v] of Object.entries(l.stats)) if (prev.stats[k] === undefined) prev.stats[k] = v
  }
  return out
}
