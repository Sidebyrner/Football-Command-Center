/**
 * Does the app decide the same things on nflverse stat lines as on Sleeper's?
 *
 * Runs the real models — all seven streams and Sit/Start — twice for each
 * decision week, once with Sleeper's stats route and once with the published
 * nflverse weekstats files, on one representative league, and writes the
 * differences to docs/CORE_COMPARISON.md.
 *
 *   node scripts/compare-core.mjs --cache <dir with sleeper-2026-{w}.json and players.json> [--weeks 3-12]
 *
 * Development only: it reads Sleeper's stats route (recorded by
 * scripts/validate-weekstats.mjs) to compare against.
 */
import { describe, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { Cache, MemoryStore } from '@data/cache'
import { StaticDataStore, type StaticResource } from '@data/StaticDataStore'
import { LeagueContextLoader } from '@models/league/LeagueContextLoader'
import { SitStartModel, type LineupBasis } from '@models/lineup/SitStartModel'
import { IDPStreamScreenModel } from '@models/streams/IDPStreamKind'
import { QBStreamScreenModel } from '@models/streams/QBStreamKind'
import { RBStreamScreenModel } from '@models/streams/RBStreamKind'
import { WRStreamScreenModel } from '@models/streams/WRStreamKind'
import { TEStreamScreenModel } from '@models/streams/TEStreamKind'
import { KStreamScreenModel } from '@models/streams/KStreamKind'
import { DSTStreamScreenModel } from '@models/streams/DSTStreamKind'
import { MemoryStreamStorage, StreamStore } from '@models/streams/StreamStore'
import { CURRENT_SOURCES, PUBLIC_SOURCES, type DataSources } from '../../src/config/dataSources'
import { GradeContext } from '@models/player/GradeContext'
import { gradeTier } from '@core/PlayerGrade'
import { makeHarness, standardTransport, TestClock } from '../appHarness'
import type { StubTransport } from '../stubTransport'

const ROOT = join(__dirname, '..', '..')
const CACHE = process.env.COMPARE_CACHE ?? ''
const [LO = 3, HI = LO] = (process.env.COMPARE_WEEKS ?? '3-12').split('-').map(Number)
const SEASON = 2026

/**
 * Today's app against the full public profile. Rotowire is off in both runs so
 * streams and Sit/Start compare like for like (the public build has no Rotowire
 * to compare against); the public run also drops the restricted PFR/QBR columns,
 * which only the grades read.
 */
const SLEEPER: DataSources = { ...CURRENT_SOURCES, licensedInsights: false }
const NFLVERSE: DataSources = { ...PUBLIC_SOURCES }

/** Half-PPR offense, standard K and DEF, a common IDP set — every key family the models read. */
const SCORING = {
  pass_yd: 0.04, pass_td: 4, pass_int: -1, pass_2pt: 2, rush_yd: 0.1, rush_td: 6, rush_2pt: 2,
  rec: 0.5, rec_yd: 0.1, rec_td: 6, rec_2pt: 2, fum_lost: -2, st_td: 6,
  fgm_0_19: 3, fgm_20_29: 3, fgm_30_39: 3, fgm_40_49: 4, fgm_50p: 5, xpm: 1, fgmiss: -1, xpmiss: -1,
  sack: 1, int: 2, fum_rec: 2, def_td: 6, safe: 2, blk_kick: 2, def_st_td: 6, ff: 1,
  pts_allow_0: 10, pts_allow_1_6: 7, pts_allow_7_13: 4, pts_allow_14_20: 1, pts_allow_21_27: 0, pts_allow_28_34: -1, pts_allow_35p: -4,
  idp_tkl_solo: 1, idp_tkl_ast: 0.5, idp_sack: 4, idp_int: 3, idp_ff: 3, idp_fum_rec: 2,
  idp_def_td: 6, idp_pass_def: 1, idp_tkl_loss: 1, idp_qb_hit: 0.5, idp_safe: 2, idp_blk_kick: 2,
}
const SLOTS = ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'K', 'DEF', 'DL', 'LB', 'DB', 'IDP_FLEX', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN', 'BN']

type SleeperPlayer = { full_name?: string; position?: string; team?: string; active?: boolean; search_rank?: number }

/** A realistic roster: the best-ranked active players at each position. */
function pickRoster(players: Record<string, SleeperPlayer>): string[] {
  const counts: Record<string, number> = { QB: 2, RB: 4, WR: 5, TE: 2, K: 1, DE: 1, DT: 1, LB: 2, CB: 1, S: 1 }
  const out: string[] = []
  const ranked = Object.entries(players)
    .filter(([, p]) => p.active && p.team && typeof p.search_rank === 'number')
    .sort((a, b) => (a[1].search_rank ?? 1e9) - (b[1].search_rank ?? 1e9))
  for (const [id, p] of ranked) {
    const pos = p.position ?? ''
    if ((counts[pos] ?? 0) > 0) { out.push(id); counts[pos]!-- }
  }
  out.push('BUF')
  return out
}

function transport(stateWeek: number, playersJSON: string, roster: string[]): StubTransport {
  const t = standardTransport()
  t.override('/state/nfl', JSON.stringify({ week: stateWeek, season: String(SEASON), season_type: 'regular' }))
  t.replace('/league/L1', JSON.stringify({
    league_id: 'L1', name: 'Comparison League', season: String(SEASON), total_rosters: 2,
    roster_positions: SLOTS, scoring_settings: SCORING,
    settings: { waiver_type: 2, waiver_budget: 100, waiver_day_of_week: 2 },
  }))
  t.replace('/league/L1/rosters', JSON.stringify([
    { roster_id: 1, owner_id: 'u1', players: roster, starters: roster.slice(0, 13) },
    { roster_id: 2, owner_id: 'u2', players: [], starters: [] },
  ]))
  t.replace('/players/nfl', playersJSON)
  // Longest path first: the stub matches by substring, so wk1 would also catch wk10.
  for (let w = 18; w >= 1; w--) {
    const file = join(CACHE, `sleeper-${SEASON}-${w}.json`)
    if (existsSync(file)) t.json(`/stats/nfl/${SEASON}/${w}?`, readFileSync(file, 'utf8'))
  }
  return t
}

/** The site's data files from public/data, by the names the app asks for. */
async function siteFiles(r: StaticResource): Promise<unknown | undefined> {
  const name = r.remotePath
  // Both runs see the same weeks: no nflverse week the Sleeper recording lacks.
  const wk = /^weekstats\/(\d+)-wk(\d+)\.json$/.exec(name)
  if (wk && !existsSync(join(CACHE, `sleeper-${wk[1]}-${wk[2]}.json`))) return undefined
  const path = join(ROOT, 'public', 'data', name)
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined
}

function loader(t: StubTransport, sources: DataSources): LeagueContextLoader {
  const { sleeper } = makeHarness(t)
  const staticData = new StaticDataStore({ cache: new Cache(new MemoryStore()), transport: t, baseURL: null, bundled: siteFiles, restrictedData: sources.restrictedData })
  return new LeagueContextLoader(sleeper, staticData, TestClock.beforeKickoffs, 60_000, undefined, undefined, sources)
}

const STREAMS = {
  QB: QBStreamScreenModel, RB: RBStreamScreenModel, WR: WRStreamScreenModel, TE: TEStreamScreenModel,
  K: KStreamScreenModel, DST: DSTStreamScreenModel, IDP: IDPStreamScreenModel,
} as const

interface Row { id: string; name: string; floor: number; exp: number; ceil: number }

async function streamTop(kind: keyof typeof STREAMS, l: LeagueContextLoader): Promise<Row[]> {
  const Model = STREAMS[kind]
  const m = new Model(l, new StreamStore({ directory: 'compare', storage: new MemoryStreamStorage() }))
  await m.load('L1', 1)
  return (m.report?.ranked ?? []).slice(0, 10).map((p) => ({ id: p.id, name: p.name, floor: p.floorP25, exp: p.expPts, ceil: p.ceilingP75 }))
}

async function lineup(l: LeagueContextLoader, basis: LineupBasis): Promise<{ slot: string; id?: string; name?: string }[]> {
  const m = new SitStartModel(l)
  m.basis = basis
  await m.load('L1', 1)
  return m.lineup.map((s) => ({ slot: `${s.index}:${s.slot}`, id: s.playerID, name: s.name }))
}

const f1 = (v: number) => v.toFixed(1)

/** Grades for the roster's offensive players (the grades that read PFR/QBR). */
async function grades(l: LeagueContextLoader, ids: string[]): Promise<Map<string, { score?: number; tier?: string; name: string }>> {
  const context = await l.load({ leagueID: 'L1', userRosterID: 1 })
  const g = GradeContext.build(context)
  const out = new Map<string, { score?: number; tier?: string; name: string }>()
  for (const id of ids) {
    const grade = g.grade(id)
    if (grade) out.set(id, { score: grade.score, tier: gradeTier(grade), name: context.playerName(id) ?? id })
  }
  return out
}

describe.skipIf(!CACHE)('core decisions: Sleeper stats vs nflverse lines', () => {
  it(`weeks ${LO}-${HI}`, async () => {
    const playersJSON = readFileSync(join(CACHE, 'players.json'), 'utf8')
    const roster = pickRoster(JSON.parse(playersJSON) as Record<string, SleeperPlayer>)
    const out: string[] = [
      '# Core decisions: Sleeper stats vs nflverse lines', '',
      `Season ${SEASON}, decision weeks ${LO}–${HI} (stats through the week before). One league: half-PPR, standard K/DEF, common IDP scoring, a ${roster.length}-player roster of top-ranked players. Each row compares today's app (Sleeper's stats route, all data) with the public build (published nflverse weekstats files, no Pro Football Reference or ESPN QBR). Rotowire is off in both, since the public build has none to compare.`, '',
    ]
    const tally = { streamWeeks: 0, top5Same: 0, top1Same: 0, slotWeeks: 0, slotSame: 0 }
    const streamDiffs: string[] = []
    const slotDiffs: string[] = []
    const gradeTally = { n: 0, gap: 0, sameTier: 0 }
    const gradeDiffs: string[] = []
    const perKind: Record<string, { weeks: number; top5: number; top1: number; projGap: number; n: number }> = {}

    for (let week = LO; week <= HI; week++) {
      const a = loader(transport(week, playersJSON, roster), SLEEPER)
      const b = loader(transport(week, playersJSON, roster), NFLVERSE)
      for (const kind of Object.keys(STREAMS) as (keyof typeof STREAMS)[]) {
        const [x, y] = await Promise.all([streamTop(kind, a), streamTop(kind, b)])
        const k = (perKind[kind] ??= { weeks: 0, top5: 0, top1: 0, projGap: 0, n: 0 })
        k.weeks++; tally.streamWeeks++
        const top5x = x.slice(0, 5).map((r) => r.id)
        const top5y = y.slice(0, 5).map((r) => r.id)
        const sameSet = top5x.length === top5y.length && top5x.every((id) => top5y.includes(id))
        if (sameSet) { k.top5++; tally.top5Same++ }
        if (x[0]?.id === y[0]?.id) { k.top1++; tally.top1Same++ }
        for (const r of x) {
          const o = y.find((q) => q.id === r.id)
          if (o) { k.projGap += Math.abs(r.exp - o.exp); k.n++ }
        }
        if (!sameSet) {
          streamDiffs.push(`- Week ${week} ${kind}: Sleeper top 5 ${x.slice(0, 5).map((r) => `${r.name} ${f1(r.exp)}`).join(', ')} · nflverse top 5 ${y.slice(0, 5).map((r) => `${r.name} ${f1(r.exp)}`).join(', ')}`)
        }
      }
      const [ga, gb] = await Promise.all([grades(a, roster), grades(b, roster)])
      for (const [id, x] of ga) {
        const y = gb.get(id)
        if (x.score === undefined || y?.score === undefined) continue
        gradeTally.n++
        gradeTally.gap += Math.abs(x.score - y.score)
        if (x.tier === y.tier) gradeTally.sameTier++
        else gradeDiffs.push(`- Week ${week} ${x.name}: ${f1(x.score)} (${x.tier ?? '—'}) → ${f1(y.score)} (${y.tier ?? '—'})`)
      }
      for (const basis of ['thisSeason', 'commandCenter'] as LineupBasis[]) {
        const [x, y] = await Promise.all([lineup(a, basis), lineup(b, basis)])
        for (const s of x) {
          tally.slotWeeks++
          const o = y.find((q) => q.slot === s.slot)
          if (o?.id === s.id) tally.slotSame++
          else slotDiffs.push(`- Week ${week} ${basis} ${s.slot}: Sleeper ${s.name ?? '—'} · nflverse ${o?.name ?? '—'}`)
        }
      }
    }

    const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—')
    out.push('## Streams', '', '| Stream | Weeks | Same top-5 set | Same #1 | Mean projection gap (pts) |', '|---|---|---|---|---|')
    for (const [kind, k] of Object.entries(perKind)) out.push(`| ${kind} | ${k.weeks} | ${pct(k.top5, k.weeks)} | ${pct(k.top1, k.weeks)} | ${k.n ? (k.projGap / k.n).toFixed(2) : '—'} |`)
    out.push('', `**All streams:** same top-5 set in ${pct(tally.top5Same, tally.streamWeeks)} of stream-weeks; same #1 in ${pct(tally.top1Same, tally.streamWeeks)}.`)
    out.push('', '## Sit/Start', '', `Same player in ${pct(tally.slotSame, tally.slotWeeks)} of ${tally.slotWeeks} slot-weeks (bases: this season's points per game, Command Center projection).`)
    out.push('', '## Player grades', '', gradeTally.n
      ? `${gradeTally.n} player-weeks graded on both. Mean change ${(gradeTally.gap / gradeTally.n).toFixed(1)} points (0–100 scale); same tier in ${pct(gradeTally.sameTier, gradeTally.n)}. The public run drops Pro Football Reference and ESPN QBR inputs, so running back and quarterback grades rest on fewer metrics.`
      : 'No grades to compare.')
    const gate = tally.top5Same / tally.streamWeeks >= 0.95 && tally.slotSame / tally.slotWeeks >= 0.95
    out.push('', `**Gate (95% same top-5 and same Sit/Start picks): ${gate ? 'PASS' : 'FAIL'}**`)
    out.push('', '## Every difference', '', '### Streams', '', ...(streamDiffs.length ? streamDiffs : ['None.']), '', '### Sit/Start', '', ...(slotDiffs.length ? slotDiffs : ['None.']), '', '### Grade tier changes', '', ...(gradeDiffs.length ? gradeDiffs : ['None.']))
    writeFileSync(join(ROOT, 'docs', 'CORE_COMPARISON.md'), out.join('\n') + '\n')
    console.log(out.slice(0, 30).join('\n'))
  }, 600_000)
})
