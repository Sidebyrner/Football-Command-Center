# MCP: from personal tool to a feature people can use

**Goal:** anyone with a Sleeper league can connect Command Center to Claude and get start/sit, waiver and matchup answers on the fly. Today only the owner can use it. Once it's public, ship the walkthrough in [whats-new-mcp-draft.md](whats-new-mcp-draft.md).

**Update 2026-12-01: v0.4.0 is deployed to CT 107.** Items 1, 2 and 5 are done (see each). A backup of v0.3 is at `/opt/football-mcp.v0.3-backup-20261201` in the container.

**Where it stood (checked 2026-11-30):** the tools are `find_player`, `get_all_rosters`, `get_free_agents`, `get_league_settings`, `get_matchup`, `get_my_roster`, `get_player_log`, `get_week_context`, `list_leagues`, `project_players` and `rank_free_agents`. They all work when given a `league_id`. The server's source is **not in this repo**.

## Build

1. ✅ **Every user is a first-class user.** *Done in v0.4: the blank `.env` defaults are filled; a username alone finds the league (or lists them if there are several); errors tell Claude what to ask the user for.* No call works without a `league_id`, and the owner default isn't set ("No league_id given and no default set"). Make the first run friendly: accept a Sleeper username or a league link, then remember it for the session. Let `get_my_roster` and `get_matchup` work from a username alone.
2. ✅ **Projection parity with the app.** *Done in v0.4: same `CommandCenterProjection`, `RobustPace` and `SleeperStatCorrection` as `main`, with xFP prior, league scale, Vegas totals and the injury report wired in. The one remaining difference: the matchup table comes from Sleeper lines, not nflverse.* The MCP still describes and returns the old factors: pace, usage, matchup and remaining schedule. The retuned engine the app shipped on 2026-11-30 also uses Vegas team totals, an xFP prior, the injury report and the Rotowire/Sleeper stat correction. Point the MCP at the same FCCore engine, so Claude and the app give the same number for the same player. Add a parity check against a few players each week.
3. **Hosting.** Get a public URL, a rate limit per user, and caching for Sleeper and the `origin/data` branch, so many users don't multiply API calls.
4. **Decide where the source lives** (still only on the server; a copy of v0.4 should be committed somewhere), either `server/` in this repo or its own repo. Keep it next to the engine it must match.

## Hone

5. ✅ **Small samples in `rank_free_agents`.** *Done in v0.4: `low_sample` under 3 games; left out when Sleeper projects ≤ 1.5; a note when Sleeper projects ~0 but we don't.* For week 13, the top 5 RBs included Jam Miller (0 games, CC 14.8 vs Sleeper 0.2) and Zamir White (1 game, 0.5 ppg, CC 13.8 vs Sleeper 0.0). Players with no real role inherit the replacement line and outrank real options. Down-weight or flag them when games are under about 3, or when Sleeper's projection is near zero.
6. **Answers that explain themselves.** Every projection should carry its one-line "why" and Sleeper's number side by side, as `project_players` already does. Apply this to every tool.
7. **Locked and bye handling.** Calls after kickoff should say a player is locked, not project him.

## Polish

8. Tool descriptions written for Claude, so it picks the right tool for "should I start X?" without help.
9. Errors in plain language: "I need your Sleeper username to find your team", not a schema error.
10. A "Use with Claude" section in Settings with the connect steps, linked from the What's new sheet.

## Ship trigger

Ship once 1–3 are done and 5 is fixed: move the draft into `WhatsNew.ts` with a new `id`, add the Settings section, and test the connect steps on a fresh Claude account with a league that isn't yours.
