// Football Command Center — remote MCP server (read-only)
// Exposes any Sleeper league to Claude as MCP tools over Streamable HTTP, plus
// Command Center projections (engines vendored in ./core, bundled to dist/core.mjs).

import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import fs from "node:fs/promises";
import { leagueModel, projectPlayer, playerLog, resolvePlayer, weekContext } from "./fc.mjs";

const {
  PORT = "3000",
  MCP_TOKEN,                 // your token (Claude sends it as a Bearer token)
  MCP_TOKENS = "",           // optional extra tokens, comma-separated. Each may carry defaults:
                             //   token            -> no defaults
                             //   token:username   -> that person's Sleeper username
                             //   token:username:league_id
  SLEEPER_LEAGUE_ID,         // optional default league (yours)
  SLEEPER_USERNAME,          // optional default Sleeper username (yours)
  RELAY_URL,                 // optional: your home-lab relay base URL (e.g. http://192.168.0.x:8080)
  CACHE_DIR = "/data",
} = process.env;

// token -> { username?, league? } defaults for whoever holds that token
const TOKENS = new Map();
for (const entry of [MCP_TOKEN, ...MCP_TOKENS.split(",")].map((t) => t?.trim()).filter(Boolean)) {
  const [token, username, league] = entry.split(":").map((x) => x?.trim() || undefined);
  TOKENS.set(token, { username, league });
}
if (TOKENS.size === 0) {
  console.error("Set MCP_TOKEN (and optionally MCP_TOKENS)");
  process.exit(1);
}

const SLEEPER = process.env.SLEEPER_API ?? "https://api.sleeper.app/v1";

async function sleeper(path) {
  const res = await fetch(`${SLEEPER}${path}`);
  if (!res.ok) throw new Error(`Sleeper ${path} -> HTTP ${res.status}`);
  return res.json();
}

// ---- Player database: ~5 MB, Sleeper asks you to pull it at most once a day ----
let players = null;
let playersLoadedAt = 0;
const DAY = 24 * 60 * 60 * 1000;

async function getPlayers() {
  if (players && Date.now() - playersLoadedAt < DAY) return players;
  const file = `${CACHE_DIR}/players.json`;
  try {
    const stat = await fs.stat(file);
    if (Date.now() - stat.mtimeMs < DAY) {
      players = JSON.parse(await fs.readFile(file, "utf8"));
      playersLoadedAt = stat.mtimeMs;
      return players;
    }
  } catch { /* no cache yet */ }
  players = await sleeper("/players/nfl");
  playersLoadedAt = Date.now();
  await fs.mkdir(CACHE_DIR, { recursive: true }).catch(() => {});
  await fs.writeFile(file, JSON.stringify(players)).catch(() => {});
  return players;
}

function describe(id, db) {
  const p = db[id];
  if (!p) return { id, name: id }; // team DEF ids are team abbreviations
  return {
    id,
    name: p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || id,
    pos: p.position,
    fantasy_positions: p.fantasy_positions,
    team: p.team ?? "FA",
    injury: p.injury_status ?? null,
    depth_chart: p.depth_chart_order ?? null,
  };
}

const userIds = new Map();
async function getUserId(username) {
  const key = username.toLowerCase();
  if (!userIds.has(key)) {
    const u = await sleeper(`/user/${encodeURIComponent(username)}`);
    if (!u?.user_id) throw new Error(`Sleeper user "${username}" not found`);
    userIds.set(key, u.user_id);
  }
  return userIds.get(key);
}

// Every league tool accepts optional league_id / username; .env values are the defaults.
const ctxShape = {
  league_id: z.string().regex(/^\d+$/).optional()
    .describe("Sleeper league ID (the number in sleeper.com/leagues/<id>). Usually leave out: it defaults to the caller's saved league, or is looked up from username."),
  username: z.string().min(1).optional()
    .describe("Sleeper username whose team to use. Usually leave out: it defaults to the caller's saved username. Ask the user for it if a tool says it's needed."),
};
// The user's leagues this season, cached 30 min (league_id lookups from a username).
const leaguesByUser = new Map();
async function userLeagues(username) {
  const key = username.toLowerCase();
  const hit = leaguesByUser.get(key);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.leagues;
  const uid = await getUserId(username);
  const { season } = await currentWeek();
  const leagues = await sleeper(`/user/${uid}/leagues/nfl/${season}`);
  leaguesByUser.set(key, { at: Date.now(), leagues });
  return leagues;
}

// Defaults, most specific first: the call's own args, the caller's token, then .env.
// With a username and no league, the league is looked up: used if there's one, listed if there are several.
async function baseCtx(args, { needUser = false } = {}, caller = {}) {
  const username = args.username ?? caller.username ?? SLEEPER_USERNAME;
  let league = args.league_id ?? caller.league ?? SLEEPER_LEAGUE_ID;
  if (!league && username) {
    const leagues = await userLeagues(username);
    if (leagues.length === 1) league = leagues[0].league_id;
    else if (leagues.length === 0) throw new Error(`Sleeper user "${username}" has no NFL leagues this season. Ask the user to check the username.`);
    else throw new Error(`"${username}" is in ${leagues.length} leagues this season — ask which one, then pass its league_id: ` +
      leagues.map((l) => `${l.name} (${l.league_id})`).join("; "));
  }
  if (!league) throw new Error("I don't know which Sleeper league to use yet. Ask the user for their Sleeper username (or a sleeper.com league link) and pass it as username (or league_id).");
  if (needUser && !username) throw new Error("This needs to know which team is the user's. Ask for their Sleeper username and pass it as username.");
  return { league, username };
}

async function currentWeek() {
  const state = await sleeper("/state/nfl");
  return { week: state.week, season: state.season, season_type: state.season_type };
}

const json = (obj) => ({ content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] });

// ---- Tools ----
function buildServer(callerDefaults = {}) {
  // Per-request closure, so concurrent callers never see each other's defaults.
  const ctx = (args, opts) => baseCtx(args, opts, callerDefaults); // async
  const server = new McpServer({ name: "football-command-center", version: "0.4.0" });
  const deps = { sleeper, getPlayers };
  const weekArg = z.number().int().min(1).max(18).optional().describe("NFL week; defaults to the current week.");

  server.registerTool(
    "list_leagues",
    {
      title: "List leagues",
      description: "All NFL leagues a Sleeper username is in for a season, with league IDs. Use this first when someone gives a username but no league ID.",
      inputSchema: {
        username: z.string().min(1).optional().describe("Sleeper username. Defaults to the caller's saved username."),
        season: z.string().regex(/^\d{4}$/).optional().describe("Season year; defaults to the current NFL season."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ username, season }) => {
      const user = username ?? callerDefaults.username ?? SLEEPER_USERNAME;
      if (!user) throw new Error("Ask the user for their Sleeper username and pass it as username.");
      const uid = await getUserId(user);
      const yr = season ?? (await currentWeek()).season;
      const leagues = await sleeper(`/user/${uid}/leagues/nfl/${yr}`);
      return json(leagues.map((l) => ({
        league_id: l.league_id, name: l.name, season: l.season, status: l.status,
        teams: l.total_rosters, roster_positions: l.roster_positions,
      })));
    }
  );

  server.registerTool(
    "get_league_settings",
    {
      title: "League settings",
      description:
        "League settings from Sleeper: roster slots and the full custom scoring_settings map. Use this to confirm scoring values before converting stat lines to points.",
      inputSchema: { ...ctxShape },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const { league } = await ctx(args);
      const lg = await sleeper(`/league/${league}`);
      return json({
        name: lg.name,
        season: lg.season,
        status: lg.status,
        total_rosters: lg.total_rosters,
        roster_positions: lg.roster_positions,
        scoring_settings: lg.scoring_settings,
        trade_deadline_week: lg.settings?.trade_deadline,
        playoff_week_start: lg.settings?.playoff_week_start,
        waiver_type: lg.settings?.waiver_type,
      });
    }
  );

  server.registerTool(
    "get_my_roster",
    {
      title: "My roster",
      description: "A user's current roster in a league: starters (in slot order), bench, IR, record and points.",
      inputSchema: { ...ctxShape },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const { league, username } = await ctx(args, { needUser: true });
      const [rosters, db, uid, lg] = await Promise.all([
        sleeper(`/league/${league}/rosters`),
        getPlayers(),
        getUserId(username),
        sleeper(`/league/${league}`),
      ]);
      const r = rosters.find((x) => x.owner_id === uid);
      if (!r) throw new Error("No roster owned by that username in this league");
      const starters = (r.starters ?? []).map((id, i) => ({
        slot: lg.roster_positions?.[i],
        ...describe(id, db),
      }));
      const reserve = new Set(r.reserve ?? []);
      const startSet = new Set(r.starters ?? []);
      const bench = (r.players ?? []).filter((id) => !startSet.has(id) && !reserve.has(id));
      return json({
        record: `${r.settings?.wins ?? 0}-${r.settings?.losses ?? 0}${r.settings?.ties ? "-" + r.settings.ties : ""}`,
        points_for: (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100,
        waiver_position: r.settings?.waiver_position,
        starters,
        bench: bench.map((id) => describe(id, db)),
        ir: [...reserve].map((id) => describe(id, db)),
      });
    }
  );

  server.registerTool(
    "get_free_agents",
    {
      title: "Free agents",
      description:
        "Players not on any roster in the league, filtered by position, ranked by Sleeper search_rank, with trending-add counts from the last 24h.",
      inputSchema: {
        position: z
          .enum(["QB", "RB", "WR", "TE", "K", "DEF", "LB", "DL", "DB"])
          .optional()
          .describe("Filter to one position"),
        limit: z.number().int().min(1).max(100).default(25),
        include_injured: z.boolean().default(true),
        ...ctxShape,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ position, limit, include_injured, ...args }) => {
      const { league } = await ctx(args);
      const [rosters, db, trending] = await Promise.all([
        sleeper(`/league/${league}/rosters`),
        getPlayers(),
        sleeper(`/players/nfl/trending/add?lookback_hours=24&limit=200`).catch(() => []),
      ]);
      const owned = new Set(rosters.flatMap((r) => r.players ?? []));
      const trend = new Map(trending.map((t) => [t.player_id, t.count]));
      const out = Object.entries(db)
        .filter(([id, p]) => !owned.has(id) && p.active !== false && p.team)
        .filter(([, p]) => !position || (p.fantasy_positions ?? [p.position]).includes(position))
        .filter(([, p]) => include_injured || !p.injury_status)
        .sort(([, a], [, b]) => (a.search_rank ?? 1e9) - (b.search_rank ?? 1e9))
        .slice(0, limit)
        .map(([id]) => ({ ...describe(id, db), trending_adds_24h: trend.get(id) ?? 0 }));
      return json(out);
    }
  );

  server.registerTool(
    "get_matchup",
    {
      title: "Weekly matchup",
      description: "A user's head-to-head matchup for a week (defaults to the current NFL week): both lineups and points.",
      inputSchema: { week: z.number().int().min(1).max(18).optional(), ...ctxShape },
      annotations: { readOnlyHint: true },
    },
    async ({ week, ...args }) => {
      const { league, username } = await ctx(args, { needUser: true });
      const wk = week ?? (await currentWeek()).week;
      const [matchups, rosters, users, db, uid] = await Promise.all([
        sleeper(`/league/${league}/matchups/${wk}`),
        sleeper(`/league/${league}/rosters`),
        sleeper(`/league/${league}/users`),
        getPlayers(),
        getUserId(username),
      ]);
      const myRosterId = rosters.find((r) => r.owner_id === uid)?.roster_id;
      const mine = matchups.find((m) => m.roster_id === myRosterId);
      if (!mine) return json({ week: wk, note: "No matchup found (bye or not scheduled)" });
      const opp = matchups.find((m) => m.matchup_id === mine.matchup_id && m.roster_id !== myRosterId);
      const ownerName = (rid) => {
        const owner = rosters.find((r) => r.roster_id === rid)?.owner_id;
        const u = users.find((x) => x.user_id === owner);
        return u?.metadata?.team_name || u?.display_name || `roster ${rid}`;
      };
      const side = (m) => m && {
        team: ownerName(m.roster_id),
        points: m.points,
        starters: (m.starters ?? []).map((id) => ({ ...describe(id, db), points: m.players_points?.[id] ?? 0 })),
      };
      return json({ week: wk, me: side(mine), opponent: side(opp) });
    }
  );

  server.registerTool(
    "find_player",
    {
      title: "Find player",
      description: "Look up NFL players by name: team, position, injury status, depth chart, and which league team rosters them.",
      inputSchema: { name: z.string().min(2), ...ctxShape },
      annotations: { readOnlyHint: true },
    },
    async ({ name, ...args }) => {
      const { league } = await ctx(args);
      const [db, rosters, users] = await Promise.all([
        getPlayers(),
        sleeper(`/league/${league}/rosters`),
        sleeper(`/league/${league}/users`),
      ]);
      const q = name.toLowerCase();
      const ownerOf = (id) => {
        const r = rosters.find((x) => (x.players ?? []).includes(id));
        if (!r) return "free agent";
        const u = users.find((x) => x.user_id === r.owner_id);
        return u?.metadata?.team_name || u?.display_name || `roster ${r.roster_id}`;
      };
      const hits = Object.entries(db)
        .filter(([, p]) => (p.full_name ?? "").toLowerCase().includes(q))
        .sort(([, a], [, b]) => (a.search_rank ?? 1e9) - (b.search_rank ?? 1e9))
        .slice(0, 10)
        .map(([id, p]) => ({ ...describe(id, db), years_exp: p.years_exp, rostered_by: ownerOf(id) }));
      return json(hits);
    }
  );


  // ---------------- Command Center tools (v0.4: same retuned engine as the app) ----------------

  server.registerTool(
    "project_players",
    {
      title: "Command Center projections",
      description:
        "Command Center projection for up to 12 players in THIS league's scoring — the same retuned engine as the Command Center app: points this week and rest of season (per game and total), with the factors behind it (robust season pace blended with expected fantasy points, usage trend, opponent's points allowed to the position, the betting line's team total, and the official injury report). Also returns Sleeper's own projection, corrected for stats Rotowire over-projects and re-scored in the league's settings. low_sample = under 3 games, so treat the number as a guess. Use for start/sit, waiver and trade comparisons. Accepts names, Sleeper ids, or team codes for defenses.",
      inputSchema: {
        players: z.array(z.string().min(2)).min(1).max(12),
        week: weekArg,
        ...ctxShape,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ players: names, week, ...args }) => {
      const { league } = await ctx(args);
      const model = await leagueModel(league, deps);
      const wk = week ?? model.currentWeek;
      const out = [];
      for (const n of names) {
        try { out.push(await projectPlayer(model, resolvePlayer(model.db, n), wk)); }
        catch (e) { out.push({ query: n, error: e.message }); }
      }
      return json({ week: wk, scoring: "league scoring_settings via Sleeper stat lines", players: out });
    }
  );

  server.registerTool(
    "rank_free_agents",
    {
      title: "Free agents by Command Center projection",
      description:
        "Unrostered players at one position ranked by Command Center projection in THIS league's scoring (this week or rest of season), with Sleeper's projection alongside. Use instead of get_free_agents when deciding who to add.",
      inputSchema: {
        position: z.enum(["QB", "RB", "WR", "TE", "K", "DEF", "LB", "DL", "DB"]),
        sort: z.enum(["week", "ros"]).default("ros").describe("Rank by this week's projection or rest-of-season total."),
        limit: z.number().int().min(1).max(30).default(12),
        week: weekArg,
        ...ctxShape,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ position, sort, limit, week, ...args }) => {
      const { league } = await ctx(args);
      const model = await leagueModel(league, deps);
      const wk = week ?? model.currentWeek;
      const owned = new Set(model.rosters.flatMap((r) => r.players ?? []));
      const ids = position === "DEF"
        ? [...new Set(Object.values(model.db).map((p) => p.team).filter(Boolean))].filter((t) => !owned.has(t))
        : Object.entries(model.db)
            .filter(([id, p]) => !owned.has(id) && p.team && p.active !== false && model.posOf(id) === position)
            .filter(([id, p]) => model.lines.has(id) || (p.search_rank ?? 1e9) < 1500)
            .map(([id]) => id);
      const projected = [];
      let skipped = 0;
      for (const id of ids) {
        const p = await projectPlayer(model, id, wk);
        // Under 3 games, our number is mostly a prior. If Sleeper also sees no role this week
        // (≤ 1.5 pts), he isn't a real candidate — don't let a prior outrank players with a job.
        if (p.low_sample && !(p.sleeper_projection_league_scoring > 1.5)) { skipped++; continue; }
        projected.push(p);
      }
      const key = (p) => (sort === "week" ? p.command_center.week_points : p.command_center.ros_total) ?? -1;
      projected.sort((a, b) => key(b) - key(a));
      return json({
        week: wk, position, sort,
        players: projected.slice(0, limit).map((p) => ({
          name: p.name, team: p.team, injury: p.injury, opponent: p.opponent,
          cc_week: p.command_center.week_points, cc_ros_per_game: p.command_center.ros_per_game, cc_ros_total: p.command_center.ros_total,
          sleeper_week: p.sleeper_projection_league_scoring, season_ppg: p.season_so_far.points_per_game, games: p.season_so_far.games,
          low_sample: p.low_sample || undefined,
          notes: p.command_center.notes,
        })),
        note: skipped ? `${skipped} player(s) with under 3 games and no Sleeper role this week were left out.` : undefined,
      });
    }
  );

  server.registerTool(
    "get_player_log",
    {
      title: "Player game log (league scoring)",
      description:
        "One player's weekly game log this season scored in THIS league's settings: points, key stats (yards, first downs, 30+/40+ yard plays, solo/assisted tackles, etc.), the biggest scoring components, and usage from the Command Center data (snap share, expected fantasy points, targets, carries). Use to check role and form instead of web searches.",
      inputSchema: { player: z.string().min(2), ...ctxShape },
      annotations: { readOnlyHint: true },
    },
    async ({ player, ...args }) => {
      const { league } = await ctx(args);
      const model = await leagueModel(league, deps);
      return json(playerLog(model, resolvePlayer(model.db, player)));
    }
  );

  server.registerTool(
    "get_all_rosters",
    {
      title: "All rosters",
      description:
        "Every team in the league: owner, record, points for, starters and bench. Use to find trade partners (who has a surplus where you have a need) and to see what rivals start.",
      inputSchema: { ...ctxShape },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const { league } = await ctx(args);
      const [rosters, users, db, lg] = await Promise.all([
        sleeper(`/league/${league}/rosters`), sleeper(`/league/${league}/users`), getPlayers(), sleeper(`/league/${league}`),
      ]);
      const short = (id) => { const d = describe(id, db); return `${d.name} (${d.pos ?? "DEF"}, ${d.team ?? id}${d.injury ? ", " + d.injury : ""})`; };
      const teams = rosters.map((r) => {
        const u = users.find((x) => x.user_id === r.owner_id);
        const start = new Set(r.starters ?? []);
        return {
          team: u?.metadata?.team_name || u?.display_name || `roster ${r.roster_id}`,
          owner: u?.display_name,
          record: `${r.settings?.wins ?? 0}-${r.settings?.losses ?? 0}${r.settings?.ties ? "-" + r.settings.ties : ""}`,
          points_for: (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100,
          starters: (r.starters ?? []).map((id, i) => `${lg.roster_positions?.[i]}: ${short(id)}`),
          bench: (r.players ?? []).filter((id) => !start.has(id) && !(r.reserve ?? []).includes(id)).map(short),
          ir: (r.reserve ?? []).map(short),
        };
      }).sort((a, b) => b.points_for - a.points_for);
      return json({ league: lg.name, trade_deadline_week: lg.settings?.trade_deadline, teams });
    }
  );

  server.registerTool(
    "get_week_context",
    {
      title: "Week context",
      description:
        "NFL schedule for a week from the Command Center data: every game with kickoff, spread, total and each team's Vegas implied total, plus teams on bye. Use for streaming kickers and defenses and for game-script calls.",
      inputSchema: { week: weekArg },
      annotations: { readOnlyHint: true },
    },
    async ({ week }) => {
      const wk = week ?? (await currentWeek()).week;
      return json(await weekContext(wk));
    }
  );

  if (RELAY_URL) {
    // Example hook into your existing relay. Change the path to whatever your relay exposes.
    server.registerTool(
      "get_relay_news",
      {
        title: "Command Center news",
        description: "Latest player news from Connor's Football Command Center relay.",
        inputSchema: { player: z.string().optional() },
        annotations: { readOnlyHint: true },
      },
      async ({ player }) => {
        const url = new URL("/news", RELAY_URL);
        if (player) url.searchParams.set("player", player);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Relay -> HTTP ${res.status}`);
        return json(await res.json());
      }
    );
  }

  return server;
}

// ---- HTTP plumbing (stateless Streamable HTTP) ----
const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => res.json({ ok: true }));

app.use("/mcp", (req, res, next) => {
  const auth = req.headers.authorization ?? "";
  if (!auth.startsWith("Bearer ") || !TOKENS.has(auth.slice(7))) {
    return res.status(401).json({ error: "unauthorized" });
  }
  req.caller = TOKENS.get(auth.slice(7));
  next();
});

app.post("/mcp", async (req, res) => {
  try {
    const server = buildServer(req.caller);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
    }
  }
});

// Stateless mode: no server-initiated streams or sessions
app.get("/mcp", (_req, res) => res.status(405).set("Allow", "POST").end());
app.delete("/mcp", (_req, res) => res.status(405).set("Allow", "POST").end());

app.listen(Number(PORT), "0.0.0.0", () => console.log(`football-mcp listening on :${PORT}/mcp`));
