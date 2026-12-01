# football-mcp v0.4

Lives in `mcp/` of Football-Command-Center since v0.4. The deployed copy runs in a Proxmox LXC (Docker Compose); deploy by copying this folder over the server's copy, keeping its `.env` and `./data`, then `docker compose up -d --build`.

Read-only MCP server for any Sleeper league, with Football Command Center projections.

## Tools
Sleeper (any league, pass `league_id` / `username` or rely on token defaults):
`list_leagues`, `get_league_settings`, `get_my_roster`, `get_free_agents`, `get_matchup`, `find_player`, `get_all_rosters`

Command Center:
- `project_players` — up to 12 players: this week, rest-of-season per game and total, with the factors (pace, usage, matchup, remaining schedule), plus Sleeper's projection re-scored in the league's settings and the team's implied total.
- `rank_free_agents` — the wire at one position ranked by that projection (`sort: week | ros`).
- `get_player_log` — weekly log scored in league settings, key stats, top scoring components, snap share / xFP.
- `get_week_context` — games, spreads, totals, implied totals, byes.

## How scoring works
Points come from Sleeper's own weekly stat lines × the league's `scoring_settings` (the Command Center's
`SleeperStatScoring`), so long-play bonuses, kicks by distance, IDP and team defense are exact.
Usage (xFP) and the schedule/lines come from the Command Center `data` branch. The projection is the app's retuned
`CommandCenterProjection` (same engine as the app since v0.4): robust pace (outlier weeks capped) blended with
expected points in league scoring × usage (last-4 xFP vs season) × matchup × game environment (Vegas team
total) × the official injury report. Sleeper's projection is corrected for stats Rotowire over-projects
(`SleeperStatCorrection`) before it is scored. Players with under 3 games carry `low_sample`;
`rank_free_agents` leaves them out when Sleeper also projects no role (≤ 1.5 pts).

## Defaults
With no `league_id`, a tool uses the caller's token defaults, then `.env`. If only a username is known,
its league is looked up: used when there is one, listed when there are several.

## Engines (./core)
`core/*.ts` is copied from this repo's `src/core/` (branch `main`). To pick up engine
changes, copy the same files over and rebuild — the Docker build bundles them into `dist/core.mjs`
with esbuild (`npm run build` does the same locally).

## Run
    cp .env.example .env   # fill in values
    docker compose up -d --build
    curl localhost:3000/health

MCP endpoint: POST /mcp with header `Authorization: Bearer <token>`.
Caches live in ./data (Sleeper player DB daily; completed weeks' stats for good; data-branch files 6 h).
