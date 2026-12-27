// Command Center glue: feeds Sleeper stat lines and the Football-Command-Center
// data branch into the vendored engines (dist/core.mjs, built from ./core).
//
// Scoring path: Sleeper's own weekly stat lines × the league's scoring_settings
// (SleeperStatScoring). That's exact for every key Sleeper tracks — long-play
// bonuses, kicks by distance, IDP solo/assisted tackles, team defense — which
// the nflverse weekly file can't express.

import fs from "node:fs/promises";
import {
  projectCommandCenter, scoreSleeperStats, computeDvP, facing, dvpCell,
  baselineLines, observedFlexDemand, parseSlots, positionFromSleeper, nflverseTeam, roundHalfUp,
  robustPace, correctProjectedStats, InjuryReportFile,
} from "./dist/core.mjs";

const {
  SLEEPER_INSIGHTS = "https://api.sleeper.app", // stats + projections live outside /v1
  FC_DATA_URL = "https://raw.githubusercontent.com/Sidebyrner/Football-Command-Center/data",
  CACHE_DIR = "/data",
} = process.env;

const HOUR = 3600_000;
const POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF", "LB", "DL", "DB"];
const POS_QUERY = POSITIONS.map((p) => `&position%5B%5D=${p}`).join("");

// ---------- caching ----------
const mem = new Map(); // key -> { at, value }
async function cached(key, ttlMs, load, { disk = false } = {}) {
  const hit = mem.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const file = `${CACHE_DIR}/cache/${key.replace(/[^a-z0-9_.-]/gi, "_")}.json`;
  if (disk) {
    try {
      const stat = await fs.stat(file);
      if (Date.now() - stat.mtimeMs < ttlMs) {
        const value = JSON.parse(await fs.readFile(file, "utf8"));
        mem.set(key, { at: stat.mtimeMs, value });
        return value;
      }
    } catch { /* not cached yet */ }
  }
  const value = await load();
  mem.set(key, { at: Date.now(), value });
  if (disk) {
    await fs.mkdir(`${CACHE_DIR}/cache`, { recursive: true }).catch(() => {});
    await fs.writeFile(file, JSON.stringify(value)).catch(() => {});
  }
  return value;
}

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

// ---------- sources ----------
/** One week of Sleeper actuals, trimmed to what scoring needs. */
export function weekStats(season, week, currentWeek) {
  const age = currentWeek - week; // stat corrections land within ~2 weeks
  const ttl = age > 2 ? 365 * 24 * HOUR : age > 0 ? 12 * HOUR : HOUR;
  return cached(`stats-${season}-w${week}`, ttl, async () => {
    const rows = await getJSON(`${SLEEPER_INSIGHTS}/stats/nfl/${season}/${week}?season_type=regular${POS_QUERY}&order_by=pts_std`);
    return rows.map((r) => ({ id: r.player_id, week: r.week ?? week, team: r.team, opp: r.opponent, stats: r.stats ?? {} }));
  }, { disk: true });
}

/** Sleeper's own projections for a week. */
export function weekProjections(season, week) {
  return cached(`proj-${season}-w${week}`, 3 * HOUR, async () => {
    const rows = await getJSON(`${SLEEPER_INSIGHTS}/projections/nfl/${season}/${week}?season_type=regular${POS_QUERY}&order_by=pts_std`);
    return Object.fromEntries(rows.map((r) => [r.player_id, r.stats ?? {}]));
  });
}

/** A file from the Command Center data branch (refreshed by GitHub Action twice daily). */
export function dataFile(path) {
  return cached(`fc-${path}`, 6 * HOUR, () => getJSON(`${FC_DATA_URL}/${path}`), { disk: true });
}

const played = (s) => (s.gp ?? 0) > 0 || (s.off_snp ?? 0) > 0 || (s.def_snp ?? 0) > 0 || (s.st_snp ?? 0) > 0;

// ---------- schedule ----------
/** nflverse team code → { opp, home, spread, total, implied, kickoff } for one week. */
function weekGames(schedule, week) {
  const out = new Map();
  for (const g of schedule?.byWeek?.[String(week)] ?? []) {
    const total = g.totalLine, spread = g.spreadLine; // nflverse: spread > 0 means home favored
    const imp = (sign) => (total != null && spread != null ? roundHalfUp(total / 2 + (sign * spread) / 2, 1) : null);
    const when = [g.kickoff, g.time].filter(Boolean).join(" ");
    out.set(g.home, { opp: g.away, home: true, spread, total, implied: imp(1), kickoff: when });
    out.set(g.away, { opp: g.home, home: false, spread: spread != null ? -spread : null, total, implied: imp(-1), kickoff: when });
  }
  return out;
}

export async function weekContext(week) {
  const schedule = await dataFile("schedule-2026.json");
  const games = (schedule.byWeek?.[String(week)] ?? []).map((g) => {
    const m = weekGames({ byWeek: { [week]: [g] } }, week);
    return {
      away: g.away, home: g.home, kickoff: [g.kickoff, g.time].filter(Boolean).join(" "),
      home_spread: g.spreadLine != null ? -g.spreadLine : null, total: g.totalLine,
      implied_away: m.get(g.away).implied, implied_home: m.get(g.home).implied,
    };
  });
  const playing = new Set(games.flatMap((g) => [g.away, g.home]));
  const teams = new Set(Object.values(schedule.byWeek ?? {}).flat().flatMap((g) => [g.home, g.away]));
  return {
    week, games,
    byes: [...teams].filter((t) => !playing.has(t)).sort(),
    note: "Team codes are nflverse (LA = Rams). Lines come from the Command Center data branch and lag live odds by up to 12h.",
  };
}

// ---------- league model ----------
/**
 * Everything a projection needs for one league, built once and cached 30 min:
 * scored season lines, defense-vs-position, replacement lines, usage, schedule.
 */
export function leagueModel(leagueId, { sleeper, getPlayers }) {
  return cached(`model-${leagueId}`, 0.5 * HOUR, async () => {
    const [lg, rosters, users, state, db, schedule, usage, ids, injuries] = await Promise.all([
      sleeper(`/league/${leagueId}`), sleeper(`/league/${leagueId}/rosters`), sleeper(`/league/${leagueId}/users`),
      sleeper(`/state/nfl`), getPlayers(), dataFile("schedule-2026.json"), dataFile("usage-2026.json"), dataFile("player-ids.json"),
      dataFile("injuries-2026.json").catch(() => undefined),
    ]);
    const season = Number(state.season);
    const currentWeek = state.season_type === "regular" ? Number(state.week) : 19;
    const lastWeek = Math.min(18, (lg.settings?.playoff_week_start ?? 15) + 2); // playoffs: 3 weeks from playoff_week_start
    const scoring = lg.scoring_settings ?? {};
    const posOf = (id) => (db[id] ? positionFromSleeper(db[id].position) ?? positionFromSleeper(db[id].fantasy_positions?.[0]) : /^[A-Z]{2,3}$/.test(id) ? "DEF" : undefined);

    // Scored lines this season, completed weeks only.
    const weeks = [];
    for (let w = 1; w < Math.min(currentWeek, 19); w++) weeks.push(w);
    const perWeek = await Promise.all(weeks.map((w) => weekStats(season, w, currentWeek).catch(() => [])));
    const lines = new Map(); // id -> [{week, team, opp, points, components, stats}]
    const facings = [];
    for (const rows of perWeek) {
      for (const r of rows) {
        if (!played(r.stats)) continue;
        const scored = scoreSleeperStats(r.stats, scoring);
        const line = { week: r.week, team: r.team, opp: r.opp, points: scored.points, components: scored.components, stats: r.stats };
        if (!lines.has(r.id)) lines.set(r.id, []);
        lines.get(r.id).push(line);
        const pos = posOf(r.id);
        if (pos && r.opp) facings.push(facing(r.week, pos, r.opp, scored.points));
      }
    }
    for (const l of lines.values()) l.sort((a, b) => a.week - b.week);
    const dvp = computeDvP(facings, new Set(POSITIONS));

    // Replacement lines: Nth-best season pace, N = league starters incl. observed flex use.
    const template = parseSlots(lg.roster_positions);
    const lineups = rosters.map((r) => (r.starters ?? []).map(posOf));
    const flexDemand = observedFlexDemand(template, lineups);
    const byPos = {};
    for (const [id, l] of lines) {
      const pos = posOf(id);
      if (!pos || l.length < 3) continue;
      (byPos[pos] ??= []).push(l.reduce((s, x) => s + x.points, 0) / l.length);
    }
    const baselines = baselineLines(byPos, template, rosters.length, flexDemand);

    // Expected fantasy points (usage) per Sleeper id, via the dynastyprocess id map.
    const xfpCol = usage.fields?.indexOf("xfp") ?? -1;
    const xfpByGsis = new Map();
    if (xfpCol >= 0) for (const [gsis, tuples] of Object.entries(usage.players ?? {})) {
      xfpByGsis.set(gsis, tuples.map((t) => ({ week: t[0], xfp: t[xfpCol] })).filter((x) => typeof x.xfp === "number").sort((a, b) => a.week - b.week));
    }
    const gsisOf = (id) => ids.players?.[id]?.gsisId;
    const usageLoaded = xfpCol >= 0;

    // League scale (app: LeagueScale): Σ league points ÷ Σ full-PPR xFP per position,
    // over player-weeks with both a played Sleeper line and an xFP row.
    const scalePts = {}, scaleX = {};
    for (const [id, l] of lines) {
      const pos = posOf(id);
      const xs = xfpByGsis.get(gsisOf(id));
      if (!pos || !xs?.length) continue;
      const byWeek = new Map(xs.map((x) => [x.week, x.xfp]));
      for (const line of l) {
        const x = byWeek.get(line.week);
        if (x === undefined) continue;
        scalePts[pos] = (scalePts[pos] ?? 0) + line.points;
        scaleX[pos] = (scaleX[pos] ?? 0) + x;
      }
    }
    const leagueScale = Object.fromEntries(Object.entries(scaleX).filter(([, x]) => x > 0).map(([pos, x]) => [pos, scalePts[pos] / x]));

    // This week's official injury report, by gsis id (app: practiceReports).
    let injuryReports = new Map();
    try { if (injuries) injuryReports = new InjuryReportFile(injuries).reportsByPlayer(currentWeek); } catch { /* malformed file: no designations */ }

    const owner = new Map();
    for (const r of rosters) {
      const u = users.find((x) => x.user_id === r.owner_id);
      const name = u?.metadata?.team_name || u?.display_name || `roster ${r.roster_id}`;
      for (const p of r.players ?? []) owner.set(p, name);
    }

    return { lg, rosters, users, db, season, currentWeek, lastWeek, scoring, schedule, lines, dvp, baselines, xfpByGsis, gsisOf, posOf, owner, usage, usageLoaded, leagueScale, injuryReports };
  });
}

// ---------- projection ----------
const mean = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : undefined);

export async function projectPlayer(model, id, week) {
  const { db, lines, dvp, baselines, xfpByGsis, gsisOf, posOf, schedule, lastWeek, season, scoring, leagueScale, injuryReports, usageLoaded, currentWeek } = model;
  const p = db[id];
  const pos = posOf(id);
  const team = nflverseTeam(p?.team ?? (pos === "DEF" ? id : undefined));
  const played = lines.get(id) ?? [];
  const rawPPG = mean(played.map((l) => l.points));
  // Robust pace (3+ games): one huge week can't carry the season.
  const pace = robustPace(played.map((l) => ({ week: l.week, points: l.points })));
  const ppg = pace?.robustMean ?? rawPPG;

  const xfp = xfpByGsis.get(gsisOf(id)) ?? [];
  const seasonX = mean(xfp.map((x) => x.xfp));
  const recentX = mean(xfp.slice(-4).map((x) => x.xfp));

  const games = weekGames(schedule, week);
  const game = team ? games.get(team) : undefined;
  const cell = game ? dvpCell(dvp, game.opp, pos) : undefined;
  const average = pos ? dvp.leagueAverage[pos] : undefined;
  const averageImplied = mean([...games.values()].map((g) => g.implied).filter((x) => x != null));
  // The injury report is this week's; don't apply it to other weeks.
  const designation = week === currentWeek ? injuryReports.get(gsisOf(id))?.designation : undefined;
  const defAllowed = pos === "DEF" && game ? dvpCell(dvp, game.opp, "DEF")?.perGame : undefined;

  const remaining = [];
  let remainingGames = 0;
  for (let w = week + 1; w <= lastWeek; w++) {
    const g = team ? weekGames(schedule, w).get(team) : undefined;
    if (!g) continue;
    remainingGames++;
    const allowed = dvpCell(dvp, g.opp, pos)?.perGame;
    if (allowed !== undefined && average !== undefined) remaining.push({ allowed, average });
  }

  const proj = projectCommandCenter({
    position: pos,
    thisSeasonPointsPerGame: ppg,
    thisSeasonGames: played.length,
    thisSeasonRawPointsPerGame: rawPPG,
    thisSeasonPace: pace,
    replacementLine: pos ? baselines[pos]?.replacementLine : undefined,
    expectedPointsRecent: recentX,
    expectedPointsSeason: seasonX,
    expectedPointsWeeks: xfp.length,
    leagueScale: pos ? leagueScale[pos] : undefined,
    usageLoaded,
    designation,
    defenseMatchup: defAllowed !== undefined && dvp.leagueAverage.DEF !== undefined ? { allowed: defAllowed, average: dvp.leagueAverage.DEF } : undefined,
    teamImpliedPoints: game?.implied ?? undefined,
    opponentImpliedPoints: game ? games.get(game.opp)?.implied ?? undefined : undefined,
    averageImpliedPoints: averageImplied,
    positionAverage: pos === "DEF" ? dvp.leagueAverage.DEF : undefined,
    opponentAllowedPerGame: cell?.perGame,
    leagueAverageAllowed: cell?.perGame !== undefined ? average : undefined,
    remainingOpponents: remaining,
  });

  let sleeperProj;
  try {
    const stats = (await weekProjections(season, week))[id];
    // Rotowire over-projects some stats (first downs ~2.4×, 40+ catches ~4×); correct before scoring, as the app does.
    if (stats) sleeperProj = scoreSleeperStats(correctProjectedStats(stats), scoring).points;
  } catch { /* projections unavailable */ }

  const onBye = Boolean(team) && !game;
  const status = p?.injury_status ?? null;
  const sidelined = ["Out", "IR", "PUP", "Sus", "NA"].includes(status);
  const weekly = onBye || sidelined ? 0 : proj.weekly;
  const lowSample = played.length < 3;
  const notes = [proj.note, ...(proj.notes ?? []), onBye && "On bye this week", sidelined && `Listed ${status} — 0 this week; rest of season assumes he returns`,
    designation && !sidelined && `${designation} on the injury report`,
    played.length === 0 ? "No games this season — the projection is a prior (usage or a fraction of the replacement line), not his own production"
      : lowSample && `Only ${played.length} game${played.length === 1 ? "" : "s"} this season — treat as a guess`,
    !onBye && !sidelined && sleeperProj !== undefined && sleeperProj <= 1.5 && (weekly ?? 0) > 5 &&
      `Sleeper projects ${roundHalfUp(sleeperProj, 1)} — it may not expect him to play or have a role this week; check the depth chart and injury news`,
  ].filter(Boolean);
  return {
    id,
    name: p?.full_name || (pos === "DEF" ? `${p?.first_name ?? id} ${p?.last_name ?? "DEF"}` : id),
    pos, team: p?.team ?? (pos === "DEF" ? id : "FA"),
    injury: p?.injury_status ?? null,
    rostered_by: model.owner.get(id) ?? "free agent",
    week,
    opponent: game ? `${game.home ? "vs" : "@"} ${game.opp}` : onBye ? "BYE" : null,
    team_implied_total: game?.implied ?? null,
    command_center: {
      week_points: weekly ?? null,
      ros_per_game: proj.restOfSeasonPerGame ?? null,
      ros_total: proj.restOfSeasonPerGame != null ? roundHalfUp((weekly ?? 0) + proj.restOfSeasonPerGame * remainingGames, 1) : null,
      remaining_games_after_this_week: remainingGames,
      factors: proj.factors.map((f) => ({ ...f, value: roundHalfUp(f.value, 3) })),
      notes: notes.length ? notes : undefined,
    },
    sleeper_projection_league_scoring: onBye || sidelined ? 0 : sleeperProj ?? null,
    season_so_far: {
      games: played.length,
      points_per_game: rawPPG != null ? roundHalfUp(rawPPG, 2) : null,
      robust_points_per_game: pace ? roundHalfUp(pace.robustMean, 2) : undefined,
    },
    low_sample: lowSample,
  };
}

/** Weekly log for one player in league scoring, with usage joined in. */
export function playerLog(model, id) {
  const { db, lines, xfpByGsis, gsisOf, posOf, usage } = model;
  const rows = lines.get(id) ?? [];
  const cols = usage.fields ?? [];
  const tuples = new Map((usage.players?.[gsisOf(id)] ?? []).map((t) => [t[0], t]));
  const pick = (t, name) => (t && cols.indexOf(name) >= 0 ? t[cols.indexOf(name)] : undefined);
  const keyStats = ["pass_cmp", "pass_att", "pass_yd", "pass_td", "pass_int", "pass_sack", "rush_att", "rush_yd", "rush_td", "rush_fd",
    "rec_tgt", "rec", "rec_yd", "rec_td", "rec_fd", "rec_30_39", "rec_40p", "rush_40p", "fgm", "fga", "xpm", "idp_tkl_solo", "idp_tkl_ast",
    "idp_sack", "idp_tkl_loss", "idp_int", "idp_ff", "pts_allow", "sack", "int", "fum_rec", "def_3_and_out"];
  const weeks = rows.map((l) => {
    const t = tuples.get(l.week);
    return {
      week: l.week, opp: l.opp, points: l.points,
      stats: Object.fromEntries(keyStats.filter((k) => l.stats[k]).map((k) => [k, l.stats[k]])),
      top_scoring: l.components.slice(0, 5).map((c) => `${c.key} ${c.units}×${c.rate} = ${roundHalfUp(c.points, 1)}`),
      usage: t ? { off_pct: pick(t, "off_pct"), def_pct: pick(t, "def_pct"), xfp: pick(t, "xfp"), targets: pick(t, "tgt"), carries: pick(t, "rush_att") } : undefined,
    };
  });
  const total = rows.reduce((s, l) => s + l.points, 0);
  return {
    id, name: db[id]?.full_name || (db[id] ? `${db[id].first_name ?? ""} ${db[id].last_name ?? ""}`.trim() : id), pos: posOf(id), team: db[id]?.team ?? id,
    games: rows.length, total: roundHalfUp(total, 1), points_per_game: rows.length ? roundHalfUp(total / rows.length, 2) : null,
    weeks,
  };
}

/** Resolve a name, Sleeper id, or team code (DEF) to a Sleeper id. */
export function resolvePlayer(db, query) {
  const q = String(query).trim();
  if (db[q]) return q;
  if (/^[A-Za-z]{2,3}$/.test(q) && !db[q]) return q.toUpperCase(); // team defense
  const lower = q.toLowerCase().replace(/[.'’]/g, "");
  const norm = (s) => (s ?? "").toLowerCase().replace(/[.'’]/g, "");
  const hits = Object.entries(db)
    .filter(([, p]) => norm(p.full_name).includes(lower))
    .sort(([, a], [, b]) => (a.team ? 0 : 1) - (b.team ? 0 : 1) || (a.search_rank ?? 1e9) - (b.search_rank ?? 1e9));
  if (!hits.length) throw new Error(`No player matches "${query}"`);
  return hits[0][0];
}
