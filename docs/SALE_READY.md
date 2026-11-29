# The sale-ready branch

The `sale-ready` branch gets the app ready to sell before anyone asks Sleeper for permission. It removes every data source a paid product can't use, without changing what users see today, and adds the public site's front door: a landing page, a waitlist and legal pages.

Nothing here touches `main` or the live site, which deploys from `web-parity`. Every change sits behind a build flag, and the defaults reproduce today's app.

## The flags

`src/config/dataSources.ts` defines two profiles. You can override any single flag on top of either one.

| Flag (env) | Today (default) | Public (`VITE_DATA_PROFILE=public`) |
|---|---|---|
| Weekly stats (`VITE_WEEK_STATS_SOURCE`) | Sleeper's undocumented `/stats` | nflverse lines from the data branch's `weekstats/` |
| Rotowire projections, news, live scores (`VITE_LICENSED_INSIGHTS`) | on | off; the Command Center projection stands in |
| ESPN leagues (`VITE_ENABLE_ESPN`; the proxy also needs `ENABLE_ESPN_PROXY=true`) | on | off |
| Headshots and team logos from Sleeper's CDN (`VITE_TEAM_AND_PLAYER_IMAGES`) | on | off; initials and team codes instead |
| PFR advanced stats, ESPN QBR, FantasyPros ECR (`VITE_RESTRICTED_DATA`) | on | off |
| Landing page and waitlist at `/` (`VITE_PUBLIC_SITE`) | off | on |

Analytics stays off unless both `VITE_ANALYTICS_ENDPOINT` and `VITE_ANALYTICS_DOMAIN` are set. The service must accept Plausible's events API. The privacy page describes it only when it's on.

`VITE_STATIC_DATA_URL` points a build at another copy of the data, for example `/data/` to use the build's own files.

## What the public build still reads from Sleeper

Only the documented API: state, user, leagues, rosters, users, matchups (including live `points` and `players_points`), transactions, drafts, the player list and trending players. That is the subject of the licensing email.

## How close it is to today's app

The validation and comparison scripts measure the switch from Sleeper's stats to nflverse's. Re-run both after any change to the stat-line builder.

- `node scripts/validate-weekstats.mjs --season 2026 --weeks 1-11 --cache <dir>` checks the stat lines key by key, and as points under several scorings. Results are in `docs/WEEKSTATS_VALIDATION.md`.
  - Half-PPR: 99.7% of lines land within 0.1 pt.
  - IDP: 97.8% within 0.1 pt.
  - Both: 99.9% within 1 pt.
  - The remaining IDP gaps are mostly one tackle or one pass defensed. Sleeper's provider and the NFL gamebook disagree on these plays, so the gap isn't a mapping error.
- `node scripts/compare-core.mjs --cache <dir>` runs the seven stream models, Sit/Start and player grades as today's app and as the full public profile (nflverse stats, no Pro Football Reference or ESPN QBR). Results are in `docs/CORE_COMPARISON.md`.
  - Sit/Start: identical in 260 of 260 slot-weeks.
  - Streams: the same #1 in 94.3% of stream-weeks, the same top-5 set in 94.3%, and a mean projection gap of 0.00–0.12 pts per stream.
  - Grades: a mean change of 1.7 points on the 0–100 scale, with the same tier 93% of the time. Without the contact stats, some running backs move up a tier.
  - Every remaining difference is a swap at #5 between players within a few tenths of a point.
- The plan set the comparison gate at 95% identical top-5 sets. At 94.3% it narrowly fails. Accepting the remaining near-tie swaps at #5 is your call.

Both scripts call Sleeper's stats route for comparison. They are development checks, not part of the app.

## What drops off in the public build

- Rotowire projections and the player card's "Rotowire avg miss". The Command Center projection fills those spots under its own label.
- Player news blurbs. Official injury status and practice reports stay.
- Game Day's strip of NFL game scores, quarter and clock. Live fantasy points for your matchup and players stay.
- Stat freshness: stats update when nflverse publishes, a few hours after games.
- ESPN leagues, headshots and logos.
- PFR and QBR inputs to grades. Grades skip a missing input rather than defaulting it.
- ADP in the draft tools.

## Seasons and the demo league

`scripts/preprocess-nflverse.mjs` writes `weekstats/{season}-wk{n}.json` for every season it loads: the current one and the one before, by default. So 2025's 18 weeks are published next to this season's.

Before this branch, the demo league showed 0.0 for every IDP. It started two IDP flex slots but paid nothing for IDP stats, and it had no weekly stat lines. Now:
- **Scoring:** `scripts/export-demo-league.mjs` adds a common IDP scoring set to the demo league. The same change is owed to the native demo, listed in PARITY.md.
- **Stats:** the demo always scores from nflverse lines, whichever profile the site is built with. `scripts/export-demo-weekstats.mjs` copies the slice it needs into `public/demo/weekstats/`: 2025 weeks 1–6 whole, plus only the week-7 games played before the demo's frozen Sunday. That's about 2 MB, roughly 200 KB compressed.
- **Refreshing:** rerun both export scripts after changing the stat-line builder.

## Track record

`node scripts/idp-accuracy.mjs <export.json>` grades saved IDP stream snapshots against actual stats. It reports mean error, how often the actual score landed inside the floor-to-ceiling band, and how often the top pick beat the top-10 median.

Every week until the season ends, pin a snapshot on the Stream screen before kickoff, then export it from Settings.

## Preview locally

```bash
VITE_DATA_PROFILE=public VITE_STATIC_DATA_URL=/data/ npm run dev -- --port 5179
```

Run `node scripts/preprocess-nflverse.mjs` first so `public/data/weekstats/` exists. That run also rewrites the tracked data files. Restore them with `git checkout -- public/data` afterwards.

## Steps that need you

1. **Publish the weekly stat files.** The refresh workflow publishes `public/data` to the `data` branch that the live site reads. Choose one:
   - point `DATA_SCRIPT_REF` at this branch, which adds the `weekstats/` files beside today's files and changes nothing the live app reads; or
   - publish a separate `data-preview` copy for the preview.
2. **Netlify branch deploy.** Push `sale-ready` and enable branch deploys with `VITE_DATA_PROFILE=public`. Also set `VITE_STATIC_DATA_URL` if you chose the preview data copy.
3. **Analytics.** Pick a cookieless service, then set the two analytics env vars on the branch deploy.
4. **Use the preview for a full NFL week** beside the live site before anything merges.
5. **Send the Sleeper email**, asking only about commercial use of the documented API.
6. **Port to Swift** before an App Store release. The list is in `PARITY.md` under "Owed to Swift".
