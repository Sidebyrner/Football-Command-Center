# Autoresearch for FCC projections: research findings (Phase 0)

Date: 2026-12-07. Read-only research. No app code changed.

## 1. What Karpathy's autoresearch actually does

Source: github.com/karpathy/autoresearch (README + program.md).

- **One editable file** (`train.py`). Everything else is locked. The eval and data prep live in `prepare.py`, which the agent can't touch. No new dependencies are allowed.
- **Loop:** edit, commit, run, grep the metric (`val_bpb`), then keep it if it's lower or `git reset` if not. Every attempt goes to an untracked `results.tsv` (commit, metric, memory, status keep/discard/crash, description).
- **Fixed budget per run:** 5 minutes of wall clock, so runs compare fairly. That's about 12 runs an hour and about 100 overnight.
- **Simplicity rule:** a small gain that adds ugly code isn't worth keeping, and a simpler version that scores the same wins.
- **Never stops** on its own. A human interrupts it.
- **Not guarded:** there's **no held-out test set**. Selecting against one validation set about 100 times can overfit it. Your brief already fixes this with a holdout, and that's the most important change from Karpathy's version.

How it maps to FCC: our "training run" is a deterministic backtest, not a GPU job. A run takes seconds, not 5 minutes. So the limit isn't compute. It's **overfitting the dev set through repeated selection**. The plan should spend its rigor there.

## 2. Phase 0 answers (the repo today)

### Where the projection lives, and whether it blends with Sleeper
- **It's our own formula and never blends with Sleeper/Rotowire** (`src/core/CommandCenterProjection.ts:2-3`). Sleeper projections are a separate source. They only get a per-stat correction (`src/core/SleeperStatCorrection.ts`).
- **There are three hand-ported copies:**
  - TS: `src/core/CommandCenterProjection.ts`, `src/core/RobustPace.ts`, `src/models/player/CommandCenterProjector.ts`, `src/models/player/LeagueScale.ts`
  - Swift: `apple/Packages/FCCore/Sources/FCCore/CommandCenterProjection.swift`, `RobustPace.swift`, and `FCApp/CommandCenterProjector.swift`
  - MCP copy: `mcp/core/*.ts`, on the `docs/mcp-walkthrough` branch only
- **Formula** (`projectCommandCenter`, `DEFAULT_TUNING` at :168):
  - **prior**, first one available: last-season ppg, then xFP/gm × leagueScale (needs ≥3 weeks), then replacement × 0.2
  - **pace** = w·thisSeason + (1−w)·prior, with w = g/(g+8)
  - **xFP pull:** pace = 0.75·pace + 0.25·xFP/gm·scale
  - **usage** = clamp(recent-4 xFP ÷ season xFP, 0.8, 1.2)
  - **matchup** = clamp(1 + 0.5·(DvP − avg)/avg, 0.75, 1.25)
  - **Vegas environment** = clamp(implied team total ÷ avg, 0.75, 1.25)
  - **availability:** Out 0, Doubtful 1, Questionable 0.9
  - **weekly** = round1(product of all of the above)
- **The one-big-game problem lives in `robustPace`** (`src/core/RobustPace.ts`). Each week is clamped to median ± max(|median|, 10) before averaging, **but only once a player has 3+ games**. With 1–2 games, one huge week goes straight into this season's ppg. The outlier flag only adds a note; it doesn't change the number.
- **Divergence:** the player card's calibration (`src/models/player/PlayerCardModel.ts` ~235-266) uses a plain mean, not robust pace, league scale, Vegas or injuries.

### Inputs actually used
- **Sleeper:**
  - Used: scoring settings, weekly stat lines, player index
  - Not used by the CC formula: projections, news, live points
- **nflverse/ffverse:**
  - Used: weekly stats (last-season ppg, replacement line, DvP), closing lines from `games.csv` (implied totals), injury designations, ffopportunity xFP
  - Fetched but unused: snap counts (`off_snp` in the usage file), depth charts, PFR advanced stats, QBR

### How scoring settings are applied
- **Sleeper lines:** `scoreSleeperStats` is a plain dot product over keys (`src/core/SleeperStatScoring.ts:40`).
- **nflverse rows:** `fromSleeper` builds a profile (`src/core/SleeperScoring.ts:49`) and `scoreWeek` applies it (`src/core/ScoringEngine.ts:66`). This covers pass, rush and rec yards/TDs, first downs, bonuses, 2pt, fumbles and K tiers. DEF/IDP pick-six isn't supported.

### Where missing becomes 0 (breaks the house rule)

| Where | What happens |
|---|---|
| `src/core/WeeklyStats.ts:50` | `finite()` turns a missing nflverse stat into 0 |
| `CommandCenterProjector.ts:59` (+ Swift) | `scoringSettings ?? {}` makes every line score 0 |
| `CommandCenterProjection.ts:209,266` | `expectedPointsWeeks ?? 0` |
| `src/core/rounding.ts:7` | non-finite numbers become 0 |
| `src/backtest/tune.ts:28` | `actual ?? 0`: a DNP is graded as a 0-point game |
| `src/backtest/decisions.ts:116,192` | same `actual ?? 0` grading |
| `src/backtest/evaluate.ts:64` | `sleeper.project ?? 0` |

The backtest lines matter most here: **today's backtest grades a DNP as a 0-point game**. The new grader must not do that.

### Tests and evaluation that already exist
- **Tests:**
  - Vitest: `src/core/__tests__/*` (robustPace, projectionTuning, shippingProjection, scoring…), `src/backtest/__tests__/noLookahead.spec.ts`, and `tests/swiftFixtures.spec.ts` (TS↔Swift parity)
  - XCTest: `FCCore` tests
  - Commands: `npm test`, `npm run check-parity`
- **A real backtest already exists** in `src/backtest/`:
  - `asOfWeek.ts` rebuilds the league context with no lookahead and calls the real `CommandCenterProjector`.
  - `metrics.ts` computes MAE, RMSE, bias and Spearman.
  - `tune.ts` runs a grid search.
  - `decisions.ts` simulates start/sit and waiver calls.
  - Data lives in `backtest-data/{2025,2026}` (119 MB, gitignored). It's a Sleeper snapshot of one league, plus nflverse.

## 3. Data check (done today)
- nflverse has weekly player stats for 2021–2026 (`stats_player_week_<yr>.parquet`). 2026 is **final through week 13**; week 14 finishes tonight.
- Snap counts, depth charts and injuries are there for 2021–2026, updated today.
- `nfldata/games.csv` has `spread_line`/`total_line` for every game through 2026 wk 13.
- ffopportunity `ep_weekly_<yr>` (xFP) covers 2020 onward, so the xFP inputs exist for the train years.
- Machine: M5 Pro, Node 26, uv. About 5 seasons × 17 weeks × ~300 players ≈ 25k projections a run, which should take **seconds**. The 5-minute limit isn't a concern.

## 4. Problems with the brief as written, and what I'd change

1. **The 2026 holdout isn't clean.** The shipping settings were tuned on **2026 weeks 2–7 and tested on weeks 8–11** (`src/backtest/run.ts:19-20`) and validated on 2025 weeks 2–17. "Completed 2026 weeks" has already shaped the model you'd compare against.
   - **Change:** holdout = **2026 weeks 12–18**. Weeks 12–13 are done now, and 14–18 finish by early January, so the holdout grows as the season runs. Also report weeks 2–11 separately, labelled "used in earlier tuning".
   - 2025 stays the dev set. That's fine, since dev exists to be selected on.
2. **Write the grader in TypeScript, not Python.** The app is TS + Swift and the backtest harness is already TS. The no-lookahead pattern and `metrics.ts` are there to reuse. Python would mean a second scoring implementation, and the brief forbids that.
3. **The model needs the whole feature pipeline, not just `projectCommandCenter`.** The one-big-game bug is in `robustPace` and the projector's input building. So `model.ts` should take the raw per-player weekly history before week W, plus the week-W context (lines, injuries, DvP built from weeks before W, scoring). It returns points or `null`. The baseline `model.ts` = today's `robustPace` + projector inputs + `projectCommandCenter(DEFAULT_TUNING)`. A parity test checks it against the shipping functions.
4. **Use one data source for every season.** The train years (2021–24) have no Sleeper snapshot, so the grader should build everything from nflverse for all seasons. A separate parity test confirms that nflverse-scored and Sleeper-scored lines agree closely on the 2025/2026 snapshot. That way a gain can't come from switching data sources.
5. **Selection noise.** Forty tries against one dev set will find gains that are just noise.
   - Keep the ≥0.5% bar, and also require a **paired week-block bootstrap** to show the gain with ~90% confidence.
   - Train MAE must not get worse.
   - Add a guardrail: **rank accuracy** (Spearman within position-week) must not drop. Start/sit is a ranking problem, and MAE alone rewards squashing every projection toward the mean.
6. **Which player-weeks get graded** (define these up front):
   - Eligible = top N by that week's offensive snaps at each position: QB 32, RB 60, WR 84, TE 36. Document it in `program.md`.
   - DNP/inactive weeks are **left out**, not graded as 0. They're counted separately.
   - Players listed Out are reported separately: projecting 0 for an inactive player isn't a "fake 0", but it shouldn't pad accuracy either.
   - Coverage = projected ÷ eligible, and it can't drop.
7. **The production follow-up touches three copies:** TS, Swift (+ `tests/swiftFixtures.spec.ts` parity), and the MCP copy when that branch merges. The proposed diff should cover TS + Swift together, or note that Swift follows later.
8. **Starting ideas, sorted by what data we already have:**
   - Already loaded but unused, so cheap to try: snap share (`off_snp`), the spread (for game script), and recency weighting.
   - Needs new loading: depth charts, plus starter-out role bumps from injuries.
   - Already in the model (tune these rather than add them): implied totals and DvP.

## 5. A bigger version (optional)

Beyond tuning the formula, the same harness could later:
- Learn **per-position constants**. Today the regression games, xFP blend and clamp bounds are global.
- Produce **calibrated floor/ceiling ranges**, scored by how often actual points land inside the projected range.
- **Score decisions** (start/sit accuracy from `decisions.ts`) on the same locked data.
- Fix the **player-card divergence** so every screen uses one projection.

I'd keep these out of the first loop. Ship the clean harness and one honest holdout result first.
